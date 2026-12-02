import { z } from 'zod'
import { toCents, type Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'

// Shape returned by public.get_card_overview. Amounts arrive as JSON numbers and become cents here.
const cents = z.number().transform((value) => toCents(value))
const nullableCents = z
  .number()
  .nullable()
  .transform((value) => (value === null ? null : toCents(value)))

const rawOverviewSchema = z.object({
  account_id: z.string(),
  configured: z.boolean(),
  credit_limit: nullableCents,
  closing_day: z.number().nullable(),
  due_day: z.number().nullable(),
  billed: cents,
  open: cents,
  future: cents,
  debt_total: cents,
  in_favor: cents,
  available: nullableCents,
  next_closing_on: z.string().nullable(),
  next_due_on: z.string().nullable(),
  statements: z.array(
    z.object({
      closing_on: z.string().nullable(),
      due_on: z.string().nullable(),
      charged: cents,
      paid: cents,
      remaining: cents,
      phase: z.enum(['closed', 'open', 'future']),
      status: z.enum(['paid', 'billed', 'open', 'future']),
    }),
  ),
  // Added by migration 20261226000000. Optional so an older function version (without them) still parses: zero defaults.
  scheduled_total: cents.optional(),
  scheduled_due_total: cents.optional(),
  scheduled_due_count: z.number().optional(),
  scheduled_by_statement: z
    .array(
      z.object({
        closing_on: z.string(),
        amount: cents,
        count: z.number(),
        due: z.boolean(),
      }),
    )
    .optional(),
})

/** Where a statement stands: paid, billed (closed and unpaid), the one in progress, or still to come. */
export type StatementStatus = 'paid' | 'billed' | 'open' | 'future'

export interface Statement {
  /** Null for the debt that came before Moni (opening debt). */
  closingOn: IsoDate | null
  dueOn: IsoDate | null
  /**
   * True only for a real statement: the card has a closing day and the bucket is a closing date. The RPC does not
   * return its own `is_statement` flag, so it is derived here. Without a closing day the RPC makes one bucket per
   * purchase day (keyed by `occurred_on`); those are not statements.
   */
  isStatement: boolean
  chargedCents: Cents
  paidCents: Cents
  remainingCents: Cents
  status: StatementStatus
}

/** Installments of one statement that are still waiting for the person's confirmation. */
export interface ScheduledStatement {
  closingOn: IsoDate
  amountCents: Cents
  count: number
  /** The closing date has arrived: they can be confirmed now. */
  due: boolean
}

export interface CardOverview {
  accountId: string
  configured: boolean
  creditLimitCents: Cents | null
  closingDay: number | null
  dueDay: number | null
  /** Closed statements still unpaid ("deuda facturada"). */
  billedCents: Cents
  /** The statement in progress ("por facturar"). */
  openCents: Cents
  /** Statements after it: installments still to come ("cuotas futuras"). */
  futureCents: Cents
  /** billed + open + future: what is owed, installments included. */
  debtTotalCents: Cents
  /** Credit beyond the whole debt. */
  inFavorCents: Cents
  /** Limit minus total debt minus scheduled installments; null without a limit, negative when over it. */
  availableCents: Cents | null
  /**
   * Installments not confirmed yet ("por confirmar"): NOT part of `debtTotalCents`, statements or spending, but they do
   * reduce `availableCents` because the purchase already uses the limit. 0 when none (or on an older database function).
   */
  scheduledTotalCents: Cents
  /** The part of them whose statement already closed: ready to confirm. */
  scheduledDueTotalCents: Cents
  scheduledDueCount: number
  /** Scheduled amount by statement closing date, ascending. */
  scheduledByStatement: ScheduledStatement[]
  nextClosingOn: IsoDate | null
  nextDueOn: IsoDate | null
  statements: Statement[]
}

export function parseCardOverview(payload: unknown): CardOverview | null {
  if (payload === null || payload === undefined) return null
  const raw = rawOverviewSchema.parse(payload)
  return {
    accountId: raw.account_id,
    configured: raw.configured,
    creditLimitCents: raw.credit_limit,
    closingDay: raw.closing_day,
    dueDay: raw.due_day,
    billedCents: raw.billed,
    openCents: raw.open,
    futureCents: raw.future,
    debtTotalCents: raw.debt_total,
    inFavorCents: raw.in_favor,
    availableCents: raw.available,
    scheduledTotalCents: raw.scheduled_total ?? 0,
    scheduledDueTotalCents: raw.scheduled_due_total ?? 0,
    scheduledDueCount: raw.scheduled_due_count ?? 0,
    scheduledByStatement: (raw.scheduled_by_statement ?? []).map((s) => ({
      closingOn: s.closing_on,
      amountCents: s.amount,
      count: s.count,
      due: s.due,
    })),
    nextClosingOn: raw.next_closing_on,
    nextDueOn: raw.next_due_on,
    statements: raw.statements.map((s) => ({
      closingOn: s.closing_on,
      dueOn: s.due_on,
      isStatement: raw.closing_day !== null && s.closing_on !== null,
      chargedCents: s.charged,
      paidCents: s.paid,
      remainingCents: s.remaining,
      status: s.status,
    })),
  }
}

/** Purchases of a card that belong to no statement (the card has no closing day), grouped as one. */
export interface UnstatementedGroup {
  totalCents: Cents
  /** Distinct purchase days that make up the group. */
  dates: IsoDate[]
}

export interface SplitStatements {
  /** Real statements, plus the opening debt (`closingOn === null`). */
  statements: Statement[]
  /** Null when every bucket is a statement. */
  unstatemented: UnstatementedGroup | null
}

/** Separates the buckets that are real statements from the per-day ones of a card without closing day. */
export function splitStatements(statements: readonly Statement[]): SplitStatements {
  const loose = statements.filter((s) => s.closingOn !== null && !s.isStatement)
  return {
    statements: statements.filter((s) => s.closingOn === null || s.isStatement),
    unstatemented:
      loose.length === 0
        ? null
        : {
            totalCents: loose.reduce((sum, s) => sum + s.chargedCents, 0),
            dates: loose.map((s) => s.closingOn as IsoDate).sort(),
          },
  }
}
