import { useMemo } from 'react'
import { useAhorros } from '@/features/ahorros/api/useAhorros'
import { useSavings } from '@/features/goals/api/useSavings'
import type { IsoDate } from '@/shared/lib/month'
import { recordedSavingsOfMonth, type RecordedSavings } from '../domain/recordedSavings'

/** Savings recorded in the month (free savings + goal deposits). `savings` is null while loading or if a source failed. */
export function useRecordedSavings(month: IsoDate): { savings: RecordedSavings | null } {
  const ahorros = useAhorros()
  const goals = useSavings()
  const entries = ahorros.data
  const movements = goals.data?.movements
  const savings = useMemo(
    () => (entries && movements ? recordedSavingsOfMonth(month, entries, movements) : null),
    [month, entries, movements],
  )
  return { savings }
}
