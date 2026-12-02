import type { AhorroEntry } from '@/features/ahorros/domain/ahorros'
import { balanceOf } from '@/features/ahorros/domain/ahorros'
import type { SavingsMovement } from '@/features/goals/domain/savings'
import type { Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'

export interface RecordedSavings {
  /**
   * Pesos saved this month, net: deposits minus withdrawals of the free-savings ledger plus goal deposits minus goal
   * withdrawals. Null when nothing in pesos was recorded this month (never a made-up zero).
   */
  arsNetCents: Cents | null
  /** The person has dollar savings (any month). They are never converted to pesos. */
  hasUsd: boolean
}

const monthOf = (date: string) => date.slice(0, 7)

/**
 * What the person actually recorded as saved in the month of `month`, from recorded rows only: `ahorro_entries`
 * (deposit / withdrawal; the opening balance is not savings of the month) and goal movements. Voided rows and
 * movements dated in other months are ignored; only pesos are summed.
 */
export function recordedSavingsOfMonth(
  month: IsoDate,
  ahorroEntries: readonly AhorroEntry[],
  goalMovements: readonly SavingsMovement[],
): RecordedSavings {
  const key = monthOf(month)
  const signed = (kind: 'deposit' | 'withdrawal', cents: Cents) => (kind === 'withdrawal' ? -cents : cents)
  const free = ahorroEntries.filter(
    (e) =>
      e.status === 'posted' &&
      e.currency === 'ARS' &&
      (e.kind === 'deposit' || e.kind === 'withdrawal') &&
      monthOf(e.occurredOn) === key,
  )
  const goals = goalMovements.filter((m) => m.status === 'posted' && monthOf(m.occurredOn) === key)
  const count = free.length + goals.length
  const total =
    free.reduce((sum, e) => sum + signed(e.kind as 'deposit' | 'withdrawal', e.amountCents), 0) +
    goals.reduce((sum, m) => sum + signed(m.kind, m.amountCents), 0)
  return {
    arsNetCents: count === 0 ? null : total,
    hasUsd: balanceOf(ahorroEntries, 'USD') > 0,
  }
}

/**
 * Registered peso savings balance, net of withdrawals: free savings (opening balance, deposits, withdrawals; ARS only)
 * plus goal deposits minus goal withdrawals. Null when the person has NO posted peso savings record at all (never a made-up
 * zero); a balance of 0 with records is 0. Dollars are never converted. Can be negative if withdrawals exceed deposits.
 */
export function registeredSavingsBalanceArs(
  ahorroEntries: readonly AhorroEntry[],
  goalMovements: readonly SavingsMovement[],
): Cents | null {
  const free = ahorroEntries.filter((e) => e.status === 'posted' && e.currency === 'ARS')
  const goals = goalMovements.filter((m) => m.status === 'posted')
  if (free.length + goals.length === 0) return null
  return balanceOf(free, 'ARS') + goals.reduce((sum, m) => sum + (m.kind === 'withdrawal' ? -m.amountCents : m.amountCents), 0)
}
