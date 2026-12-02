import type { Cents } from '@/shared/lib/money'
import {
  BUDGET_GOAL,
  CUSHION_GOAL_MONTHS,
  FIXED_HEALTHY_MAX,
  INSTALLMENTS_HEALTHY_MAX,
  SAVINGS_GOAL,
  computeHealthScore,
  type FactorId,
  type HealthMonthInput,
} from './healthScore'

// "Qué mueve tu puntaje": for each factor below its goal, how many score points reaching that goal would add.
// The points come from the real `computeHealthScore` (score with the factor at its goal minus the current score), never
// from an approximation. The thresholds are the ones healthScore.ts already exports: SAVINGS_GOAL, INSTALLMENTS_HEALTHY_MAX,
// FIXED_HEALTHY_MAX, BUDGET_GOAL and CUSHION_GOAL_MONTHS.

export interface ScoreLever {
  factor: FactorId
  /** Points the score gains when this factor reaches its goal (always > 0). */
  points: number
  /** Monthly peso change needed (save more / pay less in installments / fixed). Null for the budget and cushion factors: a share and a number of months, not an amount. */
  monthlyChangeCents: Cents | null
  /** Current and goal value as fractions (0.09 = 9%), or months for the cushion, for copy. */
  current: number
  goal: number
}

export interface ScoreLevers {
  /** Factors below goal that would add points, biggest gain first (ties keep the order of the factors). */
  actions: ScoreLever[]
  /** Factors with data that are already in goal. */
  achieved: FactorId[]
}

/** The same month with `factor` moved exactly to its goal; null if that factor has no data or is already there. */
export function goalAdjustedInput(month: HealthMonthInput, factor: FactorId): HealthMonthInput | null {
  const income = month.incomeCents
  if (income === null || income <= 0) return null
  switch (factor) {
    case 'savings': {
      const target = Math.floor(income * (1 - SAVINGS_GOAL))
      return month.expenseCents > target ? { ...month, expenseCents: target } : null
    }
    case 'installments': {
      const target = Math.floor(income * INSTALLMENTS_HEALTHY_MAX)
      return month.installmentsCents !== null && month.installmentsCents > target
        ? { ...month, installmentsCents: target }
        : null
    }
    case 'fixed': {
      const target = Math.floor(income * FIXED_HEALTHY_MAX)
      return month.fixedCents !== null && month.fixedCents > target ? { ...month, fixedCents: target } : null
    }
    case 'cushion': {
      const months = month.cushionMonths ?? null
      return months !== null && months < CUSHION_GOAL_MONTHS ? { ...month, cushionMonths: CUSHION_GOAL_MONTHS } : null
    }
    case 'budget':
      return month.budgetCompliance !== null && month.budgetCompliance < BUDGET_GOAL
        ? { ...month, budgetCompliance: BUDGET_GOAL }
        : null
  }
}

const ORDER: readonly FactorId[] = ['savings', 'installments', 'fixed', 'budget', 'cushion']

/** Null when the month cannot be scored (no income). */
export function scoreLevers(month: HealthMonthInput): ScoreLevers | null {
  const now = computeHealthScore(month)
  if (now.kind !== 'ok') return null
  const actions: ScoreLever[] = []
  const achieved: FactorId[] = []
  for (const id of ORDER) {
    const factor = now.factors.find((f) => f.id === id)
    if (!factor || factor.value === null) continue
    const adjusted = goalAdjustedInput(month, id)
    if (adjusted === null) {
      if (factor.tone === 'ok') achieved.push(id)
      continue
    }
    const after = computeHealthScore(adjusted)
    const points = after.kind === 'ok' ? after.score - now.score : 0
    if (points <= 0) continue
    const monthlyChangeCents =
      id === 'savings'
        ? month.expenseCents - adjusted.expenseCents
        : id === 'installments'
          ? (month.installmentsCents ?? 0) - (adjusted.installmentsCents ?? 0)
          : id === 'fixed'
            ? (month.fixedCents ?? 0) - (adjusted.fixedCents ?? 0)
            : null
    const goal =
      id === 'savings'
        ? SAVINGS_GOAL
        : id === 'installments'
          ? INSTALLMENTS_HEALTHY_MAX
          : id === 'fixed'
            ? FIXED_HEALTHY_MAX
            : id === 'cushion'
              ? CUSHION_GOAL_MONTHS
              : BUDGET_GOAL
    actions.push({ factor: id, points, monthlyChangeCents, current: factor.value, goal })
  }
  actions.sort((a, b) => b.points - a.points)
  return { actions, achieved }
}
