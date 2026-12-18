import { QueryClient } from '@tanstack/react-query'
import { saveDraft, loadDraft } from '@/features/onboarding/domain/localPreferences'
import { signInWithApple, signInWithGoogle, signOut, wipeLocalAccountData } from './authActions'
import { NATIVE_OAUTH_REDIRECT } from './nativeOAuth'

const supabaseSignOut = vi.hoisted(() => vi.fn())
const signInWithOAuth = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({
  getSupabase: () => ({ auth: { signOut: supabaseSignOut, signInWithOAuth } }),
}))

const isNativePlatform = vi.hoisted(() => vi.fn(() => false))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform } }))

const runNativeOAuth = vi.hoisted(() => vi.fn())
vi.mock('./nativeOAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./nativeOAuth')>()),
  runNativeOAuth,
}))
vi.mock('@capacitor/app', () => ({ App: {} }))
vi.mock('@capacitor/browser', () => ({ Browser: {} }))

const logOutRevenueCat = vi.hoisted(() => vi.fn())
vi.mock('@/features/plus/api/revenueCat', () => ({ logOutRevenueCat }))

describe('signOut', () => {
  beforeEach(() => {
    supabaseSignOut.mockReset()
    window.sessionStorage.clear()
  })

  it('clears the query cache and onboarding drafts', async () => {
    supabaseSignOut.mockResolvedValue({ error: null })
    const client = new QueryClient()
    client.setQueryData(['transactions', 'user-a'], [1, 2])
    saveDraft('user-a', {
      goals: [],
      slugs: null,
      custom: [],
      usesDollars: false,
      notificationsOptIn: null,
    })
    await signOut(client)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
    expect(loadDraft('user-a')).toBeNull()
  })

  it('detaches RevenueCat after a successful sign-out, and never breaks it if that fails', async () => {
    supabaseSignOut.mockResolvedValue({ error: null })
    logOutRevenueCat.mockReset().mockRejectedValue(new Error('sdk'))
    await expect(signOut(new QueryClient())).resolves.toBeUndefined()
    expect(logOutRevenueCat).toHaveBeenCalledTimes(1)
  })

  it('does not detach RevenueCat when the sign-out fails', async () => {
    supabaseSignOut.mockResolvedValue({ error: new Error('offline') })
    logOutRevenueCat.mockReset()
    await expect(signOut(new QueryClient())).rejects.toThrow('offline')
    expect(logOutRevenueCat).not.toHaveBeenCalled()
  })

  it('keeps the cache when the sign-out fails', async () => {
    supabaseSignOut.mockResolvedValue({ error: new Error('offline') })
    const client = new QueryClient()
    client.setQueryData(['transactions', 'user-a'], [1])
    await expect(signOut(client)).rejects.toThrow('offline')
    expect(client.getQueryData(['transactions', 'user-a'])).toEqual([1])
  })
})

describe('wipeLocalAccountData (after the account was deleted)', () => {
  beforeEach(() => {
    supabaseSignOut.mockReset()
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it('closes the session locally, clears the cache and every Moni / auth key of the device, and keeps only the theme', async () => {
    supabaseSignOut.mockResolvedValue({ error: null })
    window.localStorage.setItem('moni.theme', 'dark')
    window.localStorage.setItem('moni:guide-done:abc', '1')
    window.localStorage.setItem('moni-center-dismissed-abc', '[]')
    window.localStorage.setItem('sb-project-auth-token', '{"access_token":"x"}')
    window.localStorage.setItem('other-site-key', 'keep')
    window.sessionStorage.setItem('moni.agent.position', '{}')
    const client = new QueryClient()
    client.setQueryData(['x'], 1)
    await wipeLocalAccountData(client)
    expect(supabaseSignOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(client.getQueryData(['x'])).toBeUndefined()
    expect(window.localStorage.getItem('moni.theme')).toBe('dark')
    expect(window.localStorage.getItem('other-site-key')).toBe('keep')
    for (const key of ['moni:guide-done:abc', 'moni-center-dismissed-abc', 'sb-project-auth-token']) expect(window.localStorage.getItem(key)).toBeNull()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('still wipes everything when the server session cannot be closed (the account is gone)', async () => {
    supabaseSignOut.mockRejectedValue(new Error('403'))
    window.localStorage.setItem('moni:x', '1')
    await expect(wipeLocalAccountData(new QueryClient())).resolves.toBeUndefined()
    expect(window.localStorage.getItem('moni:x')).toBeNull()
  })
})

describe('sign in with a provider', () => {
  beforeEach(() => {
    signInWithOAuth.mockReset().mockResolvedValue({ data: { url: 'https://provider/auth' }, error: null })
    runNativeOAuth.mockReset()
    isNativePlatform.mockReturnValue(false)
  })

  it('on web redirects to the origin callback with no extra options', async () => {
    await expect(signInWithGoogle()).resolves.toBe('redirecting')
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })
    expect(runNativeOAuth).not.toHaveBeenCalled()
  })

  it('on web surfaces the provider error', async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: new Error('boom') })
    await expect(signInWithApple()).rejects.toThrow('boom')
  })

  it('on native skips the in-app redirect and opens the system browser', async () => {
    isNativePlatform.mockReturnValue(true)
    runNativeOAuth.mockResolvedValue('signed-in')
    await expect(signInWithApple()).resolves.toBe('completed')
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'apple',
      options: { redirectTo: NATIVE_OAUTH_REDIRECT, skipBrowserRedirect: true },
    })
    expect(runNativeOAuth).toHaveBeenCalledWith('https://provider/auth', expect.any(Object))
  })

  it('on native reports a cancellation without throwing', async () => {
    isNativePlatform.mockReturnValue(true)
    runNativeOAuth.mockResolvedValue('cancelled')
    await expect(signInWithGoogle()).resolves.toBe('cancelled')
  })

  it('on native fails when the server returns no URL', async () => {
    isNativePlatform.mockReturnValue(true)
    signInWithOAuth.mockResolvedValue({ data: { url: null }, error: null })
    await expect(signInWithGoogle()).rejects.toThrow()
    expect(runNativeOAuth).not.toHaveBeenCalled()
  })
})
