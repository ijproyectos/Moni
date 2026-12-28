import { useQueries, useQuery } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/api/authContext'
import { monthStart, shiftMonth, type IsoDate } from '@/shared/lib/month'
import { getSupabase } from '@/shared/lib/supabase'
import { dailyWithoutSavings, parseMonthSummary } from '../domain/monthSummary'
import { parsePeriodSummary } from '../domain/periodSummary'
import { fetchSavingsByDay } from './savingsByDay'
import { dashboardKeys, periodKey } from './queryKeys'

/** One month summary with the savings taken out of the daily totals too (headline figures are handled by the parser). */
async function fetchMonthSummary(first: IsoDate) {
  const { data, error } = await getSupabase().rpc('get_month_summary', { p_month: first })
  if (error) throw error
  const summary = parseMonthSummary(data)
  if (!summary.savingsOutCents) return summary
  const savings = await fetchSavingsByDay(first, shiftMonth(first, 1))
  return { ...summary, daily: dailyWithoutSavings(summary.daily, savings) }
}

/** Dashboard data for the month containing `month` (any ISO date inside it). */
export function useMonthSummary(month: IsoDate) {
  const { user } = useAuth()
  const first = monthStart(month)

  return useQuery({
    queryKey: dashboardKeys.monthSummary(user?.id, first),
    enabled: Boolean(user),
    queryFn: async () => {
      return fetchMonthSummary(first)
    },
  })
}

/** Month summaries for several months at once (Tu año). Shares the cache with `useMonthSummary`. */
export function useMonthSummaries(months: readonly IsoDate[]) {
  const { user } = useAuth()
  return useQueries({
    queries: months.map((month) => {
      const first = monthStart(month)
      return {
        queryKey: dashboardKeys.monthSummary(user?.id, first),
        enabled: Boolean(user),
        queryFn: () => fetchMonthSummary(first),
      }
    }),
  })
}

/** Totals, categories and daily activity for [from, to). The database accepts at most 400 days. */
export function usePeriodSummary(from: IsoDate, to: IsoDate) {
  const { user } = useAuth()
  return useQuery({
    queryKey: periodKey(user?.id, from, to),
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc('get_period_summary', {
        p_from: from,
        p_to: to,
      })
      if (error) throw error
      const summary = parsePeriodSummary(data)
      if (!summary.savingsOutCents) return summary
      const savings = await fetchSavingsByDay(from, to)
      return { ...summary, daily: dailyWithoutSavings(summary.daily, savings) }
    },
  })
}
