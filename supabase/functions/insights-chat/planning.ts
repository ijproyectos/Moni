// Planning tools of insights-chat: pure glue between the model's tool inputs and the deterministic calculators in
// `_shared/` (finSnapshot, installmentsVsCash, debtPayoff, cardFinancing, salaryDistribution, payCycleContext).
// No Deno imports, no database: tools.ts gathers the data (with the caller's JWT) and hands plain rows to the
// functions below. Every number in a result comes from a calculator; this file only maps inputs, summarizes
// outputs, and records which figures were ASSUMED (taken from `finConfig` instead of the person) in an
// `assumptions` array so the model can tell the person.

import { compareInstallmentsToCash } from '../_shared/installmentsVsCash.ts'
import { minimumPaymentFinancingCost } from '../_shared/cardFinancing.ts'
import {
  creditCardToAmortizableDebt,
  installmentPlanToAmortizableDebt,
  simulateDebtPayoff,
  type AmortizableDebt,
  type DebtStrategy,
} from '../_shared/debtPayoff.ts'
import { finConfig, finValidationBounds } from '../_shared/finConfig.ts'
import {
  assessPaydayRisk,
  buildDebtSnapshot,
  buildSuggestedActions,
  computeSpendingPace,
  detectSubscriptionIncreases,
  detectUnusualCategorySpending,
  estimatePayday,
  projectEndOfMonth,
  summarizeAntExpenses,
  type AntExpensesPayload,
  type CategoryAmount,
  type CreditCardOverviewRow,
  type DebtSnapshot,
  type IncomeTransactionRow,
  type InstallmentPlanRow,
  type InstallmentTransactionRow,
  type SubscriptionChargeRow,
  type SubscriptionRow,
} from '../_shared/finSnapshot.ts'
import { adjustPaydayRiskSensitivity, getPayCycleContext } from '../_shared/payCycleContext.ts'
import { suggestSalaryDistribution } from '../_shared/salaryDistribution.ts'
import { cleanText, daysBetween, money, monthStartOf, type ToolArgs } from './lib.ts'

type ArgsOf<N extends ToolArgs['name']> = Extract<ToolArgs, { name: N }>

/** A figure the tool used that is NOT the person's real data: a reference value or a heuristic. */
export interface Assumption {
  name: string
  value: number | string
  source: string
}

const CARD_RATE_SOURCE =
  "finConfig.creditCardReferenceTnaPct: a reference annual rate, not the real rate of the person's card (Moni does not store it)"
const CARD_MIN_SOURCE =
  "finConfig.creditCardAssumedMinimumPaymentPercent: an assumed minimum payment, not the issuer's real rule (Moni does not store it)"

const withAssumptions = <T extends object>(result: T, assumptions: Assumption[]) =>
  assumptions.length > 0 ? { ...result, assumptions } : result

// ---------------------------------------------------------------------------------------------------------
// compare_installments_vs_cash

export function runInstallmentsVsCash(args: ArgsOf<'compare_installments_vs_cash'>) {
  const count = args.installmentsCount
  const total = args.installmentTotalPrice ?? money((args.installmentAmount ?? 0) * count)
  const cash = args.cashPrice ?? money(total * (1 - (args.cashDiscountPercent ?? 0) / 100))
  const comparison = compareInstallmentsToCash({
    cashPricePesos: cash,
    installmentTotalPricePesos: total,
    installmentsCount: count,
  })
  const inflation = args.monthlyInflationPct ?? finConfig.monthlyInflationPct
  const rate = comparison.impliedMonthlyRatePercent
  const assumptions: Assumption[] = []
  if (args.monthlyInflationPct === null) {
    assumptions.push({
      name: 'monthly_inflation_pct',
      value: finConfig.monthlyInflationPct,
      source: 'finConfig.monthlyInflationPct: a reference monthly inflation edited by hand, not a live index',
    })
  }
  return withAssumptions(
    {
      inputs: {
        installments_count: count,
        cash_price: cash,
        installments_total_price: total,
        cash_price_from: args.cashPrice !== null ? 'stated' : 'cash_discount_percent',
        installments_total_from: args.installmentTotalPrice !== null ? 'stated' : 'installment_amount_times_count',
      },
      result: {
        installment_amount: comparison.installmentAmountPesos,
        surcharge: comparison.surchargePesos,
        surcharge_percent: comparison.surchargePercent,
        implied_monthly_rate_percent: rate,
        cheaper_option: comparison.cheaperOption,
      },
      monthly_inflation_pct_used: inflation,
      implied_rate_vs_inflation: rate > inflation ? 'above' : rate < inflation ? 'below' : 'equal',
    },
    assumptions,
  )
}

