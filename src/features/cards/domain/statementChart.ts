import type { Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'
import { dayInMonth, dueFor, statementClosingFor } from './cardCalendar'
import type { ScheduledStatement, Statement } from './overview'

/**
 * Share of the expected monthly income used as a reference line for the card statement. It is a rule of thumb: not
 * recorded data and not a limit set by the person. The UI presents it as a reference over estimated income.
 * (Owner decision to revisit: keep, make it configurable, or drop.)
 */
export const CARD_CEILING_SHARE = 0.2
export const STATEMENT_BARS = 6

/** The reference line in cents: `CARD_CEILING_SHARE` of the expected monthly income; null without income. */
export function cardCeilingCents(expectedIncomeCents: Cents | null): Cents | null {
  if (expectedIncomeCents === null || expectedIncomeCents <= 0) return null
  return Math.round(expectedIncomeCents * CARD_CEILING_SHARE)
}

/** The statement the person pays next: the earliest closed-or-open real statement that still has something to pay. */
export function nextStatement(statements: readonly Statement[]): Statement | null {
  return (
    statements
      .filter((s) => s.isStatement && s.closingOn !== null && (s.status === 'billed' || s.status === 'open'))
      .filter((s) => s.remainingCents > 0)
      .sort((a, b) => (a.closingOn ?? '').localeCompare(b.closingOn ?? ''))[0] ?? null
  )
}

export interface StatementBar {
  closingOn: IsoDate
  dueOn: IsoDate | null
  /** What the statement holds now (confirmed charges still unpaid). */
  totalCents: Cents
  installmentsCents: Cents
  /** Everything else on the statement: purchases and fixed charges. */
  otherCents: Cents
  /** Installments of this statement still waiting for confirmation: drawn apart, never part of `totalCents`. */
  scheduledCents: Cents
}

/**
 * Up to six statements starting at the next one, each split into installments and the rest. `installmentsByClosing`
 * holds the confirmed installments of every statement (from its movements); missing data counts as no installments.
 * `scheduled` (from the card overview) adds the installments not confirmed yet to the statement they will fall in, even
 * when that statement has no confirmed charge yet; those get their due date from `dueDay` when known. They are kept in
 * `scheduledCents`, apart from the confirmed total.
 */
export function buildStatementBars(
  statements: readonly Statement[],
  installmentsByClosing: ReadonlyMap<IsoDate, Cents>,
  scheduled: readonly ScheduledStatement[] = [],
  dueDay: number | null = null,
): StatementBar[] {
  const next = nextStatement(statements)
  const firstScheduled = scheduled.map((s) => s.closingOn).sort()[0]
  const from = next?.closingOn ?? firstScheduled
  if (!from) return []
  const scheduledByClosing = new Map(scheduled.map((s) => [s.closingOn, s.amountCents] as const))
  const real = statements.filter(
    (s): s is Statement & { closingOn: IsoDate } =>
      s.isStatement && s.closingOn !== null && s.closingOn >= from,
  )
  const known = new Set(real.map((s) => s.closingOn))
  const onlyScheduled = scheduled
    .filter((s) => s.closingOn >= from && !known.has(s.closingOn))
    .map((s) => s.closingOn)
  const bars = real.map((s): StatementBar => {
    const total = Math.max(0, s.chargedCents - s.paidCents)
    const installments = Math.min(total, installmentsByClosing.get(s.closingOn) ?? 0)
    return {
      closingOn: s.closingOn,
      dueOn: s.dueOn,
      totalCents: total,
      installmentsCents: installments,
      otherCents: total - installments,
      scheduledCents: scheduledByClosing.get(s.closingOn) ?? 0,
    }
  })
  for (const closingOn of onlyScheduled) {
    bars.push({
      closingOn,
      dueOn: dueDay === null ? null : dueFor(closingOn, dueDay),
      totalCents: 0,
      installmentsCents: 0,
      otherCents: 0,
      scheduledCents: scheduledByClosing.get(closingOn) ?? 0,
    })
  }
  return bars.sort((a, b) => a.closingOn.localeCompare(b.closingOn)).slice(0, STATEMENT_BARS)
}

export interface PurchaseTip {
  /** Closing day of the card: purchases after it fall in the following statement. */
  day: number
  /** Month (any ISO date inside it) in which that following statement is due. */
  dueOn: IsoDate
}

/**
 * "Si comprás después del día N, entra en el resumen de <mes>": the statement after the next closing, named by the
 * month it is due. Null when the card has no closing day.
 */
export function purchaseTip(
  closingDay: number | null,
  dueDay: number | null,
  today: IsoDate,
): PurchaseTip | null {
  if (closingDay === null) return null
  const nextClosing = statementClosingFor(today, closingDay)
  const following = dayInMonth(nextClosing, closingDay, 1)
  const dueOn = dueDay === null ? following : dueFor(following, dueDay)
  return { day: closingDay, dueOn }
}
