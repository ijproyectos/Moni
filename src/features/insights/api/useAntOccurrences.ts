import { useMemo } from 'react'
import { useCategories } from '@/features/categories/api/useCategories'
import { useTransactions } from '@/features/transactions/api/useTransactions'
import { monthRange, monthStart, type IsoDate } from '@/shared/lib/month'
import type { AntExpenses, AntGroup } from '../domain/ants'
import { antOccurrences, type AntOccurrence } from '../domain/antDetail'

/** Purchases of one ant group in the month, newest first, from the month's own movements. Null until they load. */
export function useAntOccurrences(group: AntGroup, ants: AntExpenses, month: IsoDate): AntOccurrence[] | null {
  const transactions = useTransactions({ kind: 'expense', ...monthRange(monthStart(month)) })
  const categories = useCategories('expense')
  return useMemo(() => {
    if (!transactions.data) return null
    const names = new Map((categories.data ?? []).map((c) => [c.id, c.name]))
    return antOccurrences(group, ants.month, ants.thresholdCents, transactions.data, names)
  }, [group, ants.month, ants.thresholdCents, transactions.data, categories.data])
}
