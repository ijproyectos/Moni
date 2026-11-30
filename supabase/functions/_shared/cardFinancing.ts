// Credit-card financing helpers: the cost of paying only the minimum, and how a purchase date interacts with
// a card's statement cycle. Both rely on `finConfig`'s reference values (see its header) — neither the real
// contracted rate nor the issuer's real minimum-payment rule is stored anywhere in the schema, so every number
// this file returns is an ESTIMATE, never a bill.
//
// Pure functions only, no Deno-specific globals, no npm imports — same convention as `finSnapshot.ts`, whose
// small date helpers are intentionally duplicated below rather than imported (that file keeps them private;
// see its own header note on duplicating rather than reaching across files).

import { finConfig } from './finConfig.ts'
import type { Pesos } from './finSnapshot.ts'

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function daysInMonthUtc(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate()
}

function isoDate(year: number, month1to12: number, day: number): string {
  const clamped = Math.min(Math.max(day, 1), daysInMonthUtc(year, month1to12))
  return `${year}-${String(month1to12).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`
}

function parseIsoDate(date: string): { year: number; month: number; day: number } {
  const [y = 0, m = 1, d = 1] = date.slice(0, 10).split('-').map(Number)
  return { year: y, month: m, day: d }
}

function daysBetween(from: string, to: string): number {
  const a = parseIsoDate(from)
  const b = parseIsoDate(to)
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000)
}

function addDays(date: string, delta: number): string {
  const { year, month, day } = parseIsoDate(date)
  const t = new Date(Date.UTC(year, month - 1, day + delta))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------------------------------------
// 1. Minimum-payment-vs-full-balance financing cost.

export interface MinimumPaymentFinancingCost {
  months: number
  /** Interest accrued over `months` paying only the assumed minimum every month. */
  totalInterestPesos: Pesos
  /** What the balance would still be after `months`; `0` if it gets paid off sooner. */
  endingBalancePesos: Pesos
  /** Whether the balance reaches 0 within `months` — paying only the minimum can take far longer than that,
   *  or, if the assumed minimum does not outpace interest, never. */
  paidOffWithinMonths: boolean
}

/**
 * "If you only pay the minimum, this is what it costs you over N months": simulates `months` of minimum-only
 * payments against `balancePesos`, using `finConfig.creditCardReferenceTnaPct` and
 * `finConfig.creditCardAssumedMinimumPaymentPercent` (both overridable per call for a what-if). The baseline
 * to compare against is paying the full balance today, which costs 0 interest.
 */
export function minimumPaymentFinancingCost(input: {
  balancePesos: Pesos
  months: number
  referenceTnaPct?: number
  assumedMinimumPaymentPercent?: number
}): MinimumPaymentFinancingCost {
  const monthlyRatePercent = (input.referenceTnaPct ?? finConfig.creditCardReferenceTnaPct) / 12
  const minimumPaymentPercent =
    input.assumedMinimumPaymentPercent ?? finConfig.creditCardAssumedMinimumPaymentPercent
  let balance = input.balancePesos
  let totalInterestPesos = 0
  let paidOff = balance <= 0
  let month = 0
  for (; month < input.months && !paidOff; month++) {
    const interest = round2((balance * monthlyRatePercent) / 100)
    totalInterestPesos = round2(totalInterestPesos + interest)
    balance = round2(balance + interest)
    const payment = Math.min(round2(balance * minimumPaymentPercent), balance)
    balance = round2(balance - payment)
    if (balance <= 0.005) {
      balance = 0
      paidOff = true
    }
  }
  return {
    months: input.months,
    totalInterestPesos,
    endingBalancePesos: balance,
    paidOffWithinMonths: paidOff,
  }
}

// ---------------------------------------------------------------------------------------------------------
// 2. Purchase timing: which statement a hypothetical purchase lands in, and the float gained by delaying it.
//
// Ports the same closing/due-date math as `supabase/migrations/20261033000000_credit_card_statements_and_
// installments.sql`'s `card_day_in_month` / `card_statement_closing_for` / `card_due_for` SQL functions,
// duplicated here on purpose: this module has no DB access (same convention as `finSnapshot.ts`'s header).

/** Mirrors `card_day_in_month`: `day` clamped to the last day of the month containing `onDate`. */
function cardDayInMonth(onDate: string, day: number): string {
  const { year, month } = parseIsoDate(onDate)
  return isoDate(year, month, day)
}

/** Mirrors `card_statement_closing_for`: the closing date of the statement a purchase on `purchaseOn` belongs
 *  to (closing day inclusive). */
function statementClosingFor(purchaseOn: string, closingDay: number): string {
  const thisMonthClosing = cardDayInMonth(purchaseOn, closingDay)
  if (purchaseOn <= thisMonthClosing) return thisMonthClosing
  const { year, month } = parseIsoDate(purchaseOn)
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  return isoDate(nextYear, nextMonth, closingDay)
}

/** Mirrors `card_due_for`: the first due day strictly after the closing date. */
function dueFor(closingOn: string, dueDay: number): string {
  const sameMonthDue = cardDayInMonth(closingOn, dueDay)
  if (sameMonthDue > closingOn) return sameMonthDue
  const { year, month } = parseIsoDate(closingOn)
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  return isoDate(nextYear, nextMonth, dueDay)
}

export interface PurchaseTimingInput {
  /** `accounts.closing_day` for the card (1-31, clamped to short months). */
  closingDay: number
  /** `accounts.due_day` for the card (1-31, clamped to short months). */
  dueDay: number
  /** "YYYY-MM-DD" hypothetical purchase date. */
  purchaseOn: string
}

export interface PurchaseTiming {
  statementClosingOn: string
  dueOn: string
  /** Whole days from `purchaseOn` to `dueOn` — the float this purchase currently gets. */
  daysUntilDue: number
  /** Whether `purchaseOn` already IS the closing day — the latest a purchase can be made and still land in
   *  the statement about to close. */
  landsOnClosingDay: boolean
  /** Extra days of float gained by making the purchase the day after `statementClosingOn` instead of on
   *  `purchaseOn` — i.e. pushing it into the NEXT statement. `0` when the purchase already falls right after
   *  a closing (there is nothing left to gain). */
  extraFloatDaysIfDelayedToNextStatement: number
}

/**
 * Says which statement a hypothetical purchase lands in and how many extra days of float moving it to just
 * after the next closing would buy. See the section header above for the ported SQL logic.
 */
export function assessPurchaseTiming(input: PurchaseTimingInput): PurchaseTiming {
  const statementClosingOn = statementClosingFor(input.purchaseOn, input.closingDay)
  const dueOn = dueFor(statementClosingOn, input.dueDay)
  const daysUntilDue = daysBetween(input.purchaseOn, dueOn)

  const nextClosingOn = statementClosingFor(addDays(statementClosingOn, 1), input.closingDay)
  const nextDueOn = dueFor(nextClosingOn, input.dueDay)
  const extraFloatDaysIfDelayedToNextStatement = Math.max(0, daysBetween(dueOn, nextDueOn))

  return {
    statementClosingOn,
    dueOn,
    daysUntilDue,
    landsOnClosingDay: input.purchaseOn === statementClosingOn,
    extraFloatDaysIfDelayedToNextStatement,
  }
}
