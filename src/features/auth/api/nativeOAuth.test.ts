import {
  CANCEL_GRACE_MS,
  NATIVE_OAUTH_REDIRECT,
  completeNativeLaunchSignIn,
  parseNativeCallback,
  resetLaunchUrlGuardForTests,
  runNativeOAuth,
  type NativeOAuthDeps,
} from './nativeOAuth'
import { readSuspendedNotice, clearSuspendedNotice } from '../domain/suspendedNotice'

vi.mock('@capacitor/app', () => ({ App: {} }))
vi.mock('@capacitor/browser', () => ({ Browser: {} }))

describe('parseNativeCallback', () => {
  it('reads the authorization code', () => {
    expect(parseNativeCallback(`${NATIVE_OAUTH_REDIRECT}?code=abc123`)).toEqual({
      kind: 'code',
      code: 'abc123',
    })
  })

  it('reads provider errors from the query or the fragment', () => {
    expect(
      parseNativeCallback(`${NATIVE_OAUTH_REDIRECT}?error=access_denied&error_description=Nope`),
    ).toEqual({
      kind: 'error',
      message: 'Nope',
      banned: false,
    })
    expect(
      parseNativeCallback(`${NATIVE_OAUTH_REDIRECT}#error=server_error&error_code=user_banned`),
    ).toMatchObject({
      kind: 'error',
      banned: true,
    })
  })

  it('treats a callback without code or error as a malformed error', () => {
    expect(parseNativeCallback(NATIVE_OAUTH_REDIRECT)).toMatchObject({ kind: 'error' })
  })

  it.each([
    'not a url',
    '',
    'https://auth/callback?code=x',
    'moni://evil/callback?code=x',
    'moni://auth/other?code=x',
    'moni://auth/callback/extra?code=x',
    'moni://user@auth/callback?code=x',
    'moni://auth:8080/callback?code=x',
    'other://auth/callback?code=x',
    'https://localhost/auth/callback?code=x',
  ])('ignores %s', (url) => {
    expect(parseNativeCallback(url)).toBeNull()
  })
})

function makeDeps(overrides: Partial<NativeOAuthDeps> = {}) {
  let urlListener: (url: string) => void = () => undefined
  let closedListener: () => void = () => undefined
  const off = vi.fn()
  const deps: NativeOAuthDeps = {
    openUrl: vi.fn().mockResolvedValue(undefined),
    closeBrowser: vi.fn().mockResolvedValue(undefined),
    onUrlOpen: vi.fn(async (listener) => {
      urlListener = listener
      return off
    }),
    onBrowserClosed: vi.fn(async (listener) => {
      closedListener = listener
      return off
    }),
    getLaunchUrl: vi.fn().mockResolvedValue(null),
    exchangeCode: vi.fn().mockResolvedValue({ error: null }),
    ...overrides,
  }
  return {
    deps,
    off,
    emitUrl: (url: string) => urlListener(url),
    emitClosed: () => closedListener(),
  }
}