// ---------------------------------------------------------------------------------------------------------
// estimate_card_minimum_payment_cost

export function runCardMinimumCost(args: ArgsOf<'estimate_card_minimum_payment_cost'>) {
  const overrides = {
    ...(args.tnaPercent !== null ? { referenceTnaPct: args.tnaPercent } : {}),
    ...(args.minimumPaymentPercent !== null ? { assumedMinimumPaymentPercent: args.minimumPaymentPercent / 100 } : {}),
  }
  const at = (months: number) => minimumPaymentFinancingCost({ balancePesos: args.balance, months, ...overrides })
  const tolerance = finValidationBounds.residualBalanceTolerancePesos
  const settledBy = (months: number): boolean => at(months).endingBalancePesos <= tolerance
  const longest = at(finValidationBounds.maxSimulationMonths)
  let monthsToPayoff: number | null = null
  if (settledBy(finValidationBounds.maxSimulationMonths)) {
    // The balance only decreases once paying, so the first month under the tolerance is found by bisection.
    let lo = 1
    let hi: number = finValidationBounds.maxSimulationMonths
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (settledBy(mid)) hi = mid
      else lo = mid + 1
    }
    monthsToPayoff = lo
  }
  const settled = monthsToPayoff === null ? null : at(monthsToPayoff)
  const horizon = args.months === null ? null : at(args.months)
  const assumptions: Assumption[] = []
  if (args.tnaPercent === null) {
    assumptions.push({ name: 'card_tna_percent', value: finConfig.creditCardReferenceTnaPct, source: CARD_RATE_SOURCE })
  }
  if (args.minimumPaymentPercent === null) {
    assumptions.push({
      name: 'card_minimum_payment_percent',
      value: money(finConfig.creditCardAssumedMinimumPaymentPercent * 100),
      source: CARD_MIN_SOURCE,
    })
  }
  return withAssumptions(
    {
      inputs: {
        balance: money(args.balance),
        card_tna_percent: args.tnaPercent ?? finConfig.creditCardReferenceTnaPct,
        minimum_payment_percent: args.minimumPaymentPercent ?? money(finConfig.creditCardAssumedMinimumPaymentPercent * 100),
      },
      pay_full_today_interest: 0,
      payoff: {
        months_to_payoff: monthsToPayoff,
        ...(settled !== null
          ? {
              total_interest: settled.totalInterestPesos,
              total_paid: money(args.balance + settled.totalInterestPesos - settled.endingBalancePesos),
            }
          : { interest_over_max_horizon: longest.totalInterestPesos, balance_after_max_horizon: longest.endingBalancePesos }),
        residual_tolerance_pesos: tolerance,
        max_horizon_months: finValidationBounds.maxSimulationMonths,
      },
      ...(horizon !== null
        ? {
            within_horizon: {
              months: horizon.months,
              total_interest: horizon.totalInterestPesos,
              ending_balance: horizon.endingBalancePesos,
              paid_off: horizon.paidOffWithinMonths,
            },
          }
        : {}),
    },
    assumptions,
  )
}

// ---------------------------------------------------------------------------------------------------------
// suggest_salary_distribution

