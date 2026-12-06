import { fetchRemoteVersion, parseRemoteVersion } from './versionRepository'

const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('fetchRemoteVersion', () => {
  it('returns the parsed version and bypasses caches', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json({ version: '0.6.0', commit: 'abc1234', builtAt: 'x' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchRemoteVersion()).resolves.toEqual({ version: '0.6.0', commit: 'abc1234' })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/^\/version\.json\?ts=\d+$/)
    expect(init.cache).toBe('no-store')
  })
  it('returns null for a malformed body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 200 })))
    await expect(fetchRemoteVersion()).resolves.toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ nope: true })))
    await expect(fetchRemoteVersion()).resolves.toBeNull()
  })
  it('returns null for a non-200 response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ version: '0.6.0' }, { status: 503 })))
    await expect(fetchRemoteVersion()).resolves.toBeNull()
  })
  it('returns null when offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(fetchRemoteVersion()).resolves.toBeNull()
  })
  it('aborts and returns null after 8 seconds', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          }),
      ),
    )
    const pending = fetchRemoteVersion()
    await vi.advanceTimersByTimeAsync(8000)
    await expect(pending).resolves.toBeNull()
  })
})

describe('parseRemoteVersion', () => {
  it('accepts a missing commit and rejects bad shapes', () => {
    expect(parseRemoteVersion({ version: '0.6.0' })).toEqual({ version: '0.6.0', commit: '' })
    expect(parseRemoteVersion({ version: 'latest' })).toBeNull()
    expect(parseRemoteVersion({ version: '0.6.0', commit: 5 })).toBeNull()
    expect(parseRemoteVersion(null)).toBeNull()
  })
})
