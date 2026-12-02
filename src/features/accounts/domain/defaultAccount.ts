import { z } from 'zod'
import type { Account } from './account'

/**
 * `profiles.default_account_id` as the client reads it. Tolerant on purpose: while the migration is not applied the column is
 * absent (undefined), and anything that is not a non-empty string means "no default".
 */
const defaultAccountIdSchema = z.string().min(1).nullish().catch(null)

export function parseDefaultAccountId(value: unknown): string | null {
  return defaultAccountIdSchema.parse(value) ?? null
}

export interface PickDefaultAccountInput {
  /** A value the caller already decided on (editing a movement, a transfer target...). Always wins. */
  explicit?: string | null
  /** What the person already typed in an unsent draft. */
  draft?: string | null
  /** The account the person marked as default in their profile. */
  defaultAccountId?: string | null
  accounts: readonly Pick<Account, 'id' | 'archivedAt'>[]
  /**
   * What to do when none of the above applies. `oldest`: the first non-archived account of the list (ordered oldest first).
   * `single`: the account only when there is exactly one (the AI drafts never guess among several). `none`: empty.
   */
  fallback?: 'oldest' | 'single' | 'none'
}

/**
 * The account a new movement starts on. Priority: explicit value, then draft value, then the profile default when it is still in the
 * list and not archived (a stale or archived default is ignored), then the fallback. Returns '' when there is nothing to pick.
 */
export function pickDefaultAccountId({
  explicit,
  draft,
  defaultAccountId,
  accounts,
  fallback = 'oldest',
}: PickDefaultAccountInput): string {
  if (explicit) return explicit
  if (draft) return draft
  const usable = accounts.filter((a) => a.archivedAt === null)
  if (defaultAccountId && usable.some((a) => a.id === defaultAccountId)) return defaultAccountId
  if (fallback === 'none') return ''
  if (fallback === 'single') return accounts.length === 1 ? (accounts[0]?.id ?? '') : ''
  return usable[0]?.id ?? accounts[0]?.id ?? ''
}
