import { useMemo } from 'react'
import { useCardCommitments } from '@/features/accounts/api/useCardCommitments'
import { useBudgetStatus } from '@/features/budgets/api/useBudgets'
import { useSavings } from '@/features/goals/api/useSavings'
import { useSubscriptions } from '@/features/subscriptions/api/useSubscriptions'
import { todayIso } from '@/shared/lib/month'
import type { ChatMessage } from '../domain/chat'
import { buildSuggestions } from '../domain/suggestions'

/**
 * The chips of the chat: contextual to the person's data and the topic of the conversation (see `buildSuggestions`).
 * Reuses queries other screens already cache; while they load, or if one fails, the fixed `fallback` list shows.
 */
export function useAssistantSuggestions(messages: readonly ChatMessage[], fallback: readonly string[]): string[] {
  const today = todayIso()
  const budgets = useBudgetStatus(today)
  const commitments = useCardCommitments()
  const subscriptions = useSubscriptions()
  const savings = useSavings()
  const budgetData = budgets.data
  const commitmentMap = commitments.byAccount
  const subscriptionData = subscriptions.data
  const goals = savings.data?.goals
  return useMemo(() => {
    const cards = [...commitmentMap.values()]
    return buildSuggestions(
      {
        today,
        budgets: budgetData,
        installmentsToConfirm: commitments.isLoading ? undefined : cards.reduce((n, c) => n + c.dueCount, 0),
        installmentsScheduled: commitments.isLoading ? undefined : cards.reduce((n, c) => n + c.scheduledCount, 0),
        subscriptions: subscriptionData?.subscriptions,
        charges: subscriptionData?.charges,
        goals,
      },
      messages,
      fallback,
    )
  }, [today, budgetData, commitmentMap, commitments.isLoading, subscriptionData, goals, messages, fallback])
}
