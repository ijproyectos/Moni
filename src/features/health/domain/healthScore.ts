import type { Cents } from '@/shared/lib/money'
import { SAVINGS_GOAL } from '@/shared/lib/savingsGoal'

// Salud financiera: a 0-100 score computed in the client from what the person already recorded. Nothing is invented.
//
// Formula (deterministic, documented here once):
//   Five factors, each turned into a 0..100 sub-score and weighted:
//     margen      (35)  margin = (income - consumption) / income (the month's margin, NOT recorded savings; money moved to savings is not consumption)           100 at >= 15%, linear down to 0 at <= 0%
//     cuotas      (20)  installments / income                               100 at <= 20%, linear down to 0 at >= 50%
//     fijos       (20)  fixed expenses + subscriptions / income             100 at <= 35%, linear down to 0 at >= 70%
//     presupuesto (25)  share of the person's budgets not exceeded          100 at >= 80%, linear down to 0 at 0%
//     colchon     (15)  months of reserve = registered ARS savings balance (Ahorros + Metas, net of withdrawals, dollars
//                       never converted) / average monthly expense of the months with expenses in the window.
//                       100 at >= 3 months, linear down to 0 at 0 months. It is a POINT-IN-TIME factor: only the current
//                       month has it (there are no historical balances), past months carry null. Without any savings
//                       record, or without an expense average, it is null (dropped), never a made-up 0; a recorded
//                       balance of 0 does count as 0 months.
//   score = round( sum(weight * sub-score) / sum(weight) ) over the factors that HAVE data. A factor without data
//   (no installments recorded, no budgets...) is shown as "—" and neither adds nor subtracts: its weight is left out.
//   Without income there is no denominator for the first three factors: the state is "sin-datos", never a made-up score.

// Re-exported: the savings goal is defined once in shared/lib/savingsGoal.
export { SAVINGS_GOAL }
export const INSTALLMENTS_HEALTHY_MAX = 0.2
export const FIXED_HEALTHY_MAX = 0.35
export const BUDGET_GOAL = 0.8
export const CUSHION_GOAL_MONTHS = 3

const INSTALLMENTS_ZERO_AT = 0.5
const FIXED_ZERO_AT = 0.7

export type FactorId = 'savings' | 'installments' | 'fixed' | 'budget' | 'cushion'
export type FactorTone = 'ok' | 'warn' | 'bad'

export const FACTOR_WEIGHTS: Record<FactorId, number> = {
  savings: 35,
  installments: 20,
  fixed: 20,
  budget: 25,
  cushion: 15,
}

/** What one month contributes. Null means "no data for that factor". */
export interface HealthMonthInput {
  /** First day of the month, "YYYY-MM-01". */
  month: string
  /** Income to measure against; null/0 means the month has no income recorded. */
  incomeCents: Cents | null
  /** Consumption of the month: expenses WITHOUT money moved to savings (see `consumptionCents`). */
  expenseCents: Cents
  /** Installments charged in the month; null when the person has no installment purchases at all. */
  installmentsCents: Cents | null
  /** Fixed expenses + subscriptions paid in the month; null when the person has none. */
  fixedCents: Cents | null
  /** Share (0..1) of budgets not exceeded; null when there are no budgets. */
  budgetCompliance: number | null
  /**
   * Months of expenses covered by the registered ARS savings balance (point in time: only the current month has it).
   * Null/undefined when there are no savings records or no expense average.
   */
  cushionMonths?: number | null
}

export interface HealthFactor {
  id: FactorId
  label: string
  /** "meta 15%", "sano ≤20%". */
  goalLabel: string
  /** The measured value as a fraction (0.09 = 9%), or months of expenses for the cushion; null when there is no data. */
  value: number | null
  /** 0..100, null when there is no data. */
  subScore: number | null
  tone: FactorTone | null
  toneLabel: string | null
  /** Where the goal marker sits on the bar, 0..1 (always the middle for ratios, 0.8 for the budget). */
  markerPosition: number
  /** Bar fill, 0..1. */
  fill: number
}

export type HealthScore =
  | { kind: 'sin-datos' }
  | { kind: 'ok'; score: number; band: HealthBand; factors: HealthFactor[] }

export type HealthBand = 'excelente' | 'bien' | 'mejorable' | 'cuidado'

export const BAND_LABELS: Record<HealthBand, string> = {
  excelente: 'Excelente',
  bien: 'Bien encaminado',
  mejorable: 'Para mejorar',
  cuidado: 'Ojo con tus números',
}

