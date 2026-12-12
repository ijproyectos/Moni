import { describe, expect, it, vi } from 'vitest'
import { withUserScopedClient, type UserScopedDeps } from './userScopedClient.ts'

const USER = '11111111-2222-3333-4444-555555555555'
const EMAIL = 'persona@example.com'
const TOKEN = 'access.token.secret'
const HASH = 'hashed-token-secret'

interface Options {
  user?: { id?: string; email?: string | null; email_confirmed_at?: string | null } | null
  userError?: { code: string } | null
  linkError?: { code: string } | null
  hash?: string | null
  verifyError?: { code: string } | null
  sessionUserId?: string
  signOutError?: { code: string } | null
  signOutThrows?: boolean
}

function setup(o: Options = {}) {
  const calls = { signOut: [] as Array<{ token: string; scope: string }>, dataTokens: [] as string[], logs: [] as string[] }
  const deps: UserScopedDeps<{ token: string }> = {
    admin: {
      auth: {
        admin: {
          getUserById: async () => ({
            data: { user: o.user === undefined ? { id: USER, email: EMAIL, email_confirmed_at: '2026-01-01' } : o.user },
            error: o.userError ?? null,
          }),
          generateLink: async () => ({
            data: { properties: { hashed_token: o.hash === undefined ? HASH : o.hash } },
            error: o.linkError ?? null,
          }),
          signOut: async (token: string, scope: 'local') => {
            calls.signOut.push({ token, scope })
            if (o.signOutThrows) throw new Error(`boom ${token} ${EMAIL}`)
            return { error: o.signOutError ?? null }
          },
        },
      },
    },
    createAnonClient: () => ({
      auth: {
        verifyOtp: async () => ({
          data: { session: { access_token: TOKEN, user: { id: o.sessionUserId ?? USER } } },
          error: o.verifyError ?? null,
        }),
      },
    }),
    createDataClient: (token) => {
      calls.dataTokens.push(token)
      return { token }
    },
    log: (message, detail) => calls.logs.push(`${message} ${detail ?? ''}`),
  }
  return { deps, calls }
}

describe('withUserScopedClient', () => {
  it('runs with a client carrying the session token, then revokes only that session (scope local)', async () => {
    const { deps, calls } = setup()
    const out = await withUserScopedClient(deps, USER, async (client) => client.token)
    expect(out).toEqual({ ok: true, value: TOKEN })
    expect(calls.dataTokens).toEqual([TOKEN])
    expect(calls.signOut).toEqual([{ token: TOKEN, scope: 'local' }])
  })

  it('aborts without running anything when the session belongs to a different user, and revokes it', async () => {
    const { deps, calls } = setup({ sessionUserId: 'someone-else' })
    const run = vi.fn(async () => 'x')
    const out = await withUserScopedClient(deps, USER, run)
    expect(out).toEqual({ ok: false, reason: 'user_mismatch' })
    expect(run).not.toHaveBeenCalled()
    expect(calls.dataTokens).toHaveLength(0)
    expect(calls.signOut).toEqual([{ token: TOKEN, scope: 'local' }])
  })

  it.each([
    ['user lookup error', { userError: { code: 'x' }, user: null }, 'user_lookup_failed'],
    ['no user', { user: null }, 'user_lookup_failed'],
    ['no email', { user: { id: USER, email: null } }, 'no_confirmed_email'],
    ['unconfirmed email', { user: { id: USER, email: EMAIL, email_confirmed_at: null } }, 'no_confirmed_email'],
    ['generateLink error', { linkError: { code: 'rate' } }, 'link_failed'],
    ['no hashed token', { hash: null }, 'link_failed'],
    ['verifyOtp error', { verifyError: { code: 'otp_expired' } }, 'verify_failed'],
  ] as Array<[string, Options, string]>)('fails closed on %s without running', async (_name, options, reason) => {
    const { deps, calls } = setup(options)
    const run = vi.fn(async () => 'x')
    const out = await withUserScopedClient(deps, USER, run)
    expect(out).toEqual({ ok: false, reason })
    expect(run).not.toHaveBeenCalled()
    expect(calls.dataTokens).toHaveLength(0)
  })

  it('does not break when revocation returns an error or throws', async () => {
    for (const options of [{ signOutError: { code: 'x' } }, { signOutThrows: true }] as Options[]) {
      const { deps } = setup(options)
      const out = await withUserScopedClient(deps, USER, async () => 'answer')
      expect(out).toEqual({ ok: true, value: 'answer' })
    }
  })

  it('revokes the session even when the work throws', async () => {
    const { deps, calls } = setup()
    await expect(
      withUserScopedClient(deps, USER, async () => {
        throw new Error('work failed')
      }),
    ).rejects.toThrow('work failed')
    expect(calls.signOut).toHaveLength(1)
  })

  it('never logs the token, the hash, the email or the user id (including via console)', async () => {
    const spies = (['error', 'warn', 'log', 'info'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    const scenarios: Options[] = [
      { signOutThrows: true },
      { signOutError: { code: 'x' } },
      { sessionUserId: 'other' },
      { verifyError: { code: 'otp_expired' } },
      { linkError: { code: 'rate' } },
      { user: { id: USER, email: EMAIL, email_confirmed_at: null } },
    ]
    const captured: string[] = []
    for (const options of scenarios) {
      const { deps, calls } = setup(options)
      delete (deps as { log?: unknown }).log // use the default console sink
      await withUserScopedClient(deps, USER, async () => 'x')
      captured.push(...calls.logs)
    }
    const all = [...captured, ...spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' ')))].join('\n')
    spies.forEach((s) => s.mockRestore())
    for (const secret of [TOKEN, HASH, EMAIL, USER]) expect(all).not.toContain(secret)
    expect(all).toContain('userScopedClient')
  })
})
