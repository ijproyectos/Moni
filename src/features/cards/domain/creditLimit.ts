import type { Cents } from '@/shared/lib/money'

export interface CreditLimitWarning {
  limitCents: Cents
  /** Debt before the purchase (billed + to be billed + confirmed installments). */
  debtCents: Cents
  /** Installments of other purchases still waiting for confirmation: not debt yet, but they already use the limit. */
  scheduledCents: Cents
  amountCents: Cents
  /** Always negative: how far over the limit the card would be. */
  resultingAvailableCents: Cents
}

/**
 * A card purchase (the whole amount of an installment purchase, since all of it is committed from the
 * first day) larger than the available credit leaves the card over its limit. Returns the numbers for
 * the warning, or null when it fits or the card has no limit set. The commitment is the whole of: confirmed debt +
 * every installment still waiting for confirmation (`scheduledCents`) + the new purchase.
 * `releasedCents` is the amount of the purchase being edited: it is already inside the debt.
 */
export function checkCreditLimit(input: {
  limitCents: Cents | null
  /** Balance of the card account: negative while money is owed. */
  balanceCents: Cents
  amountCents: Cents
  releasedCents?: Cents
  /** Installments of the card not confirmed yet (from `card_scheduled_commitments`); 0 when unknown or none. */
  scheduledCents?: Cents
}): CreditLimitWarning | null {
  if (input.limitCents === null) return null
  const debtCents = Math.max(0, -input.balanceCents - (input.releasedCents ?? 0))
  const scheduledCents = Math.max(0, input.scheduledCents ?? 0)
  const resultingAvailableCents = input.limitCents - debtCents - scheduledCents - input.amountCents
  if (resultingAvailableCents >= 0) return null
  return {
    limitCents: input.limitCents,
    debtCents,
    scheduledCents,
    amountCents: input.amountCents,
    resultingAvailableCents,
  }
}