export function bandOf(score: number): HealthBand {
  if (score >= 80) return 'excelente'
  if (score >= 60) return 'bien'
  if (score >= 40) return 'mejorable'
  return 'cuidado'
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** 100 at or below `healthy`, 0 at or above `zeroAt`, linear between. */
function descending(value: number, healthy: number, zeroAt: number): number {
  return Math.round(100 * clamp01((zeroAt - value) / (zeroAt - healthy)))
}

export function savingsSubScore(rate: number): number {
  return Math.round(100 * clamp01(rate / SAVINGS_GOAL))
}

export function installmentsSubScore(ratio: number): number {
  return descending(ratio, INSTALLMENTS_HEALTHY_MAX, INSTALLMENTS_ZERO_AT)
}

export function fixedSubScore(ratio: number): number {
  return descending(ratio, FIXED_HEALTHY_MAX, FIXED_ZERO_AT)
}

export function budgetSubScore(compliance: number): number {
  return Math.round(100 * clamp01(compliance / BUDGET_GOAL))
}

export function cushionSubScore(months: number): number {
  return Math.round(100 * clamp01(months / CUSHION_GOAL_MONTHS))
}

/** "1,4 meses", "1 mes". */
const MONTHS_FORMAT = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 })
export function monthsText(months: number): string {
  const rounded = Math.round(months * 10) / 10
  return `${MONTHS_FORMAT.format(rounded)} ${rounded === 1 ? 'mes' : 'meses'}`
}

function cushionTone(months: number): [FactorTone, string] {
  if (months >= CUSHION_GOAL_MONTHS) return ['ok', 'Bien']
  if (months >= CUSHION_GOAL_MONTHS / 2) return ['warn', 'Mejorable']
  return ['bad', 'Bajo']
}

function savingsTone(rate: number): [FactorTone, string] {
  if (rate >= SAVINGS_GOAL) return ['ok', 'Bien']
  if (rate >= SAVINGS_GOAL / 2) return ['warn', 'Mejorable']
  return ['bad', 'Bajo']
}

function installmentsTone(ratio: number): [FactorTone, string] {
  if (ratio <= INSTALLMENTS_HEALTHY_MAX) return ['ok', 'Bien']
  if (ratio <= 0.3) return ['warn', 'Ajustado']
  return ['bad', 'Alto']
}

function fixedTone(ratio: number): [FactorTone, string] {
  if (ratio <= FIXED_HEALTHY_MAX) return ['ok', 'Bien']
  if (ratio <= 0.45) return ['warn', 'Ajustado']
  return ['bad', 'Alto']
}

