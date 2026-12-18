import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { isBannedCallback, markSuspendedNotice } from '../domain/suspendedNotice'

/**
 * OAuth for the Capacitor apps. Google refuses sign-in inside an embedded WebView, so the provider page opens in the system
 * browser (Custom Tabs on Android) and comes back through a custom-scheme deep link. Android registers this exact scheme/host/path
 * in AndroidManifest.xml, and the same URL must be in Supabase > Auth > URL Configuration > Redirect URLs.
 */
export const NATIVE_OAUTH_REDIRECT = 'moni://auth/callback'

const CALLBACK = new URL(NATIVE_OAUTH_REDIRECT)

/** The browser can report "closed" just before the deep link arrives; wait this long before calling it a cancellation. */
export const CANCEL_GRACE_MS = 1500

export type NativeCallback =
  { kind: 'code'; code: string } | { kind: 'error'; message: string; banned: boolean }

/** `null` means the URL is not our callback (any other scheme, host or path is ignored). */
export function parseNativeCallback(rawUrl: string): NativeCallback | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  const isOurs =
    url.protocol === CALLBACK.protocol &&
    url.host === CALLBACK.host &&
    url.pathname === CALLBACK.pathname &&
    !url.username &&
    !url.password
  if (!isOurs) return null

  const query = url.searchParams
  const fragment = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : url.hash)
  const read = (key: string) => query.get(key) ?? fragment.get(key)

  const error = read('error') ?? read('error_code')
  if (error) {
    return {
      kind: 'error',
      message: read('error_description') ?? error,
      banned: isBannedCallback(url.search, url.hash),
    }
  }
  const code = query.get('code')
  if (code) return { kind: 'code', code }
  return { kind: 'error', message: 'Callback without code', banned: false }
}

export class NativeOAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NativeOAuthError'
  }
}

export type NativeOAuthOutcome = 'signed-in' | 'cancelled'

export interface NativeOAuthDeps {
  openUrl: (url: string) => Promise<void>
  closeBrowser: () => Promise<void>
  /** Subscribes to deep links received while the app is running; resolves to the unsubscribe function. */
  onUrlOpen: (listener: (url: string) => void) => Promise<() => void>
  /** Subscribes to the system browser being dismissed; resolves to the unsubscribe function. */
  onBrowserClosed: (listener: () => void) => Promise<() => void>
  getLaunchUrl: () => Promise<string | null>
  exchangeCode: (code: string) => Promise<{ error: Error | null }>
}

export const capacitorOAuthDeps: Omit<NativeOAuthDeps, 'exchangeCode'> = {
  openUrl: (url) => Browser.open({ url }),
  closeBrowser: () => Browser.close(),
  onUrlOpen: async (listener) => {
    const handle = await App.addListener('appUrlOpen', (event) => listener(event.url))
    return () => void handle.remove()
  },
  onBrowserClosed: async (listener) => {
    const handle = await Browser.addListener('browserFinished', listener)
    return () => void handle.remove()
  },
  getLaunchUrl: async () => (await App.getLaunchUrl())?.url ?? null,
}

async function finishCallback(
  callback: NativeCallback,
  exchangeCode: NativeOAuthDeps['exchangeCode'],
): Promise<void> {
  if (callback.kind === 'error') {
    if (callback.banned) markSuspendedNotice()
    throw new NativeOAuthError(callback.message)
  }
  const { error } = await exchangeCode(callback.code)
  if (error) throw error
}

/**
 * Opens the provider page and resolves when the person is signed in, or `cancelled` when they closed the browser without
 * finishing. Rejects on a provider error or a failed code exchange. The session itself reaches the app through
 * supabase's onAuthStateChange, as in the web flow.
 */
export async function runNativeOAuth(
  authUrl: string,
  deps: NativeOAuthDeps,
): Promise<NativeOAuthOutcome> {
  let cancelTimer: ReturnType<typeof setTimeout> | undefined
  let handlingCallback = false
  const unsubscribers: Array<() => void> = []

  let resolve!: (value: NativeOAuthOutcome) => void
  let reject!: (reason: unknown) => void
  const outcome = new Promise<NativeOAuthOutcome>((res, rej) => {
    resolve = res
    reject = rej
  })
  outcome.catch(() => undefined) // The rejection is delivered below; this only silences it while the browser is still opening.

  try {
    // Listeners must be live before the browser can possibly return.
    unsubscribers.push(
      await deps.onUrlOpen((url) => {
        const callback = parseNativeCallback(url)
        if (!callback || handlingCallback) return
        handlingCallback = true
        clearTimeout(cancelTimer)
        void (async () => {
          try {
            // Android ignores close(); the browser goes away on its own when the app comes to the front.
            await deps.closeBrowser().catch(() => undefined)
            await finishCallback(callback, deps.exchangeCode)
            resolve('signed-in')
          } catch (error) {
            reject(error)
          }
        })()
      }),
    )
    unsubscribers.push(
      await deps.onBrowserClosed(() => {
        if (handlingCallback) return
        clearTimeout(cancelTimer)
        cancelTimer = setTimeout(() => resolve('cancelled'), CANCEL_GRACE_MS)
      }),
    )
    await deps.openUrl(authUrl)
    return await outcome
  } finally {
    clearTimeout(cancelTimer)
    for (const off of unsubscribers) off()
  }
}

let launchUrlHandled = false

/**
 * Cold start: if Android killed the app while the person was in the browser, the deep link relaunches it and the callback
 * arrives as the launch URL instead of an `appUrlOpen` event. Runs once per process and never throws.
 */
export async function completeNativeLaunchSignIn(deps: NativeOAuthDeps): Promise<void> {
  if (launchUrlHandled) return
  launchUrlHandled = true
  try {
    const url = await deps.getLaunchUrl()
    const callback = url ? parseNativeCallback(url) : null
    if (callback) await finishCallback(callback, deps.exchangeCode)
  } catch {
    // The welcome screen is where the person lands without a session; they can simply try again.
  }
}

/** Test seam: the cold-start handler runs once per process. */
export function resetLaunchUrlGuardForTests(): void {
  launchUrlHandled = false
}
