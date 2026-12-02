import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAhorros } from '@/features/ahorros/api/useAhorros'
import { useAuth } from '@/features/auth/api/authContext'
import { fetchBudgetStatus } from '@/features/budgets/api/budgetsRepository'
import { budgetKeys } from '@/features/budgets/api/queryKeys'
import { useMonthSummaries } from '@/features/dashboard/api/useMonthSummary'
import { lastMonths } from '@/features/dashboard/domain/stats'
import { useTransactions } from '@/features/transactions/api/useTransactions'
import { addDays, argentinaTodayIso, monthStart } from '@/shared/lib/month'
import { computeAchievements, type Achievement } from '../domain/achievements'
import { useRewards, useSavings } from './useSavings'

/** Months looked back for the closed-month achievements (the current month is not closed yet). */
export const ACHIEVEMENT_MONTHS = 6
/** Days of movements read for the recording streak and the first expense. */
export const ACHIEVEMENT_TX_DAYS = 365

export interface AchievementsState {
  isLoading: boolean
  isError: boolean
  achievements: Achievement[]
  refetch: () => void
}

/** Thin glue: gathers what the app already has (shared cache) and hands it to the pure achievements domain. */
export function useAchievements(): AchievementsState {
  const { user } = useAuth()
  const today = argentinaTodayIso()
  const current = monthStart(today)
  const months = useMemo(() => lastMonths(current, ACHIEVEMENT_MONTHS + 1).slice(0, ACHIEVEMENT_MONTHS), [current])
  const tx = useTransactions({ from: addDays(today, -ACHIEVEMENT_TX_DAYS), to: today })
  const summaries = useMonthSummaries(months)
  const budgets = useQueries({
    queries: months.map((m) => ({
      queryKey: budgetKeys.status(user?.id, m),
      enabled: Boolean(user),
      queryFn: () => fetchBudgetStatus(m),
    })),
  })
  const ahorros = useAhorros()
  const savings = useSavings()
  const rewards = useRewards()

  const isLoading =
    tx.isLoading || ahorros.isLoading || savings.isLoading || rewards.isLoading || summaries.some((q) => q.isLoading)
  const isError = tx.isError || savings.isError || ahorros.isError || summaries.some((q) => q.isError)

  const achievements = useMemo(
    () =>
      computeAchievements({
        today,
        transactions: tx.data ?? [],
        closedMonths: months.flatMap((month, i) => {
          const s = summaries[i]?.data
          return s ? [{ month, incomeCents: s.incomeCents, expenseCents: s.expenseCents }] : []
        }),
        closedBudgets: months.flatMap((month, i) => {
          const b = budgets[i]?.data
          return b ? [{ month, budgets: b }] : []
        }),
        ahorroEntries: ahorros.data ?? [],
        goalMovements: savings.data?.movements ?? [],
        goals: savings.data?.goals ?? [],
        goalAchievements: rewards.data?.achievements ?? [],
      }),
    [today, tx.data, months, summaries, budgets, ahorros.data, savings.data, rewards.data],
  )

  return {
    isLoading,
    isError,
    achievements,
    refetch: () => {
      void tx.refetch()
      void ahorros.refetch()
      void savings.refetch()
      summaries.forEach((q) => void q.refetch())
    },
  }
}
