const native = vi.hoisted(() => ({ value: true }))
const sdk = vi.hoisted(() => ({
  setLogLevel: vi.fn(),
  configure: vi.fn(),
  logIn: vi.fn(),
  logOut: vi.fn(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native.value, getPlatform: () => 'android' },
}))
vi.mock('@revenuecat/purchases-capacitor', () => ({
  LOG_LEVEL: { WARN: 'WARN' },
  PURCHASES_ERROR_CODE: { PURCHASE_CANCELLED_ERROR: '1' },
  Purchases: sdk,
}))

async function load() {
  vi.resetModules()
  vi.stubEnv('VITE_REVENUECAT_ANDROID_API_KEY', 'goog_test')
  return import('./revenueCat')
}

describe('revenueCat user switching', () => {
  beforeEach(() => {
    native.value = true
    for (const fn of Object.values(sdk)) fn.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('configures once and ignores a repeat call for the same user', async () => {
    const rc = await load()
    await rc.configureRevenueCat('u1')
    await rc.configureRevenueCat('u1')
    expect(sdk.configure).toHaveBeenCalledTimes(1)
    expect(sdk.configure).toHaveBeenCalledWith({ apiKey: 'goog_test', appUserID: 'u1' })
    expect(sdk.logIn).not.toHaveBeenCalled()
  })

  it('logs in the new user instead of reconfiguring when the user changes without a sign-out', async () => {
    const rc = await load()
    await rc.configureRevenueCat('u1')
    await rc.configureRevenueCat('u2')
    expect(sdk.configure).toHaveBeenCalledTimes(1)
    expect(sdk.logIn).toHaveBeenCalledWith({ appUserID: 'u2' })
  })

  it('logOut detaches the user and the next configure logs the new one in', async () => {
    const rc = await load()
    await rc.configureRevenueCat('u1')
    await rc.logOutRevenueCat()
    expect(sdk.logOut).toHaveBeenCalledTimes(1)
    await rc.configureRevenueCat('u1')
    expect(sdk.logIn).toHaveBeenCalledWith({ appUserID: 'u1' })
    expect(sdk.configure).toHaveBeenCalledTimes(1)
  })

  it('logOut swallows SDK errors', async () => {
    const rc = await load()
    await rc.configureRevenueCat('u1')
    sdk.logOut.mockRejectedValue(new Error('anonymous'))
    await expect(rc.logOutRevenueCat()).resolves.toBeUndefined()
  })

  it('logOut is a no-op when the SDK was never configured or on web', async () => {
    const rc = await load()
    await rc.logOutRevenueCat()
    expect(sdk.logOut).not.toHaveBeenCalled()
    native.value = false
    await rc.configureRevenueCat('u1')
    await rc.logOutRevenueCat()
    expect(sdk.configure).not.toHaveBeenCalled()
    expect(sdk.logOut).not.toHaveBeenCalled()
  })
})
