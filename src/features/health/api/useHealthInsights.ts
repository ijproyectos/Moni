import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { useAuth } from '@/features/auth/api/authContext'
import { getCardOverview } from '@/features/cards/api/cardsRepository'
import { cardKeys } from '@/features/cards/api/queryKeys'
import { useInstallmentViews } from '@/features/cards/api/useInstallmentViews'
import { useFixedExpenses } from '@/features/fixedExpenses/api/useFixedExpenses'
import { isEffectivePayment } from '@/features/fixedExpenses/domain/fixedExpense'
import { useAnts } from '@/features/insights/api/useAnts'
import { useSubscriptions } from '@/features/subscriptions/api/useSubscriptions'
import { isEffectiveCharge } from '@/features/subscriptions/domain/subscription'
import { useTransactions } from '@/features/transactions/api/useTransactions'
import { monthStart, shiftMonth, todayIso } from '@/shared/lib/month'
import { summarizeInstallmentDebt, type InstallmentDebtSummary } from '../domain/installmentDebt'
import { buildPaydayDues } from '../domain/paydayDues'
import { paydayOutlook, type PaydayOutlook, type ScheduledPayment } from '../domain/paydayOutlook'
import { summarizeSmallExpenses, type SmallExpensesSummary } from '../domain/smallExpenses'

/** Months of movements read to infer the payday pattern (finSnapshot uses the last 3 months with income). */
const PAYDAY_HISTORY_MONTHS = 3

export interface HealthInsights {
  isLoading: boolean
  payday: PaydayOutlook
  smallExpenses: SmallExpensesSummary | null
  installments: InstallmentDebtSummary | null
}

/** Thin glue: gathers what the app already loads and hands it to the pure domain functions. */
export function useHealthInsights(): HealthInsights {
  const today = todayIso()
  const month = monthStart(today)
  const from = shiftMonth(month, -PAYDAY_HISTORY_MONTHS)
  const transactions = useTransactions({ from, to: today })
  const accounts = useAccounts()
  const ants = useAnts(month)
  const installments = useInstallmentViews()
  const fixed = useFixedExpenses()
  const subscriptions = useSubscriptions()
  const { user } = useAuth()
  const cardIds = (accounts.data ?? []).filter((a) => a.kind === 'credit_card').map((a) => a.id)
  const cards = useQueries({
    queries: cardIds.map((id) => ({
      queryKey: cardKeys.overview(user?.id, id),
      enabled: Boolean(user),
      queryFn: () => getCardOverview(id),
    })),
  })

  const isLoading =
    transactions.isLoading ||
    accounts.isLoading ||
    ants.isLoading ||
    installments.isLoading ||
    fixed.isLoading ||
    subscriptions.isLoading ||
    cards.some((q) => q.isLoading)

  return useMemo(() => {
    const posted = (transactions.data ?? []).filter((t) => t.status === 'posted')
    const cash = (accounts.data ?? []).filter(
      (a) => a.currency === 'ARS' && (a.kind === 'cash' || a.kind === 'bank' || a.kind === 'wallet'),
    )
    const cashIds = new Set(cash.map((a) => a.id))
    const scheduledPaid: ScheduledPayment[] = [
      ...(fixed.data?.payments ?? [])
        .filter((p) => isEffectivePayment(p) && cashIds.has(p.accountId))
        .map((p) => ({ transactionId: p.transactionId, occurredOn: p.paidOn, amountCents: p.amountCents })),
      // A subscription charge is not linked to its movement, so it is taken out of the pace by amount.
      ...(subscriptions.data?.charges ?? [])
        .filter((c) => {
          const sub = subscriptions.data?.subscriptions.find((x) => x.id === c.subscriptionId)
          return isEffectiveCharge(c) && sub !== undefined && cashIds.has(sub.accountId)
        })
        .map((c) => ({ transactionId: null, occurredOn: c.dueOn, amountCents: c.amountCents })),
    ]
    return {
      isLoading,
      payday: paydayOutlook({
        today,
        incomes: posted.filter((t) => t.kind === 'income'),
        // Same basis as the balance: only expenses paid from cash, bank or wallet (not card purchases or savings).
        expenses: posted.filter(
          (t) => t.kind === 'expense' && t.accountId !== null && t.funding !== 'savings' && cashIds.has(t.accountId),
        ),
        dues: buildPaydayDues({
          fixed: fixed.data,
          subscriptions: subscriptions.data,
          cards: cards.map((q) => q.data),
          cashAccountIds: cashIds,
        }),
        scheduledPaid,
        balanceCents: cash.length > 0 ? cash.reduce((sum, a) => sum + a.balanceCents, 0) : null,
      }),
      smallExpenses: summarizeSmallExpenses(ants.data),
      installments: summarizeInstallmentDebt(installments.views),
    }
  }, [transactions.data, accounts.data, ants.data, installments.views, fixed.data, subscriptions.data, cards, today, isLoading])
}
