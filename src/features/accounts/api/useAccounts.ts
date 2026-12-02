import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/api/authContext'
import { profileQueryKey } from '@/features/auth/api/useProfile'
import { dashboardKeys } from '@/features/dashboard/api/queryKeys'
import { transactionKeys } from '@/features/transactions/api/queryKeys'
import type { Cents } from '@/shared/lib/money'
import type { Account, AccountFormValues, TransferData } from '../domain/account'
import type { OpeningOrigin } from '../domain/openingOrigin'
import {
  adjustAccountBalance,
  classifyOpeningBalance,
  createAccount,
  listAccounts,
  setAccountArchived,
  updateAccount,
  updateTransferData,
} from './accountsRepository'
import { accountKeys } from './queryKeys'

/** Accounts with derived balances. Archived accounts are hidden unless requested. */
export function useAccounts(options: { includeArchived?: boolean } = {}) {
  const { user } = useAuth()
  const includeArchived = options.includeArchived ?? false

  return useQuery({
    queryKey: accountKeys.list(user?.id, includeArchived),
    enabled: Boolean(user),
    queryFn: () => listAccounts(includeArchived),
  })
}

function useInvalidateAccounts() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: accountKeys.all(user?.id) }),
      queryClient.invalidateQueries({ queryKey: dashboardKeys.all(user?.id) }),
    ])
}

/** A new account can bring a movement with it, so Movimientos and Inicio refresh too. */
function useInvalidateAccountsAndMovements() {
  const queryClient = useQueryClient()
  const invalidateAccounts = useInvalidateAccounts()
  const { user } = useAuth()
  return () =>
    Promise.all([
      invalidateAccounts(),
      queryClient.invalidateQueries({ queryKey: transactionKeys.all(user?.id) }),
    ])
}

export function useCreateAccount() {
  const invalidate = useInvalidateAccountsAndMovements()
  return useMutation({
    mutationFn: ({ values, origin }: { values: AccountFormValues; origin?: OpeningOrigin }) =>
      createAccount(values, origin),
    onSuccess: invalidate,
  })
}

/** Classifies the starting balance of an existing account. Balance stays; the movement appears in Actividad. */
export function useClassifyOpeningBalance() {
  const invalidate = useInvalidateAccountsAndMovements()
  return useMutation({
    mutationFn: ({ id, origin }: { id: string; origin: OpeningOrigin }) =>
      classifyOpeningBalance(id, origin),
    onSuccess: invalidate,
  })
}

export function useUpdateAccount() {
  const invalidate = useInvalidateAccounts()
  return useMutation({
    mutationFn: ({
      id,
      values,
      previousKind,
    }: {
      id: string
      values: AccountFormValues
      previousKind?: Account['kind']
    }) => updateAccount(id, values, previousKind),
    onSuccess: invalidate,
  })
}

/** Alias / CBU / CVU of an account. Nothing about money changes, so only the accounts list refreshes. */
export function useUpdateTransferData() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: TransferData }) => updateTransferData(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountKeys.all(user?.id) }),
  })
}

/** Archiving also clears the default account in the database, so the profile refreshes too. */
export function useArchiveAccount() {
  const invalidate = useInvalidateAccounts()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: ({ id, archived = true }: { id: string; archived?: boolean }) =>
      setAccountArchived(id, archived),
    onSuccess: () =>
      Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: profileQueryKey(user?.id) }),
      ]),
  })
}

/** Sets an account to its real balance. Refreshes balances, Inicio and Movimientos (the adjustment is listed there). */
export function useAdjustAccountBalance() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: ({ id, targetCents, note }: { id: string; targetCents: Cents; note?: string }) =>
      adjustAccountBalance(id, targetCents, note),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: accountKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: dashboardKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: transactionKeys.all(user?.id) }),
      ]),
  })
}