export function runSalaryDistribution(args: ArgsOf<'suggest_salary_distribution'>) {
  const suggestion = suggestSalaryDistribution({
    incomePesos: args.income,
    fixedExpensesPesos: args.fixedExpenses,
    revolvingCardBalancePesos: args.revolvingCardBalance,
    minimumDebtPaymentsPesos: args.minimumDebtPayments,
    goalContributionsPesos: args.goalContributions,
  })
  const assumptions: Assumption[] = [
    {
      name: 'split_heuristic',
      value: 'judgment-call weights',
      source:
        'salaryDistribution.ts: how extra income is divided between debt, savings and free spending is a judgment-call heuristic, not calibrated against data or a cited formula',
    },
  ]
  if (args.revolvingCardBalance > 0) {
    assumptions.push({ name: 'card_tna_percent', value: finConfig.creditCardReferenceTnaPct, source: CARD_RATE_SOURCE })
  }
  return withAssumptions(
    {
      percentages: suggestion.percentages,
      pesos: {
        fijos: money(suggestion.pesos.fijos),
        deuda: money(suggestion.pesos.deuda),
        ahorro: money(suggestion.pesos.ahorro),
        libre: money(suggestion.pesos.libre),
      },
      reasons: suggestion.reasons,
    },
    assumptions,
  )
}

// ---------------------------------------------------------------------------------------------------------
// Debt data shared by the snapshot and the payoff simulation

export interface DebtInputs {
  cards: CreditCardOverviewRow[]
  plans: (InstallmentPlanRow & { account_id?: string | null })[]
  installmentRows: InstallmentTransactionRow[]
  /** The installment read hit its hard ceiling: totals are a lower bound. */
  truncated: boolean
}

interface CardWithRevolving {
  accountId: string
  name: string
  balance: number
  /** `balance` minus the remaining CONFIRMED installments charged to that card (only those are inside the card balance;
   *  scheduled ones are not posted yet, so they are not in it). */
  revolving: number
}

function cardsWithRevolving(debt: DebtInputs, snapshot: DebtSnapshot): CardWithRevolving[] {
  const accountOfPlan = new Map(debt.plans.map((p) => [p.id, p.account_id ?? null]))
  const installmentsByCard = new Map<string, number>()
  for (const plan of snapshot.installmentPlans) {
    const account = accountOfPlan.get(plan.planId)
    if (account) installmentsByCard.set(account, (installmentsByCard.get(account) ?? 0) + plan.confirmedRemainingPesos)
  }
  return snapshot.creditCards.map((c) => ({
    accountId: c.accountId,
    name: c.accountName,
    balance: c.balancePesos,
    revolving: Math.max(0, money(c.balancePesos - (installmentsByCard.get(c.accountId) ?? 0))),
  }))
}

// ---------------------------------------------------------------------------------------------------------
// simulate_debt_payoff

interface LabeledDebt extends AmortizableDebt {
  kind: 'card' | 'installment_plan'
}

