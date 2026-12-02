import { z } from 'zod'
import { toCents, type Cents } from '@/shared/lib/money'

/**
 * What a credit card has committed in installments that are not confirmed yet (status 'scheduled'). It is not debt, but
 * it already uses part of the credit limit. Comes from the `card_scheduled_commitments` view.
 */
export interface CardCommitment {
  accountId: string
  scheduledCents: Cents
  scheduledCount: number
  /** The part whose statement already closed: ready to confirm. */
  dueCents: Cents
  dueCount: number
}

const rowSchema = z.object({
  account_id: z.string(),
  scheduled_total: z.number().nullable(),
  scheduled_count: z.number().nullable(),
  due_total: z.number().nullable(),
  due_count: z.number().nullable(),
})

export function parseCardCommitments(rows: unknown): CardCommitment[] {
  return z
    .array(rowSchema)
    .parse(rows)
    .map((r) => ({
      accountId: r.account_id,
      scheduledCents: toCents(r.scheduled_total ?? 0),
      scheduledCount: r.scheduled_count ?? 0,
      dueCents: toCents(r.due_total ?? 0),
      dueCount: r.due_count ?? 0,
    }))
}

export const NO_COMMITMENT = {
  scheduledCents: 0,
  scheduledCount: 0,
  dueCents: 0,
  dueCount: 0,
} as const

/** Commitment of one card; zeros when the card has none or the data is not there. */
export function commitmentOf(
  byAccount: ReadonlyMap<string, CardCommitment> | undefined,
  accountId: string,
): Pick<CardCommitment, 'scheduledCents' | 'scheduledCount' | 'dueCents' | 'dueCount'> {
  return byAccount?.get(accountId) ?? NO_COMMITMENT
}
