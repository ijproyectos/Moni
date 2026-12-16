import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAuth } from '@/features/auth/api/authContext'
import { argentinaTodayIso } from '@/shared/lib/month'
import {
  detectConfirmedIncreases,
  dueIncreaseReminders,
  openIncreases,
  reminderDayFor,
  type ConfirmedIncrease,
  type IncreaseNoticeRow,
} from '../domain/priceIncreaseNotice'
import { subscriptionKeys } from './queryKeys'
import { keepIncrease, listIncreaseNotices, remindIncrease } from './increaseNoticesRepository'
import { useSubscriptions } from './useSubscriptions'

/** What the person decided about each increase (null data = the server does not have the table yet). */
export function useIncreaseNoticeRows() {
  const { user } = useAuth()
  return useQuery({
    queryKey: subscriptionKeys.increaseNotices(user?.id),
    enabled: Boolean(user),
    queryFn: listIncreaseNotices,
    retry: false,
  })
}

export interface IncreaseNotices {
  /** False while loading, on error or when the table is not deployed: nothing is claimed and the old behavior stays. */
  available: boolean
  all: ConfirmedIncrease[]
  rows: IncreaseNoticeRow[]
  /** Suggestions to show (nobody decided yet). */
  open: ConfirmedIncrease[]
  /** Requested reminders whose day arrived. */
  reminders: ConfirmedIncrease[]
}

const EMPTY: IncreaseNotices = { available: false, all: [], rows: [], open: [], reminders: [] }

/** Thin glue: the subscriptions overview + the saved decisions, handed to the pure domain. */
export function useIncreaseNotices(): IncreaseNotices {
  const overview = useSubscriptions()
  const rowsQuery = useIncreaseNoticeRows()
  const today = argentinaTodayIso()
  return useMemo(() => {
    if (!overview.data || !rowsQuery.data) return EMPTY
    const all = detectConfirmedIncreases(overview.data.subscriptions, overview.data.charges, today)
    const rows = rowsQuery.data
    return {
      available: true,
      all,
      rows,
      open: openIncreases(all, rows, today),
      reminders: dueIncreaseReminders(all, rows, today),
    }
  }, [overview.data, rowsQuery.data, today])
}

export function useKeepIncrease() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (increase: ConfirmedIncrease) => keepIncrease(increase),
    onSettled: () => queryClient.invalidateQueries({ queryKey: subscriptionKeys.increaseNotices(user?.id) }),
  })
}

export function useRemindIncrease() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (increase: ConfirmedIncrease) => {
      const day = reminderDayFor(increase, argentinaTodayIso())
      // Only with a verified renewal date; the server checks it again.
      if (!day) return Promise.reject(new Error('no_verified_renewal'))
      return remindIncrease(increase, day)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: subscriptionKeys.increaseNotices(user?.id) }),
  })
}