export function runDebtPayoff(args: ArgsOf<'simulate_debt_payoff'>, debt: DebtInputs) {
  const snapshot = buildDebtSnapshot(debt.cards, debt.plans, debt.installmentRows)
  const cards = cardsWithRevolving(debt, snapshot)
  const debts: LabeledDebt[] = []
  let installmentsSubtracted = false
  for (const card of snapshot.creditCards) {
    const row = cards.find((c) => c.accountId === card.accountId)
    const revolving = row?.revolving ?? card.balancePesos
    if (row && revolving < row.balance) installmentsSubtracted = true
    const base = creditCardToAmortizableDebt({ ...card, balancePesos: revolving })
    if (base === null) continue
    // Overrides only replace what the person stated; same formulas as the converter.
    const monthlyRatePercent = args.cardTnaPercent !== null ? money(args.cardTnaPercent / 12) : base.monthlyRatePercent
    const minimumPaymentPesos =
      args.cardMinimumPaymentPercent !== null
        ? Math.min(base.balancePesos, money(base.balancePesos * (args.cardMinimumPaymentPercent / 100)))
        : base.minimumPaymentPesos
    debts.push({ ...base, monthlyRatePercent, minimumPaymentPesos, kind: 'card' })
  }
  for (const plan of snapshot.installmentPlans) {
    const converted = installmentPlanToAmortizableDebt(plan)
    if (converted !== null) debts.push({ ...converted, kind: 'installment_plan' })
  }
  if (debts.length === 0) {
    return { no_debts_found: true, note: 'There are no card balances or pending installments in the data to simulate.' }
  }

  const strategies: DebtStrategy[] = args.strategy === 'both' ? ['avalanche', 'snowball'] : [args.strategy]
  const assumptions: Assumption[] = []
  const hasCard = debts.some((d) => d.kind === 'card')
  if (hasCard && args.cardTnaPercent === null) {
    assumptions.push({ name: 'card_tna_percent', value: finConfig.creditCardReferenceTnaPct, source: CARD_RATE_SOURCE })
  }
  if (hasCard && args.cardMinimumPaymentPercent === null) {
    assumptions.push({
      name: 'card_minimum_payment_percent',
      value: money(finConfig.creditCardAssumedMinimumPaymentPercent * 100),
      source: CARD_MIN_SOURCE,
    })
  }
  if (debts.some((d) => d.kind === 'installment_plan')) {
    assumptions.push({
      name: 'installment_plan_interest_percent',
      value: 0,
      source: 'debtPayoff.ts: installment plans are simulated with no interest; any financing cost is assumed to be inside the plan total',
    })
  }
  if (installmentsSubtracted) {
    assumptions.push({
      name: 'card_balance_excludes_installments',
      value: 'approximate',
      source:
        'confirmed card installments are already inside the card balance, so each card is simulated with its balance minus its confirmed pending installments (listed separately as installment plans, together with the ones not confirmed yet, which are not in the balance); the split is approximate',
    })
  }

  const shown = [...debts].sort((a, b) => b.balancePesos - a.balancePesos).slice(0, 10)
  return withAssumptions(
    {
      extra_per_month: money(args.extraPerMonth),
      total_balance: money(debts.reduce((s, d) => s + d.balancePesos, 0)),
      debts: shown.map((d) => ({
        name: cleanText(d.name),
        kind: d.kind,
        balance: d.balancePesos,
        monthly_rate_percent: d.monthlyRatePercent,
        minimum_payment: d.minimumPaymentPesos,
      })),
      ...(debts.length > shown.length ? { debts_omitted: debts.length - shown.length } : {}),
      strategies: strategies.map((strategy) => {
        const sim = simulateDebtPayoff(debts, strategy, args.extraPerMonth)
        return {
          strategy: sim.strategy,
          months_to_payoff: sim.monthsToPayoff,
          total_interest: sim.totalInterestPesos,
          baseline_months_to_payoff: sim.baselineMonthsToPayoff,
          baseline_total_interest: sim.baselineTotalInterestPesos,
          months_saved: sim.monthsSaved,
          interest_saved: sim.interestSavedPesos,
        }
      }),
      max_horizon_months: finValidationBounds.maxSimulationMonths,
      ...(debt.truncated ? { truncated: true, note: 'installment data was cut at its ceiling: totals are a lower bound' } : {}),
    },
    assumptions,
  )
}

// ---------------------------------------------------------------------------------------------------------
// get_financial_snapshot

export interface SnapshotInput {
  today: string
  /** Posted income rows of roughly the last 3 months; null when they could not be read. */
  incomeRows: IncomeTransactionRow[] | null
  /** This month to date (`get_period_summary`); null when unreadable. */
  monthToDate: { income: number; expense: number } | null
  /** By-category expense of the 3 previous months (oldest first) plus the current month last; null when unreadable. */
  categoryMonths: CategoryAmount[][] | null
  /** Sum of non-card, non-archived ARS accounts; null when unreadable. */
  liquidBalance: number | null
  debt: DebtInputs | null
  ants: AntExpensesPayload | null
  subscriptions: SubscriptionRow[] | null
  subscriptionCharges: SubscriptionChargeRow[]
}

