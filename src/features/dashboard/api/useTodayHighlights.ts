import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { useAuth } from '@/features/auth/api/authContext'
import { getCardOverview } from '@/features/cards/api/cardsRepository'
import { cardKeys } from '@/features/cards/api/queryKeys'
import { usePendingDebts } from '@/features/debts/api/useDebts'
import { useInsights } from '@/features/insights/api/useInsights'
import { loadDismissed } from '@/features/insights/domain/insights'
import { useIncreaseNotices } from '@/features/subscriptions/api/useIncreaseNotices'
import { useNotificationCenter } from '@/features/notifications/ui/useNotificationCenter'
import { argentinaTodayIso } from '@/shared/lib/month'
import { buildTodayHighlights, type CardDue, type Highlight } from '../domain/todayHighlights'
import { useDailyAllowance } from './useDailyAllowance'

/**
 * Thin glue: gathers the notice center, the insights, the daily allowance, the pending group debts and the card statements,
 * and hands them to the pure domain. A source that failed or is still loading contributes nothing (never a claim).
 */
export function useTodayHighlights(): Highlight[] {
  const center = useNotificationCenter()
  const { insights } = useInsights()
  const { allowance, status } = useDailyAllowance()
  const today = argentinaTodayIso()
  const { user } = useAuth()
  const increaseNotices = useIncreaseNotices()
  const pending = usePendingDebts()
  const accounts = useAccounts()
  const cards = (accounts.data ?? []).filter((a) => a.kind === 'credit_card' && a.archivedAt === null)
  // Same keys as the health screen and the cards panel, so the overviews are shared from the cache.
  const overviews = useQueries({
    queries: cards.map((c) => ({
      queryKey: cardKeys.overview(user?.id, c.id),
      enabled: Boolean(user),
      queryFn: () => getCardOverview(c.id),
    })),
  })
  const { items, isUnread } = center

  const debts = pending.isError || pending.isLoading ? undefined : pending.debts
  const cardDues: CardDue[] = []
  cards.forEach((card, i) => {
    for (const st of overviews[i]?.data?.statements ?? []) {
      if (st.status === 'billed' && st.dueOn && st.remainingCents > 0) {
        cardDues.push({ accountId: card.id, name: card.name, dueOn: st.dueOn })
      }
    }
  })
  // These are rebuilt on every render: the memo below follows their content, not their identity.
  const increases = increaseNotices.available
    ? { open: increaseNotices.open, reminders: increaseNotices.reminders }
    : undefined
  const sourcesKey = JSON.stringify([debts, cardDues])

  return useMemo(
    () =>
      buildTodayHighlights({
        today,
        centerItems: items.filter(isUnread),
        insights,
        dismissed: loadDismissed(),
        allowance,
        status,
        debts,
        cardDues,
        ...(increases ? { increases } : {}),
      }),
    // `isUnread` is recreated on every render; `items` already changes when the read state does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [today, items, insights, allowance, status, center.unread, sourcesKey, increaseNotices],
  )
}