describe('runNativeOAuth', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearSuspendedNotice()
  })
  afterEach(() => vi.useRealTimers())

  it('opens the provider URL and exchanges the code from the deep link', async () => {
    const { deps, off, emitUrl } = makeDeps()
    const pending = runNativeOAuth('https://provider/auth', deps)
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.openUrl).toHaveBeenCalledWith('https://provider/auth')
    emitUrl(`${NATIVE_OAUTH_REDIRECT}?code=abc`)
    await expect(pending).resolves.toBe('signed-in')
    expect(deps.exchangeCode).toHaveBeenCalledWith('abc')
    expect(deps.closeBrowser).toHaveBeenCalled()
    expect(off).toHaveBeenCalledTimes(2)
  })

  it('ignores foreign deep links and keeps waiting', async () => {
    const { deps, emitUrl } = makeDeps()
    const pending = runNativeOAuth('https://provider/auth', deps)
    await vi.advanceTimersByTimeAsync(0)
    emitUrl('moni://evil/callback?code=x')
    expect(deps.exchangeCode).not.toHaveBeenCalled()
    emitUrl(`${NATIVE_OAUTH_REDIRECT}?code=ok`)
    await expect(pending).resolves.toBe('signed-in')
    expect(deps.exchangeCode).toHaveBeenCalledTimes(1)
  })

  it('rejects on a provider error and flags a suspended account', async () => {
    const { deps, emitUrl } = makeDeps()
    const pending = runNativeOAuth('https://provider/auth', deps)
    const assertion = expect(pending).rejects.toThrow('banned')
    await vi.advanceTimersByTimeAsync(0)
    emitUrl(
      `${NATIVE_OAUTH_REDIRECT}?error=server_error&error_code=user_banned&error_description=banned`,
    )
    await assertion
    expect(deps.exchangeCode).not.toHaveBeenCalled()
    expect(readSuspendedNotice()).toBe(true)
  })

  it('rejects when the code exchange fails', async () => {
    const { deps, emitUrl } = makeDeps({
      exchangeCode: vi.fn().mockResolvedValue({ error: new Error('bad code') }),
    })
    const pending = runNativeOAuth('https://provider/auth', deps)
    const assertion = expect(pending).rejects.toThrow('bad code')
    await vi.advanceTimersByTimeAsync(0)
    emitUrl(`${NATIVE_OAUTH_REDIRECT}?code=x`)
    await assertion
  })

  it('resolves cancelled when the browser closes and no deep link follows', async () => {
    const { deps, emitClosed } = makeDeps()
    const pending = runNativeOAuth('https://provider/auth', deps)
    await vi.advanceTimersByTimeAsync(0)
    emitClosed()
    await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS)
    await expect(pending).resolves.toBe('cancelled')
    expect(deps.exchangeCode).not.toHaveBeenCalled()
  })

  it('does not cancel when the deep link arrives right after the browser closed', async () => {
    const { deps, emitClosed, emitUrl } = makeDeps()
    const pending = runNativeOAuth('https://provider/auth', deps)
    await vi.advanceTimersByTimeAsync(0)
    emitClosed()
    await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS - 100)
    emitUrl(`${NATIVE_OAUTH_REDIRECT}?code=late`)
    emitClosed()
    await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS * 2)
    await expect(pending).resolves.toBe('signed-in')
  })

  it('unsubscribes and rejects when the browser cannot open', async () => {
    const { deps, off } = makeDeps({ openUrl: vi.fn().mockRejectedValue(new Error('no browser')) })
    await expect(runNativeOAuth('https://provider/auth', deps)).rejects.toThrow('no browser')
    expect(off).toHaveBeenCalledTimes(2)
  })
})

describe('completeNativeLaunchSignIn', () => {
  beforeEach(() => resetLaunchUrlGuardForTests())

  it('exchanges the code of a cold-start deep link, once per process', async () => {
    const { deps } = makeDeps({
      getLaunchUrl: vi.fn().mockResolvedValue(`${NATIVE_OAUTH_REDIRECT}?code=cold`),
    })
    await completeNativeLaunchSignIn(deps)
    await completeNativeLaunchSignIn(deps)
    expect(deps.exchangeCode).toHaveBeenCalledTimes(1)
    expect(deps.exchangeCode).toHaveBeenCalledWith('cold')
  })

  it('does nothing for a normal launch or a foreign URL', async () => {
    const none = makeDeps()
    await completeNativeLaunchSignIn(none.deps)
    expect(none.deps.exchangeCode).not.toHaveBeenCalled()

    resetLaunchUrlGuardForTests()
    const foreign = makeDeps({
      getLaunchUrl: vi.fn().mockResolvedValue('moni://evil/callback?code=x'),
    })
    await completeNativeLaunchSignIn(foreign.deps)
    expect(foreign.deps.exchangeCode).not.toHaveBeenCalled()
  })

  it('never throws', async () => {
    const { deps } = makeDeps({
      getLaunchUrl: vi.fn().mockRejectedValue(new Error('plugin missing')),
    })
    await expect(completeNativeLaunchSignIn(deps)).resolves.toBeUndefined()
  })
})
