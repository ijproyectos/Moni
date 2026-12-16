import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { usePlanAccess } from '@/features/plus/api/usePlanAccess'
import { useCardCommitments } from '@/features/accounts/api/useCardCommitments'
import { useAuth } from '@/features/auth/api/authContext'
import { useBudgetStatus } from '@/features/budgets/api/useBudgets'
import { debtKeys } from '@/features/debts/api/queryKeys'
import { useNotices } from '@/features/debts/api/useDebts'
import { useIncreaseNoticeRows } from '@/features/subscriptions/api/useIncreaseNotices'
import { useSubscriptions } from '@/features/subscriptions/api/useSubscriptions'
import { todayIso } from '@/shared/lib/month'
import {
  DEFAULT_CENTER_PREFS,
  getCenterPrefs,
  listCenterReads,
  markCenterRead,
  markNoticeRead,
  setCenterPrefs,
  type CenterPrefs,
} from '../api/centerRepository'
import { centerKeys } from './centerKeys'
import { useNoticeDeletion } from './useNoticeDeletion'
import { buildCenterItems, unreadCount, type CenterItem } from '../domain/centerItems'

export { centerKeys }

/** Used only while the database does not have the read table yet: the device remembers, nothing else. */
const localKey = (userId: string | undefined) => `moni-center-read-${userId ?? 'anon'}`
function loadLocal(userId: string | undefined): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(localKey(userId)) ?? '[]') as string[]
  } catch {
    return []
  }
}

/** The preferences of the notice center (saved in Supabase). */
export function useCenterPrefs() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: centerKeys.prefs(user?.id), enabled: Boolean(user), queryFn: getCenterPrefs, retry: false })
  const key = centerKeys.prefs(user?.id)
  // Optimistic: the switch moves at once; if the save fails the previous value comes back.
  const optimistic = {
    onMutate: async (prefs: CenterPrefs) => {
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<CenterPrefs>(key)
      queryClient.setQueryData(key, prefs)
      return { previous }
    },
    onError: (_e: unknown, _prefs: CenterPrefs, context?: { previous?: CenterPrefs }) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  }
  const save = useMutation({ mutationFn: (prefs: CenterPrefs) => setCenterPrefs(prefs), ...optimistic })
  /** Same as `save`, but also sends the Mercado Pago switch (only that switch does). */
  const saveMpImport = useMutation({ mutationFn: (prefs: CenterPrefs) => setCenterPrefs(prefs, { sendMpImportPush: true }), ...optimistic })
  return { prefs: query.data, isAvailable: query.isSuccess, save, saveMpImport }
}

/**
 * The general notice center of Moni Plus: real events only (see `buildCenterItems`). Read/unread is kept in Supabase for every
 * notice: the group notices in their own row, the events calculated from live data in `notice_reads`. What the person chose to
 * see comes from their saved preferences.
 */
export function useNotificationCenter() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const today = todayIso()
  const notices = useNotices()
  const subscriptions = useSubscriptions()
  const increaseRows = useIncreaseNoticeRows()
  const budgets = useBudgetStatus(today)
  const commitments = useCardCommitments()
  const { prefs } = useCenterPrefs()
  const reads = useQuery({ queryKey: centerKeys.reads(user?.id), enabled: Boolean(user), queryFn: listCenterReads, retry: false })
  const [local, setLocal] = useState(() => loadLocal(user?.id))

  const deletion = useNoticeDeletion()
  const readKeys = useMemo(() => new Set(reads.isError ? local : (reads.data?.read ?? [])), [reads.isError, reads.data, local])
  const hidden = useMemo(() => new Set([...(reads.data?.dismissed ?? []), ...deletion.removed]), [reads.data, deletion.removed])
  const effective = prefs ?? DEFAULT_CENTER_PREFS
  const smart = usePlanAccess().canUse('smart_notices')

  // Installments waiting for confirmation, over every card: not Plus-gated (it asks the person to act on their money).
  const installmentsToConfirm = useMemo(() => {
    const cards = [...commitments.byAccount.values()]
    return {
      count: cards.reduce((sum, c) => sum + c.dueCount, 0),
      totalCents: cards.reduce((sum, c) => sum + c.dueCents, 0),
    }
  }, [commitments.byAccount])

  const items = useMemo<CenterItem[]>(
    () =>
      buildCenterItems({
        today,
        notices: notices.data ?? [],
        subscriptions: subscriptions.data?.subscriptions ?? [],
        charges: subscriptions.data?.charges ?? [],
        budgets: budgets.data ?? [],
        ...(increaseRows.data ? { increaseNotices: increaseRows.data } : {}),
        installmentsToConfirm,
        show: {
          // Smart notices (upcoming payments, price rises, category limits) are Moni Plus; Free keeps the notices of groups.
          paymentsDue: smart && effective.paymentsDue,
          priceChanges: smart && effective.priceChanges,
          budgets: smart && effective.budgets,
          // Reuses the "próximos pagos" preference: a new key would need a migration.
          installmentsDue: effective.paymentsDue,
        },
      }).filter((i) => !hidden.has(i.key)),
    [today, notices.data, subscriptions.data, increaseRows.data, budgets.data, smart, effective.paymentsDue, effective.priceChanges, effective.budgets, installmentsToConfirm, hidden],
  )

  const refresh = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: centerKeys.reads(user?.id) }),
        queryClient.invalidateQueries({ queryKey: debtKeys.notices(user?.id) }),
      ]),
    [queryClient, user?.id],
  )

  const remember = useCallback(
    (keys: string[]) => {
      // Only when the database cannot store it (the migration is not there yet).
      const next = [...new Set([...local, ...keys])].slice(-200)
      setLocal(next)
      try {
        window.localStorage.setItem(localKey(user?.id), JSON.stringify(next))
      } catch {
        // Blocked storage: it lasts while the app stays open.
      }
    },
    [local, user?.id],
  )

  const markMutation = useMutation({
    mutationFn: async (list: CenterItem[]) => {
      const derived = list.filter((i) => i.source === 'derived').map((i) => i.key)
      const noticeIds = list.filter((i) => i.source === 'notice').map((i) => i.key.replace(/^notice:/, ''))
      await Promise.all([markCenterRead(derived), ...noticeIds.map((id) => markNoticeRead(id))])
    },
    onSuccess: () => refresh(),
    onError: (_e, list) => remember(list.filter((i) => i.source === 'derived').map((i) => i.key)),
  })

  const isUnread = (item: CenterItem) => (item.source === 'notice' ? !item.readInDb : !readKeys.has(item.key))
  const markRead = (item: CenterItem) => {
    if (isUnread(item)) markMutation.mutate([item])
  }
  const markAllRead = () => markMutation.mutate(items.filter(isUnread))

  const targetOf = (i: CenterItem) => ({ key: i.key, source: i.source, kind: i.noticeKind })
  /** Deletes one notice, or all of them; resolves with how many stayed because they still wait for an answer. */
  const remove = (list: CenterItem[]) => deletion.remove(list.map(targetOf))

  return {
    items,
    remove,
    isRemoving: deletion.isRemoving,
    unread: unreadCount(items, readKeys),
    isUnread,
    markRead,
    markAllRead,
    isLoading: notices.isLoading || subscriptions.isLoading,
  }
}
