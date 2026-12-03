import { availableBalance, isCreditCard, type Account } from '@/features/accounts/domain/account'
import type { SavingsOverview } from '@/features/goals/domain/savings'
import { formatArs, type Cents } from '@/shared/lib/money'
import type { AhorroEntry } from './ahorros'

export interface SavingsRoom {
  /** Money registered in the accounts: the same figure as Home "Dinero disponible". */
  registeredCents: Cents
  /** Registered money not yet set aside (goals + savings); never negative. */
  freeCents: Cents
}

/**
 * How much can still be saved in pesos. Registered money is the sum of the non-card account balances; what is already
 * set aside is what the goals and the savings reserve inside accounts, plus the pesos deposited with no account (they
 * are not in any account's reserve but they were still taken out of what is registered). The opening balance is money
 * saved before the app, so it is not taken from registered money.
 * Returns null while either source is still loading: the caller must not block then.
 */
export function totalSavingsRoom(
  accounts: readonly Account[] | undefined,
  overview: SavingsOverview | undefined,
  entries: readonly AhorroEntry[] | undefined,
): SavingsRoom | null {
  if (!accounts || !overview || !entries) return null
  const registeredCents = availableBalance(accounts)
  const reservedInAccounts = overview.accounts
    .filter((a) => !a.archived && !isCreditCard(a))
    .reduce((sum, a) => sum + a.reservedCents, 0)
  const unassigned = entries
    .filter((e) => e.status === 'posted' && e.currency === 'ARS' && e.accountId === null && e.kind !== 'opening')
    .reduce((sum, e) => sum + (e.kind === 'withdrawal' ? -e.amountCents : e.amountCents), 0)
  return {
    registeredCents,
    freeCents: Math.max(0, registeredCents - reservedInAccounts - Math.max(0, unassigned)),
  }
}

/** Free money of one account as the savings overview reports it; null when it is not there (unknown: do not block). */
export function accountRoom(overview: SavingsOverview | undefined, accountId: string): SavingsRoom | null {
  const account = overview?.accounts.find((a) => a.id === accountId)
  return account ? { registeredCents: account.balanceCents, freeCents: Math.max(0, account.freeCents) } : null
}

/** Message when `amountCents` does not fit in `freeCents`; null when it fits. */
export function overSavingMessage(amountCents: Cents, freeCents: Cents): string | null {
  const excess = amountCents - freeCents
  return excess > 0 ? `Te pasás por ${formatArs(excess)}: solo tenés ${formatArs(freeCents)} libres.` : null
}
