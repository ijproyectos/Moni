import {
  assessPaydayRisk,
  estimatePayday,
  freeMarginUntilPayday,
  type PaceRiskSeverity,
} from '../../../../supabase/functions/_shared/finSnapshot.ts'
import type { Cents } from '@/shared/lib/money'
import { addDays, type IsoDate } from '@/shared/lib/month'

// "¿Llegás al próximo cobro?": does the current spending pace reach the next payday?
//
// The maths is NOT written here: the payday estimate (`estimatePayday`) and the pace-vs-balance comparison
// (`assessPaydayRisk`) are the same tested functions the edge functions use (supabase/functions/_shared/finSnapshot.ts,
// pure TypeScript, no Deno APIs). This module only adapts the app's cents to that file's pesos and back, and decides
// which honest message applies when a piece of data is missing. Nothing is estimated without data, and no interest or
// financing cost is involved.
//
// The balance is first reduced by what is already known to leave the same cash accounts before payday (fixed
// expenses, subscriptions, closed card statements: see `paydayDues.ts`), and the pace is computed WITHOUT the scheduled
// payments already made in the window, so a fixed bill is never counted twice (once as pace, once as an upcoming due).

/**
 * If the last recorded income is older than this many days, the payday pattern is considered stale and no payday is
 * projected (a data-freshness guard, not an economic parameter).
 */
export const PAYDAY_MAX_AGE_DAYS = 62

/** How many obligations are listed by name in the breakdown (a presentation count). */
export const TOP_DUES = 3

export interface DatedAmount {
  occurredOn: IsoDate
  amountCents: Cents
}

/** An obligation known in advance (see paydayDues.ts). `dueOn` null means the date is unknown. */
export interface PaydayDue {
  name: string
  dueOn: IsoDate | null
  amountCents: Cents
  source: 'fijo' | 'suscripcion' | 'tarjeta'
  /** True when the money leaves one of the cash/bank/wallet accounts the balance is built from. */
  cashFunded: boolean
}

/** A scheduled payment (fixed bill or subscription charge) already made, so it can be taken out of the pace. */
export interface ScheduledPayment {
  /** The movement it created; null when the app does not link the charge to its movement (subscriptions). */
  transactionId: string | null
  occurredOn: IsoDate
  amountCents: Cents
}

export interface PaydayOutlookInput {
  today: IsoDate
  /** Posted income movements (a few months of history; only their dates and amounts are used). */
  incomes: readonly DatedAmount[]
  /** Posted expenses paid with money the person has now (cash, bank, wallet), not card purchases. */
  expenses: readonly (DatedAmount & { id: string })[]
  /** Sum of cash + bank + wallet balances; null when the person has no such account. */
  balanceCents: Cents | null
  /** Obligations not paid yet (any date; the ones due after payday are ignored here). */
  dues: readonly PaydayDue[]
  /** Fixed bills and subscription charges already paid from cash accounts (any date; only the window is used). */
  scheduledPaid: readonly ScheduledPayment[]
}

export interface DueLine {
  name: string
  dueOn: IsoDate
  amountCents: Cents
}

/** The work shown to the person: balance, minus what falls due before payday, equals what is really available. */
export interface PaydayBreakdown {
  balanceCents: Cents
  /** Sum of unpaid obligations due up to and including payday (overdue ones included) that leave cash. */
  duesCents: Cents
  duesCount: number
  /** The biggest ones, at most TOP_DUES. */
  topDues: DueLine[]
  /** Known obligations before payday left out: paid with card (statement still open) or from accounts outside the balance, or undated. */
  notCountedCount: number
  /** balance - dues (can be negative). */
  availableCents: Cents
}

export type PaydayOutlook =
  /** No income recorded at all: there is no pattern to project a payday from. */
  | { kind: 'sin-ingresos' }
  /** Income exists but the last one is too old to trust. */
  | { kind: 'sin-cobro-reciente'; lastPaydayOn: IsoDate }
  /** Payday is known but the person has no cash/bank/wallet account to measure against. */
  | { kind: 'sin-saldo'; nextPaydayOn: IsoDate; daysLeft: number; monthsObserved: number }
  /** The estimated payday is today. */
  | { kind: 'cobras-hoy'; monthsObserved: number }
  /** Payday and balance are known, but no expense was recorded since the last payday: the pace is unknown. */
  | {
      kind: 'sin-gastos'
      nextPaydayOn: IsoDate
      daysLeft: number
      monthsObserved: number
      breakdown: PaydayBreakdown
      /** What is available allows per day until payday (0 when there is nothing left). */
      dailyBudgetCents: Cents
    }
  | {
      kind: 'ok'
      /** Whether the balance covers the days to payday at the current pace. */
      reaches: boolean
      severity: PaceRiskSeverity
      nextPaydayOn: IsoDate
      /** Days from today to the estimated payday (payday itself not counted); at least 1. */
      daysLeft: number
      monthsObserved: number
      breakdown: PaydayBreakdown
      /** True when the obligations alone exceed the balance: the shortfall is then exactly dues - balance, whatever the pace. */
      byObligations: boolean
      /** What is left to spend per day until payday (0 when there is nothing left). */
      dailyBudgetCents: Cents
      /** What has been spent per day since the last payday, without the scheduled payments already made. */
      dailyPaceCents: Cents
      /** Money short at payday if the pace continues; 0 when it reaches. */
      shortfallCents: Cents
      /** Money left over at payday if the pace continues; 0 when it does not reach. */
      cushionCents: Cents
    }

const toPesos = (cents: Cents): number => cents / 100
const toCentsRounded = (pesos: number): Cents => Math.round(pesos * 100)