function budgetTone(compliance: number): [FactorTone, string] {
  if (compliance >= BUDGET_GOAL) return ['ok', 'Bien']
  if (compliance >= 0.6) return ['warn', 'Mejorable']
  return ['bad', 'Bajo']
}

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`

function buildFactors(m: HealthMonthInput, income: number): HealthFactor[] {
  const savingsRate = (income - m.expenseCents) / income
  const savingsT = savingsTone(savingsRate)
  const factors: HealthFactor[] = [
    {
      id: 'savings',
      label: 'Margen del mes',
      goalLabel: `meta ${pct(SAVINGS_GOAL)}`,
      value: savingsRate,
      subScore: savingsSubScore(savingsRate),
      tone: savingsT[0],
      toneLabel: savingsT[1],
      markerPosition: 0.5,
      fill: clamp01(savingsRate / (SAVINGS_GOAL * 2)),
    },
  ]

  const ratioFactor = (
    id: 'installments' | 'fixed',
    label: string,
    goalLabel: string,
    cents: Cents | null,
    healthy: number,
    sub: (r: number) => number,
    toneOf: (r: number) => [FactorTone, string],
  ): HealthFactor => {
    if (cents === null) {
      return {
        id,
        label,
        goalLabel,
        value: null,
        subScore: null,
        tone: null,
        toneLabel: null,
        markerPosition: 0.5,
        fill: 0,
      }
    }
    const ratio = cents / income
    const [tone, toneLabel] = toneOf(ratio)
    return {
      id,
      label,
      goalLabel,
      value: ratio,
      subScore: sub(ratio),
      tone,
      toneLabel,
      markerPosition: 0.5,
      fill: clamp01(ratio / (healthy * 2)),
    }
  }

  factors.push(
    ratioFactor(
      'installments',
      'Cuotas sobre ingresos',
      `sano ≤${pct(INSTALLMENTS_HEALTHY_MAX)}`,
      m.installmentsCents,
      INSTALLMENTS_HEALTHY_MAX,
      installmentsSubScore,
      installmentsTone,
    ),
    ratioFactor(
      'fixed',
      'Fijos sobre ingresos',
      `sano ≤${pct(FIXED_HEALTHY_MAX)}`,
      m.fixedCents,
      FIXED_HEALTHY_MAX,
      fixedSubScore,
      fixedTone,
    ),
  )

  const budget = m.budgetCompliance
  const [bTone, bLabel] = budget === null ? [null, null] : budgetTone(budget)
  factors.push({
    id: 'budget',
    label: 'Cumplimiento de presupuesto',
    goalLabel: `meta ${pct(BUDGET_GOAL)}`,
    value: budget,
    subScore: budget === null ? null : budgetSubScore(budget),
    tone: bTone,
    toneLabel: bLabel,
    markerPosition: BUDGET_GOAL,
    fill: budget === null ? 0 : clamp01(budget),
  })

  const cushion = m.cushionMonths ?? null
  const [cTone, cLabel] = cushion === null ? [null, null] : cushionTone(cushion)
  factors.push({
    id: 'cushion',
    label: 'Colchón de ahorro',
    goalLabel: `meta ${CUSHION_GOAL_MONTHS} meses`,
    value: cushion,
    subScore: cushion === null ? null : cushionSubScore(cushion),
    tone: cTone,
    toneLabel: cLabel,
    markerPosition: 0.5,
    fill: cushion === null ? 0 : clamp01(cushion / (CUSHION_GOAL_MONTHS * 2)),
  })
  return factors
}

/** Score of one month. "sin-datos" when there is no income to measure against. */
export function computeHealthScore(month: HealthMonthInput): HealthScore {
  const income = month.incomeCents
  if (income === null || income <= 0) return { kind: 'sin-datos' }
  const factors = buildFactors(month, income)
  let weighted = 0
  let weights = 0
  for (const f of factors) {
    if (f.subScore === null) continue
    weighted += FACTOR_WEIGHTS[f.id] * f.subScore
    weights += FACTOR_WEIGHTS[f.id]
  }
  const score = Math.round(weighted / weights)
  return { kind: 'ok', score, band: bandOf(score), factors }
}

export interface MarginProjection {
  /** What is left over this month (income minus expenses), at the current pace. It is not money recorded as saved. */
  monthlyCents: Cents
  sixMonthsCents: Cents
  twelveMonthsCents: Cents
}

/**
 * Linear projection only: what would be left over in 6 and 12 months if every month ends with the same margin as
 * this one (no interest, no change in habits — just the current pace repeated). Null without income to measure
 * against. Spending at or above income projects to zero, never a negative figure (overspending is a different
 * problem, already covered by the suggestion).
 */
export function projectMargin(month: HealthMonthInput): MarginProjection | null {
  const income = month.incomeCents
  if (income === null || income <= 0) return null
  const monthlyCents = Math.max(0, income - month.expenseCents)
  return { monthlyCents, sixMonthsCents: monthlyCents * 6, twelveMonthsCents: monthlyCents * 12 }
}

export interface HealthSeriesPoint {
  month: string
  /** Null when that month cannot be scored. */
  score: number | null
}

/** Scores of consecutive months (oldest first); months without income come back as null. */
export function healthSeries(months: readonly HealthMonthInput[]): HealthSeriesPoint[] {
  return months.map((m) => {
    const result = computeHealthScore(m)
    return { month: m.month, score: result.kind === 'ok' ? result.score : null }
  })
}

/**
 * Points gained or lost against the previous month; null when the previous month cannot be scored.
 * The series must be built from comparable inputs: the cushion factor exists only for the current month, so callers
 * compute the series for the delta WITHOUT it (see useFinancialHealth), otherwise adding savings would read as a jump.
 */
export function scoreDelta(series: readonly HealthSeriesPoint[]): number | null {
  const last = series[series.length - 1]
  const before = series[series.length - 2]
  if (!last || !before || last.score === null || before.score === null) return null
  return last.score - before.score
}

export type HealthSuggestion =
  | {
      kind: 'save'
      /** Amount to set aside each month, rounded to a whole thousand pesos. */
      amountCents: Cents
      fromRate: number
      toRate: number
      newScore: number
    }
  | { kind: 'reduce'; factor: Exclude<FactorId, 'savings' | 'cushion'>; value: number }
  | { kind: 'cushion'; months: number }
  | { kind: 'keep' }

const SAVE_STEP = 0.03
const THOUSAND = 100_000

/**
 * One suggestion derived from the numbers. If saving is below the goal, it proposes setting aside up to 3 points of the
 * income (never past the goal) and recomputes the score with that saving. Otherwise it points at the weakest factor.
 */
export function suggestImprovement(month: HealthMonthInput): HealthSuggestion | null {
  const result = computeHealthScore(month)
  const income = month.incomeCents
  if (result.kind !== 'ok' || income === null) return null
  const savings = result.factors.find((f) => f.id === 'savings')
  const rate = savings?.value ?? 0
  if (rate < SAVINGS_GOAL) {
    const step = Math.min(SAVE_STEP, SAVINGS_GOAL - rate)
    const amount = Math.max(THOUSAND, Math.round((step * income) / THOUSAND) * THOUSAND)
    const improved = computeHealthScore({ ...month, expenseCents: month.expenseCents - amount })
    if (improved.kind === 'ok') {
      return {
        kind: 'save',
        amountCents: amount,
        fromRate: rate,
        toRate: (income - (month.expenseCents - amount)) / income,
        newScore: improved.score,
      }
    }
  }
  const weakest = result.factors
    .filter((f) => f.id !== 'savings' && f.subScore !== null && f.tone !== 'ok')
    .sort((a, b) => (a.subScore ?? 0) - (b.subScore ?? 0))[0]
  if (weakest && weakest.value !== null) {
    if (weakest.id === 'cushion') return { kind: 'cushion', months: weakest.value }
    return { kind: 'reduce', factor: weakest.id as Exclude<FactorId, 'savings' | 'cushion'>, value: weakest.value }
  }
  return { kind: 'keep' }
}
