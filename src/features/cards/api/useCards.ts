import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accountKeys } from '@/features/accounts/api/queryKeys'
import { useAuth } from '@/features/auth/api/authContext'
import { dashboardKeys } from '@/features/dashboard/api/queryKeys'
import { transactionKeys } from '@/features/transactions/api/queryKeys'
import type { IsoDate } from '@/shared/lib/month'
import {
  confirmDueInstallments,
  confirmInstallment,
  createInstallmentPurchase,
  getCardOverview,
  listInstallmentPlanRows,
  listStatementItems,
  listUnstatementedItems,
  renameInstallmentPlan,
  voidInstallmentPlan,
  type InstallmentPurchaseInput,
} from './cardsRepository'
import { cardKeys } from './queryKeys'

export function useCardOverview(accountId: string, enabled = true) {
  const { user } = useAuth()
  return useQuery({
    queryKey: cardKeys.overview(user?.id, accountId),
    enabled: Boolean(user) && enabled,
    queryFn: () => getCardOverview(accountId),
  })
}

export function useStatementItems(accountId: string, closingOn: IsoDate | null) {
  const { user } = useAuth()
  return useQuery({
    queryKey: cardKeys.statementItems(user?.id, accountId, closingOn ?? ''),
    enabled: Boolean(user) && closingOn !== null,
    queryFn: () => listStatementItems(accountId, closingOn as IsoDate),
  })
}

export function useUnstatementedItems(accountId: string, dates: readonly IsoDate[] | null) {
  const { user } = useAuth()
  return useQuery({
    queryKey: cardKeys.statementItems(user?.id, accountId, `loose:${(dates ?? []).join(',')}`),
    enabled: Boolean(user) && dates !== null && dates.length > 0,
    queryFn: () => listUnstatementedItems(accountId, dates ?? []),
  })
}

export function useInstallmentPlanRows() {
  const { user } = useAuth()
  return useQuery({
    queryKey: cardKeys.plans(user?.id),
    enabled: Boolean(user),
    queryFn: listInstallmentPlanRows,
  })
}

/**
 * A plan (or the confirmation of one of its installments) changes debt, balances, month reports and the movement list: all
 * of it goes stale. The three prefixes cover everything that reads money: `accountKeys.all` (balances, card overviews,
 * statements, plan views, card commitments, notification inputs), `dashboardKeys.all` (month/period summaries, budgets,
 * daily allowance, health inputs) and `transactionKeys.all` (every movement list).
 */
function useInvalidateMoney() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: accountKeys.all(user?.id) }),
      queryClient.invalidateQueries({ queryKey: dashboardKeys.all(user?.id) }),
      queryClient.invalidateQueries({ queryKey: transactionKeys.all(user?.id) }),
    ])
}

export function useCreateInstallmentPurchase() {
  const invalidate = useInvalidateMoney()
  return useMutation({
    mutationFn: (input: InstallmentPurchaseInput) => createInstallmentPurchase(input),
    onSuccess: invalidate,
  })
}

export function useVoidInstallmentPlan() {
  const invalidate = useInvalidateMoney()
  return useMutation({
    mutationFn: (planId: string) => voidInstallmentPlan(planId),
    onSuccess: invalidate,
  })
}

export function useRenameInstallmentPlan() {
  const invalidate = useInvalidateMoney()
  return useMutation({
    mutationFn: ({ planId, name }: { planId: string; name: string }) =>
      renameInstallmentPlan(planId, name),
    onSuccess: invalidate,
  })
}

/** Confirms one due installment, optionally with a corrected amount (cents; null keeps the registered one). */
export function useConfirmInstallment() {
  const invalidate = useInvalidateMoney()
  return useMutation({
    mutationFn: ({ transactionId, amountCents }: { transactionId: string; amountCents: number | null }) =>
      confirmInstallment(transactionId, amountCents),
    onSuccess: invalidate,
  })
}

/** Confirms every due installment with its registered amount (of one plan when `planId` is given). Resolves the count. */
export function useConfirmDueInstallments() {
  const invalidate = useInvalidateMoney()
  return useMutation({
    mutationFn: (planId: string | null = null) => confirmDueInstallments(planId),
    onSuccess: invalidate,
  })
}