/**
 * Days from `from` to `to` counting both ends (>= 1). Borrowed from finSnapshot's own date arithmetic through its
 * public `freeMarginUntilPayday` so there is no second calendar implementation here.
 */
function daysInclusive(from: IsoDate, to: IsoDate): number {
  return freeMarginUntilPayday({
    today: from,
    nextPaydayOn: to,
    incomeThisPeriodPesos: 0,
    committedRemainingPesos: 0,
    spentSoFarPesos: 0,
  }).daysUntilPayday as number
}

export function paydayOutlook(input: PaydayOutlookInput): PaydayOutlook {
  const rows = input.incomes
    .filter((i) => i.amountCents > 0)
    .map((i) => ({ occurred_on: i.occurredOn, amount: toPesos(i.amountCents) }))
  let estimate = estimatePayday(rows, input.today)
  if (estimate.lastPaydayOn === null || estimate.nextPaydayOn === null) return { kind: 'sin-ingresos' }
  const lastPaydayOn = estimate.lastPaydayOn

  if (lastPaydayOn <= input.today && daysInclusive(lastPaydayOn, input.today) - 1 > PAYDAY_MAX_AGE_DAYS) {
    return { kind: 'sin-cobro-reciente', lastPaydayOn }
  }
  // Already paid today and the pattern says "today": the next payday is the following occurrence, not this one.
  if (estimate.nextPaydayOn === input.today && lastPaydayOn === input.today) {
    estimate = estimatePayday(rows, addDays(input.today, 1))
    if (estimate.nextPaydayOn === null) return { kind: 'sin-ingresos' }
  }
  const nextPaydayOn = estimate.nextPaydayOn as IsoDate
  const monthsObserved = estimate.monthsObserved
  if (nextPaydayOn === input.today) return { kind: 'cobras-hoy', monthsObserved }

  const daysUntilPayday = daysInclusive(input.today, nextPaydayOn)
  const daysLeft = daysUntilPayday - 1
  if (input.balanceCents === null) return { kind: 'sin-saldo', nextPaydayOn, daysLeft, monthsObserved }

  const dueItems = input.dues.filter((d) => d.amountCents > 0 && d.dueOn !== null && d.dueOn <= nextPaydayOn)
  const counted = dueItems.filter((d) => d.cashFunded)
  const duesCents = counted.reduce((sum, d) => sum + d.amountCents, 0)
  const topDues = [...counted]
    .sort((x, y) => y.amountCents - x.amountCents)
    .slice(0, TOP_DUES)
    .map((d) => ({ name: d.name, dueOn: d.dueOn as IsoDate, amountCents: d.amountCents }))
  const breakdown: PaydayBreakdown = {
    balanceCents: input.balanceCents,
    duesCents,
    duesCount: counted.length,
    topDues,
    notCountedCount:
      dueItems.filter((d) => !d.cashFunded).length + input.dues.filter((d) => d.dueOn === null && d.amountCents > 0).length,
    availableCents: input.balanceCents - duesCents,
  }

  // Pace: expenses since the last payday, minus the scheduled payments already made (they are in `dues`' world, not in the pace).
  const windowStart = lastPaydayOn <= input.today ? lastPaydayOn : input.today
  const inWindow = input.expenses.filter((e) => e.occurredOn >= windowStart && e.occurredOn <= input.today)
  const linkedIds = new Set(input.scheduledPaid.flatMap((p) => (p.transactionId === null ? [] : [p.transactionId])))
  const daily = inWindow.filter((e) => !linkedIds.has(e.id))
  const unlinkedScheduledCents = input.scheduledPaid
    .filter((p) => p.transactionId === null && p.occurredOn >= windowStart && p.occurredOn <= input.today)
    .reduce((sum, p) => sum + p.amountCents, 0)
  const spentCents = Math.max(0, daily.reduce((sum, e) => sum + e.amountCents, 0) - unlinkedScheduledCents)
  const daysElapsed = daysInclusive(windowStart, input.today)
  const risk = assessPaydayRisk({
    balancePesos: toPesos(breakdown.availableCents),
    spentPesos: toPesos(spentCents),
    daysElapsedInWindow: daysElapsed,
    daysUntilPayday,
  })
  const dailyBudgetCents = Math.max(0, toCentsRounded(risk.dailyBudgetPesos))
  const dailyPaceCents = toCentsRounded(risk.dailyPaceSoFarPesos)

  // Obligations alone exceed the balance: it is a shortfall whatever the pace, by exactly that difference.
  if (duesCents > input.balanceCents) {
    return {
      kind: 'ok',
      reaches: false,
      severity: 'risk',
      nextPaydayOn,
      daysLeft,
      monthsObserved,
      breakdown,
      byObligations: true,
      dailyBudgetCents: 0,
      dailyPaceCents,
      shortfallCents: duesCents - input.balanceCents,
      cushionCents: 0,
    }
  }
  if (daily.length === 0 && spentCents === 0) {
    return { kind: 'sin-gastos', nextPaydayOn, daysLeft, monthsObserved, breakdown, dailyBudgetCents }
  }
  const shortfallCents = toCentsRounded(risk.projectedShortfallPesos)
  const projectedCents = toCentsRounded(risk.dailyPaceSoFarPesos * daysUntilPayday)
  const reaches = shortfallCents === 0 && breakdown.availableCents >= 0
  return {
    kind: 'ok',
    reaches,
    severity: risk.severity,
    nextPaydayOn,
    daysLeft,
    monthsObserved,
    breakdown,
    byObligations: false,
    dailyBudgetCents,
    dailyPaceCents,
    shortfallCents,
    cushionCents: reaches ? Math.max(0, breakdown.availableCents - projectedCents) : 0,
  }
}
