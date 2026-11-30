// Suggests a split of take-home pay across fijos/deuda/ahorro/libre that responds to the person's actual
// numbers (from a Fase-1 financial snapshot), instead of a fixed generic split like "50/30/20". This is a
// JUDGMENT-CALL HEURISTIC, not a formula from a cited source — every weighting decision is reasoned about in
// the comments below so a human can review and tune it before this ever reaches a user-facing surface
// (Fase 3/4). It reuses `finConfig`'s reference TNA to gauge how expensive a revolving card balance currently
// is (see that file's header: this is an estimate, never the card's real rate).

import { finConfig } from './finConfig.ts'
import type { Pesos } from './finSnapshot.ts'

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export interface SalaryDistributionInput {
  incomePesos: Pesos
  /** Fixed expenses + subscriptions for the period (e.g. `MonthActivity.fixedTotalPesos`). */
  fixedExpensesPesos: Pesos
  /** Credit-card balance actually carried as revolving debt (not paid in full last statement) — the figure
   *  `finSnapshot.ts`'s `monthlyInterestCostPesos` would apply to if a real rate existed. Pass `0` when every
   *  card is paid in full. */
  revolvingCardBalancePesos: Pesos
  /** Minimum scheduled debt payments due this period (installment minimums, any assumed card minimum). */
  minimumDebtPaymentsPesos: Pesos
  /** Sum of the person's already-committed monthly goal contributions. The suggestion never recommends less
   *  for `ahorro` than this, when there is enough income left to honor it. */
  goalContributionsPesos: Pesos
}

export type SalaryBucket = 'fijos' | 'deuda' | 'ahorro' | 'libre'

export type SalaryDistributionReason =
  | 'income_insufficient_for_fixed_and_minimums'
  | 'fixed_expenses_exceed_baseline'
  | 'high_interest_revolving_debt'
  | 'no_debt_pressure'
  | 'slack_available_for_savings'

export interface SalaryDistributionSuggestion {
  /** Percent of `incomePesos` suggested per bucket. Sums to 100 by construction (`libre` absorbs the
   *  rounding remainder) UNLESS `income_insufficient_for_fixed_and_minimums` is present, in which case
   *  `fijos` alone can exceed 100 — there genuinely is not enough income, and this heuristic does not hide
   *  that by inventing room for `ahorro`/`libre`. */
  percentages: Record<SalaryBucket, number>
  pesos: Record<SalaryBucket, Pesos>
  /** Machine-readable reasons for the adjustments made, for a future UI/chat layer to turn into copy — no
   *  free text here, same "no user-facing copy in this data layer" rule as `finSnapshot.ts`'s `SuggestedAction`. */
  reasons: SalaryDistributionReason[]
}

/**
 * Heuristic (a judgment call, not a cited formula):
 *
 * 1. `fijos` is never suggested below what is actually committed (`fixedExpensesPesos`) — there is no point
 *    suggesting less than reality already requires.
 * 2. If `fijos` alone consumes all or more of `incomePesos`, every other bucket floors at 0 and the
 *    suggestion says so (`income_insufficient_for_fixed_and_minimums`) instead of pretending there is room.
 * 3. `deuda` starts at covering `minimumDebtPaymentsPesos`. Extra slack (income left after `fijos` and the
 *    debt minimums) is redirected toward `deuda` in proportion to how much of income the revolving balance's
 *    ESTIMATED monthly interest (`finConfig.creditCardReferenceTnaPct / 12`) would eat if untouched: every
 *    percentage point of income the estimated interest represents redirects 5 percentage points of slack to
 *    `deuda` instead of `ahorro`/`libre`, capped at 50% of slack — carrying an expensive revolving balance is
 *    this phase's single most expensive thing the budget can act on, so it outweighs further savings, but
 *    never fully crowds out `libre`.
 * 4. Whatever is left after that splits between `ahorro` and `libre`: `ahorro` gets 45% of it when debt
 *    pressure is low (saving is cheap when there's no expensive debt competing for it) and 35% when debt
 *    pressure is high (favoring extra debt paydown over further savings) — but `ahorro` never drops below
 *    `goalContributionsPesos` when there's enough left to cover it, since those are commitments already made.
 */
