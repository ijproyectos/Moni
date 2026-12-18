import { Capacitor } from '@capacitor/core'
import type { QueryClient } from '@tanstack/react-query'
import { clearAllDrafts } from '@/features/onboarding/domain/localPreferences'
import { clearPersistedCache } from '@/shared/lib/persistedCache'
import { getSupabase } from '@/shared/lib/supabase'
import {
  NATIVE_OAUTH_REDIRECT,
  capacitorOAuthDeps,
  completeNativeLaunchSignIn,
  runNativeOAuth,
  type NativeOAuthDeps,
} from './nativeOAuth'

export const AUTH_CALLBACK_PATH = '/auth/callback'

/**
 * `redirecting`: the web page is navigating to the provider and the session arrives at /auth/callback.
 * `completed`: native sign-in finished in-app. `cancelled`: the person closed the browser; nothing to report.
 */
export type SignInOutcome = 'redirecting' | 'completed' | 'cancelled'

async function signInWithProvider(provider: 'google' | 'apple'): Promise<SignInOutcome> {
  const { auth } = getSupabase()
  if (!Capacitor.isNativePlatform()) {
    const { error } = await auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}${AUTH_CALLBACK_PATH}` },
    })
    if (error) throw error
    return 'redirecting'
  }

  // Inside the app the origin is https://localhost and Google blocks embedded WebViews: use the system browser + deep link.
  const { data, error } = await auth.signInWithOAuth({
    provider,
    options: { redirectTo: NATIVE_OAUTH_REDIRECT, skipBrowserRedirect: true },
  })
  if (error) throw error
  if (!data.url) throw new Error('The auth server returned no sign-in URL')
  const outcome = await runNativeOAuth(data.url, nativeDeps())
  return outcome === 'signed-in' ? 'completed' : 'cancelled'
}

function nativeDeps(): NativeOAuthDeps {
  return {
    ...capacitorOAuthDeps,
    exchangeCode: (code) => getSupabase().auth.exchangeCodeForSession(code),
  }
}

/** Native cold start: finishes a sign-in whose deep link relaunched the app. No-op on web. */
export async function resumeNativeSignIn(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await completeNativeLaunchSignIn(nativeDeps())
}

export function signInWithGoogle(): Promise<SignInOutcome> {
  return signInWithProvider('google')
}

/** Apple exige este login si la app ya ofrece otro proveedor externo (Google) y se sube a la App Store. */
export function signInWithApple(): Promise<SignInOutcome> {
  return signInWithProvider('apple')
}

/** Signs out and wipes everything cached for the account so the next one starts clean. */
export async function signOut(queryClient: QueryClient): Promise<void> {
  const { error } = await getSupabase().auth.signOut()
  if (error) throw error
  await detachPurchases()
  clearUserData(queryClient)
}

/**
 * Detaches RevenueCat from the account that is leaving. Imported lazily so the native SDK never loads on web
 * and auth keeps no static dependency on the plus feature. Never throws.
 */
async function detachPurchases(): Promise<void> {
  try {
    const { logOutRevenueCat } = await import('@/features/plus/api/revenueCat')
    await logOutRevenueCat()
  } catch {
    // Signing out never depends on the purchases SDK.
  }
}

/** Clears the query cache (memory and persisted copy) and per-user local data; device prefs (hidden amounts) are kept. */
export function clearUserData(queryClient: QueryClient): void {
  queryClient.clear()
  void clearPersistedCache()
  clearAllDrafts()
}

/**
 * After an account was deleted: closes the session on this device without asking the server (the account is already gone) and wipes
 * everything local that belonged to it: the query cache (memory and persisted), drafts, per-user keys, the assistant's memory, the
 * push subscription of this browser and any leftover credential. Only the theme choice of the device is kept.
 */
export async function wipeLocalAccountData(queryClient: QueryClient): Promise<void> {
  try {
    await getSupabase().auth.signOut({ scope: 'local' })
  } catch {
    // The account no longer exists server-side: the local session is cleared below either way.
  }
  await detachPurchases()
  clearUserData(queryClient)
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    await (await registration?.pushManager.getSubscription())?.unsubscribe()
  } catch {
    // No push in this browser.
  }
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key === 'moni.theme') continue
      if (key.startsWith('moni') || key.startsWith('sb-')) window.localStorage.removeItem(key)
    }
    window.sessionStorage.clear()
  } catch {
    // Blocked storage: nothing to clear.
  }
}
