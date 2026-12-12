// Runs work "as" a linked user from a server-side context that only holds the service role (the WhatsApp webhook).
//
// Why this exists: the Asistente (insights-chat) reads data with the CALLER's JWT and the anon key, so RLS isolates
// people. A WhatsApp message has no JWT. This project signs JWTs with an asymmetric key (ES256) and no private key or
// JWT secret is available to functions, so a token cannot be minted. Instead we ask Auth for a real, short-lived
// session of that user:
//   1. admin.getUserById(userId)            -> the user's email (must be confirmed)
//   2. admin.generateLink('magiclink')      -> hashed_token (no email is sent)
//   3. anon client .verifyOtp(token_hash)   -> a genuine session (access_token + user)
//   4. MANDATORY: session.user.id === userId, otherwise abort before any query runs
//   5. a data client carrying that access_token (same shape as insights-chat/index.ts), so RLS applies as that user
//   6. best effort: revoke exactly that session (scope 'local': 'global', the default, would log the user out of
//      every device, including the app)
//
// The userId must come from the phone link (whatsapp_links), never from message content. Nothing sensitive is ever
// logged: no token, email or full id; only short outcome labels and auth error codes.
//
// Pure of Deno/npm imports on purpose (clients are injected) so Vitest can exercise it.

interface AuthErrorLike {
  code?: string | number | null
  status?: number | null
}

export interface ScopedAdminLike {
  auth: {
    admin: {
      getUserById(id: string): Promise<{
        data: { user: { id?: string; email?: string | null; email_confirmed_at?: string | null } | null } | null
        error: AuthErrorLike | null
      }>
      generateLink(params: { type: 'magiclink'; email: string }): Promise<{
        data: { properties?: { hashed_token?: string | null } | null } | null
        error: AuthErrorLike | null
      }>
      signOut(accessToken: string, scope: 'local'): Promise<{ error: AuthErrorLike | null }>
    }
  }
}

export interface ScopedAnonLike {
  auth: {
    verifyOtp(params: { type: 'magiclink'; token_hash: string }): Promise<{
      data: { session: { access_token: string; user?: { id?: string } | null } | null; user?: { id?: string } | null } | null
      error: AuthErrorLike | null
    }>
  }
}

export interface UserScopedDeps<Data> {
  /** Service-role client. Only used for the Auth admin calls above, never to read the user's data. */
  admin: ScopedAdminLike
  /** A client built with the anon key and no session persistence (used only to exchange the token hash). */
  createAnonClient: () => ScopedAnonLike
  /** A data client whose requests carry `Authorization: Bearer <accessToken>` (RLS applies as that user). */
  createDataClient: (accessToken: string) => Data
  /** Log sink; defaults to console.error. Only ever receives short, non-personal labels. */
  log?: (message: string, detail?: string | number) => void
}

export type ScopedOutcome<R> = { ok: true; value: R } | { ok: false; reason: ScopedFailure }

export type ScopedFailure =
  | 'user_lookup_failed'
  | 'no_confirmed_email'
  | 'link_failed'
  | 'verify_failed'
  | 'user_mismatch'

const LOG = 'userScopedClient'

function errorLabel(error: AuthErrorLike | null | undefined): string | number {
  return error?.code ?? error?.status ?? 'unknown'
}

/**
 * Opens an ephemeral session for `userId`, runs `run` with a data client scoped to that user, and revokes the
 * session afterwards (best effort). Never throws for session problems: they come back as `{ ok: false }` before
 * `run` is called. Errors thrown by `run` itself propagate after the session was revoked.
 */
export async function withUserScopedClient<Data, R>(
  deps: UserScopedDeps<Data>,
  userId: string,
  run: (client: Data) => Promise<R>,
): Promise<ScopedOutcome<R>> {
  const log = deps.log ?? ((message, detail) => console.error(message, detail ?? ''))
  const fail = (reason: ScopedFailure, detail?: string | number): ScopedOutcome<R> => {
    log(`${LOG}: ${reason}`, detail)
    return { ok: false, reason }
  }

  let accessToken: string
  try {
    const found = await deps.admin.auth.admin.getUserById(userId)
    if (found.error || !found.data?.user) return fail('user_lookup_failed', errorLabel(found.error))
    const user = found.data.user
    const email = user.email
    // An unconfirmed address would be confirmed as a side effect of redeeming the link: fail closed instead.
    if (!email || !user.email_confirmed_at) return fail('no_confirmed_email')

    const link = await deps.admin.auth.admin.generateLink({ type: 'magiclink', email })
    const tokenHash = link.data?.properties?.hashed_token
    if (link.error || !tokenHash) return fail('link_failed', errorLabel(link.error))

    const verified = await deps.createAnonClient().auth.verifyOtp({ type: 'magiclink', token_hash: tokenHash })
    const session = verified.data?.session
    if (verified.error || !session?.access_token) return fail('verify_failed', errorLabel(verified.error))
    accessToken = session.access_token

    // The hard guarantee: the session belongs to EXACTLY the linked user, or nothing runs.
    const sessionUserId = session.user?.id ?? verified.data?.user?.id
    if (sessionUserId !== userId) {
      await revoke(deps, accessToken, log)
      return fail('user_mismatch')
    }
  } catch (error) {
    return fail('verify_failed', error instanceof Error ? error.name : 'unknown')
  }

  try {
    return { ok: true, value: await run(deps.createDataClient(accessToken)) }
  } finally {
    await revoke(deps, accessToken, log)
  }
}

/** Revokes only this session. A failure is logged (label only) and never breaks the caller. */
async function revoke(
  deps: UserScopedDeps<unknown>,
  accessToken: string,
  log: (message: string, detail?: string | number) => void,
): Promise<void> {
  try {
    const { error } = await deps.admin.auth.admin.signOut(accessToken, 'local')
    if (error) log(`${LOG}: session revoke failed`, errorLabel(error))
  } catch (error) {
    log(`${LOG}: session revoke failed`, error instanceof Error ? error.name : 'unknown')
  }
}

/** Wires the real clients. `createClient` is supabase-js's, passed in so this module stays free of npm imports. */
export function buildUserScopedDeps<Data>(input: {
  admin: ScopedAdminLike
  supabaseUrl: string
  anonKey: string
  createClient: (url: string, key: string, options: Record<string, unknown>) => unknown
}): UserScopedDeps<Data> {
  const authOptions = { persistSession: false, autoRefreshToken: false }
  return {
    admin: input.admin,
    createAnonClient: () => input.createClient(input.supabaseUrl, input.anonKey, { auth: authOptions }) as ScopedAnonLike,
    createDataClient: (accessToken) =>
      input.createClient(input.supabaseUrl, input.anonKey, {
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
        auth: authOptions,
      }) as Data,
  }
}