export function suggestSalaryDistribution(input: SalaryDistributionInput): SalaryDistributionSuggestion {
  const income = input.incomePesos
  const fijosPesos = Math.max(0, input.fixedExpensesPesos)

  if (income <= 0 || income - fijosPesos <= 0) {
    return buildSuggestion(income, {
      fijos: fijosPesos,
      deuda: 0,
      ahorro: 0,
      libre: 0,
    }, ['income_insufficient_for_fixed_and_minimums'])
  }

  const remainingAfterFijos = round2(income - fijosPesos)
  const deudaFloor = Math.min(Math.max(0, input.minimumDebtPaymentsPesos), remainingAfterFijos)
  const slack = round2(remainingAfterFijos - deudaFloor)

  if (slack <= 0) {
    return buildSuggestion(income, {
      fijos: fijosPesos,
      deuda: deudaFloor,
      ahorro: 0,
      libre: 0,
    }, ['income_insufficient_for_fixed_and_minimums'])
  }

  const estimatedMonthlyInterestPesos = round2(
    (Math.max(0, input.revolvingCardBalancePesos) * finConfig.creditCardReferenceTnaPct) / 12 / 100,
  )
  const debtPressureRatio = Math.min(1, estimatedMonthlyInterestPesos / income)
  const extraToDebtPercent = Math.min(0.5, debtPressureRatio * 5)
  const extraToDebtPesos = round2(slack * extraToDebtPercent)
  const deudaPesos = round2(deudaFloor + extraToDebtPesos)
  const remainingForSavingsAndFree = round2(slack - extraToDebtPesos)

  const ahorroShareOfRemainder = debtPressureRatio > 0.05 ? 0.35 : 0.45
  const ahorroFromShare = round2(remainingForSavingsAndFree * ahorroShareOfRemainder)
  const ahorroFloor = Math.min(Math.max(0, input.goalContributionsPesos), remainingForSavingsAndFree)
  const ahorroPesos = Math.max(ahorroFromShare, ahorroFloor)
  const librePesos = Math.max(0, round2(remainingForSavingsAndFree - ahorroPesos))

  const reasons: SalaryDistributionReason[] = []
  if (fijosPesos / income > 0.6) reasons.push('fixed_expenses_exceed_baseline')
  reasons.push(debtPressureRatio > 0.05 ? 'high_interest_revolving_debt' : 'no_debt_pressure')
  if (remainingForSavingsAndFree > income * 0.1) reasons.push('slack_available_for_savings')

  return buildSuggestion(income, { fijos: fijosPesos, deuda: deudaPesos, ahorro: ahorroPesos, libre: librePesos }, reasons)
}

function buildSuggestion(
  income: Pesos,
  pesos: Record<SalaryBucket, Pesos>,
  reasons: SalaryDistributionReason[],
): SalaryDistributionSuggestion {
  const percentOf = (value: Pesos): number => (income > 0 ? Math.round((value / income) * 100) : 0)
  const fijosPercent = percentOf(pesos.fijos)
  const deudaPercent = percentOf(pesos.deuda)
  const ahorroPercent = percentOf(pesos.ahorro)
  // `libre` absorbs the rounding remainder so the four percentages always sum to exactly 100 (except the
  // insufficient-income case, where `fijos` alone can already be >= 100 and the remainder is clamped at 0).
  const librePercent = Math.max(0, 100 - fijosPercent - deudaPercent - ahorroPercent)
  return {
    percentages: { fijos: fijosPercent, deuda: deudaPercent, ahorro: ahorroPercent, libre: librePercent },
    pesos,
    reasons,
  }
}