function paydayConfidence(monthsObserved: number): 'none' | 'low' | 'medium' | 'high' {
  return monthsObserved >= 3 ? 'high' : monthsObserved === 2 ? 'medium' : monthsObserved === 1 ? 'low' : 'none'
}

export function buildSnapshotResult(input: SnapshotInput) {
  const { today } = input
  const monthStart = monthStartOf(today)
  const unavailable: string[] = []

  const payday = input.incomeRows === null ? null : estimatePayday(input.incomeRows, today)
  if (payday === null) unavailable.push('payday')

  const projection =
    input.monthToDate === null
      ? null
      : projectEndOfMonth({
          monthStart,
          today,
          spentSoFarPesos: input.monthToDate.expense,
          incomeThisMonthPesos: input.monthToDate.income > 0 ? input.monthToDate.income : null,
        })
  if (input.monthToDate === null) unavailable.push('month_to_date')

  if (input.liquidBalance === null) unavailable.push('balance')

  let paydayRisk: ReturnType<typeof assessPaydayRisk> | null = null
  let daysUntilPayday: number | null = null
  let payCycle: ReturnType<typeof getPayCycleContext> | null = null
  if (payday !== null && payday.nextPaydayOn !== null && input.monthToDate !== null && input.liquidBalance !== null) {
    daysUntilPayday = Math.max(1, daysBetween(today, payday.nextPaydayOn))
    payCycle = getPayCycleContext({ today, lastPaydayOn: payday.lastPaydayOn })
    paydayRisk = adjustPaydayRiskSensitivity(
      assessPaydayRisk({
        balancePesos: input.liquidBalance,
        spentPesos: input.monthToDate.expense,
        daysElapsedInWindow: projection?.daysElapsed ?? 1,
        daysUntilPayday,
      }),
      payCycle,
    )
  }

  const previous = input.categoryMonths?.slice(0, -1) ?? []
  const current = input.categoryMonths?.[input.categoryMonths.length - 1] ?? []
  const pace = input.categoryMonths === null ? null : computeSpendingPace(monthStart.slice(0, 7), current, previous)
  if (pace === null) unavailable.push('spending_pace')
  const unusual = input.categoryMonths === null ? [] : detectUnusualCategorySpending(current, previous)
  const increases = input.subscriptions === null ? [] : detectSubscriptionIncreases(input.subscriptions, input.subscriptionCharges)
  if (input.subscriptions === null) unavailable.push('subscriptions')
  const ants = summarizeAntExpenses(input.ants)
  const actions = buildSuggestedActions({ unusual, ants, subscriptionIncreases: increases })
  const labelOf = (kind: string, targetId: string): string =>
    kind === 'cut_unusual_category'
      ? cleanText(unusual.find((u) => u.categoryId === targetId)?.categoryName)
      : kind === 'review_subscription_increase'
        ? cleanText(increases.find((s) => s.subscriptionId === targetId)?.name)
        : 'gastos hormiga'

  let debtSection: object | null = null
  if (input.debt === null) {
    unavailable.push('debt')
  } else {
    const snapshot = buildDebtSnapshot(input.debt.cards, input.debt.plans, input.debt.installmentRows)
    const cards = cardsWithRevolving(input.debt, snapshot)
    debtSection = {
      cards: snapshot.creditCards.slice(0, 8).map((c) => ({
        name: cleanText(c.accountName),
        balance: c.balancePesos,
        credit_limit: c.creditLimitPesos,
        utilization_percent: c.utilizationPercent,
        due_on: c.dueOn,
      })),
      installment_plans: snapshot.installmentPlans.slice(0, 10).map((p) => ({
        description: cleanText(p.description),
        installments_remaining: p.installmentsRemaining,
        remaining_balance: p.remainingBalancePesos,
        next_due_on: p.nextDueOn,
        next_installment_amount: p.nextInstallmentAmountPesos,
        next_installment_confirmed: p.nextInstallmentConfirmed,
        installments_to_confirm: p.unconfirmedInstallments,
        unconfirmed_remaining: p.unconfirmedRemainingPesos,
      })),
      total_card_balance: snapshot.totalCardBalancePesos,
      total_installment_balance: snapshot.totalInstallmentBalancePesos,
      total_unconfirmed_installments: snapshot.totalUnconfirmedInstallmentPesos,
      // The one figure to quote as "everything owed or committed on cards": balances + unconfirmed, each peso once.
      total_card_commitment: snapshot.totalDebtPesos,
      monthly_installments_total: money(snapshot.installmentPlans.reduce((s, p) => s + (p.nextInstallmentAmountPesos ?? 0), 0)),
      revolving_card_balance_estimate: money(cards.reduce((s, c) => s + c.revolving, 0)),
      note: 'Card balances already include the CONFIRMED pending installments: never add total_installment_balance to them (that would count the confirmed ones twice). Installments "por confirmar" (total_unconfirmed_installments) are committed but not in any card balance and not spent yet; they reduce the credit still available. total_card_commitment = total_card_balance + total_unconfirmed_installments is the figure to quote for everything owed or committed on cards. revolving_card_balance_estimate is the card balance minus its confirmed pending installments (approximate). The interest cost is unknown: no rate is stored.',
      ...(input.debt.truncated ? { truncated: true } : {}),
    }
  }

  return {
    as_of: today,
    payday:
      payday === null
        ? null
        : {
            last_payday_on: payday.lastPaydayOn,
            next_payday_on: payday.nextPaydayOn,
            estimated_day_of_month: payday.estimatedDayOfMonth,
            months_observed: payday.monthsObserved,
            confidence: paydayConfidence(payday.monthsObserved),
          },
    month_to_date:
      input.monthToDate === null || projection === null
        ? null
        : {
            income: money(input.monthToDate.income),
            expense: money(input.monthToDate.expense),
            days_elapsed: projection.daysElapsed,
            days_left: projection.daysLeft,
            projected_expense_total: projection.projectedExpenseTotalPesos,
            projected_savings: projection.projectedSavingsPesos,
          },
    liquid_balance: input.liquidBalance === null ? null : money(input.liquidBalance),
    payday_risk:
      paydayRisk === null || daysUntilPayday === null
        ? null
        : {
            severity: paydayRisk.severity,
            days_until_payday: daysUntilPayday,
            daily_pace_so_far: paydayRisk.dailyPaceSoFarPesos,
            daily_budget: paydayRisk.dailyBudgetPesos,
            projected_shortfall: paydayRisk.projectedShortfallPesos,
            aguinaldo_window_near: payCycle?.aguinaldoWindowNear ?? false,
          },
    spending_pace:
      pace === null
        ? null
        : {
            current_total: pace.currentTotalPesos,
            last_month_total: pace.lastMonthTotalPesos,
            three_month_average_total: pace.threeMonthAverageTotalPesos,
            change_vs_last_month_percent: pace.changeVsLastMonthPercent,
            change_vs_average_percent: pace.changeVsAveragePercent,
            top_categories: pace.categories.slice(0, 5).map((c) => ({
              category: cleanText(c.categoryName),
              current: c.currentPesos,
              last_month: c.lastMonthPesos,
              three_month_average: c.threeMonthAveragePesos,
            })),
          },
    debt: debtSection,
    small_expenses:
      ants === null
        ? null
        : {
            total: ants.monthTotalPesos,
            share_of_month_expenses_percent: ants.shareOfExpensesPercent,
            top_label: ants.topLabel === null ? null : cleanText(ants.topLabel),
          },
    suggested_actions: actions.slice(0, 5).map((a) => ({
      kind: a.kind,
      target: labelOf(a.kind, a.targetId),
      potential_monthly_savings: a.potentialMonthlySavingsPesos,
    })),
    ...(unavailable.length > 0 ? { unavailable } : {}),
    notes: [
      'payday_risk compares the liquid balance (non-card ARS accounts) with this month\'s spending pace until the estimated next payday.',
      'Estimates built from recorded movements; the debt interest cost is unknown.',
    ],
  }
}
