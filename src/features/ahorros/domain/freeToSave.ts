import type { SavingsOverview } from '@/features/goals/domain/savings'
import { formatArs, type Cents } from '@/shared/lib/money'

export interface SavingsRoom {
  /** Money registered in the accounts: the same figure as Home "Dinero disponible". */
  registeredCents: Cents
  /** Registered money not yet set aside (goals + savings); never negative. */
  freeCents: Cents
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
