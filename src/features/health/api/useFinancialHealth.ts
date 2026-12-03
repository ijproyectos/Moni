import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAhorros } from '@/features/ahorros/api/useAhorros'
import { useAuth } from '@/features/auth/api/authContext'
import { fetchBudgetStatus } from '@/features/budgets/api/budgetsRepository'
import { budgetKeys } from '@/features/budgets/api/queryKeys'
import { useInstallmentViews } from '@/features/cards/api/useInstallmentViews'
import { useMonthSummaries } from '@/features/dashboard/api/useMonthSummary'
import { lastMonths } from '@/features/dashboard/domain/stats'
import { useSavings } from '@/features/goals/api/useSavings'
import { useFixedExpenses } from '@/features/fixedExpenses/api/useFixedExpenses'
import { useSubscriptions } from '@/features/subscriptions/api/useSubscriptions'
import { monthStart, todayIso } from '@/shared/lib/month'
import { buildHealthInputs } from '../domain/healthInputs'
import { registeredSavingsBalanceArs } from '../domain/recordedSavings'
import {
  computeHealthScore,
  healthSeries,
  scoreDelta,
  suggestImprovement,
  type HealthMonthInput,
  type HealthScore,
  type HealthSeriesPoint,
  type HealthSuggestion,
} from '../domain/healthScore'

export const HEALTH_MONTHS = 6

export interface FinancialHealth {
  isLoading: boolean
  /** Inputs of the current month (null while loading). */
  current: HealthMonthInput | null
  score: HealthScore
  /** Last six months, oldest first; months that cannot be scored have a null score. */
  series: HealthSeriesPoint[]
  /** Points against the previous month; null when it cannot be computed. */
  delta: number | null
  suggestion: HealthSuggestion | null
}

/** Thin glue: gathers the data the app already has and hands it to the pure score domain. */
export function useFinancialHealth(): FinancialHealth {
  const { user } = useAuth()
  const latest = monthStart(todayIso())
  const months = useMemo(() => lastMonths(latest, HEALTH_MONTHS), [latest])
  const summaries = useMonthSummaries(months)
  // Plan rows, confirmed and scheduled, whatever their date: the installments factor is a commitment, not a spend.
  const installments = useInstallmentViews()
  const fixed = useFixedExpenses()
  const subscriptions = useSubscriptions()
  // Same cached queries the recorded-savings section uses: the cushion factor adds no network calls.
  const ahorros = useAhorros()
  const goals = useSavings()
  const budgets = useQueries({
    queries: months.map((m) => ({
      queryKey: budgetKeys.status(user?.id, m),
      enabled: Boolean(user),
      queryFn: () => fetchBudgetStatus(m),
    })),
  })

  const currentSummary = summaries[HEALTH_MONTHS - 1]
  const isLoading =
    summaries.some((q) => q.isLoading) || installments.isLoading || fixed.isLoading || subscriptions.isLoading ||
    ahorros.isLoading ||
    goals.isLoading

  return useMemo(() => {
    const inputs = buildHealthInputs({
      months,
      summaries: summaries.map((q) =>
        q.data
          ? {
              incomeCents: q.data.incomeCents,
              expenseCents: q.data.expenseCents,
              savingsOutCents: q.data.savingsOutCents ?? 0,
            }
          : undefined,
      ),
      installments: installments.installments,
      fixedPayments: fixed.data?.payments ?? [],
      subscriptionCharges: subscriptions.data?.charges ?? [],
      hasFixedOrSubscriptions:
        (fixed.data?.expenses.some((e) => e.status !== 'removed') ?? false) ||
        (subscriptions.data?.subscriptions.some((s) => s.status !== 'cancelled') ?? false),
      budgets: budgets.map((q) => q.data),
      savingsBalanceCents:
        ahorros.data && goals.data ? registeredSavingsBalanceArs(ahorros.data, goals.data.movements) : null,
    })
    const current = currentSummary?.data ? (inputs[inputs.length - 1] ?? null) : null
    // The series needs a slot per month so the bars keep their place even when a month has no score.
    const slots = (list: readonly HealthMonthInput[]) => {
      const byMonth = new Map(healthSeries(list).map((p) => [p.month, p]))
      return months.map((m) => byMonth.get(m) ?? { month: m, score: null })
    }
    const series = slots(inputs)
    return {
      isLoading,
      current,
      score: current ? computeHealthScore(current) : ({ kind: 'sin-datos' } as HealthScore),
      series,
      // The cushion is a point-in-time factor only the current month has; comparing it with a month that lacks it would
      // read as a jump. The delta compares both months over the same factors (cushion left out of both).
      delta: scoreDelta(slots(inputs.map((i) => ({ ...i, cushionMonths: null })))),
      suggestion: current ? suggestImprovement(current) : null,
    }
  }, [months, summaries, installments.installments, fixed.data, subscriptions.data, ahorros.data, goals.data, budgets, currentSummary?.data, isLoading])
}
