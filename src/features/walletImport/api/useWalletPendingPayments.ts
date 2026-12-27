import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accountKeys } from '@/features/accounts/api/queryKeys'
import { useAuth } from '@/features/auth/api/authContext'
import { dashboardKeys } from '@/features/dashboard/api/queryKeys'
import { transactionKeys } from '@/features/transactions/api/queryKeys'
import { tripKeys } from '@/features/trips/api/queryKeys'
import type { WalletPendingResolution } from '../domain/walletPendingPayment'
import { walletImportKeys } from './useWalletImport'
import { listWalletPendingPayments, resolveWalletPendingPayment } from './walletPendingRepository'

/** Apple Pay payments that had no account and wait for the person to create one, pick one or dismiss them. */
export function usePendingWalletPayments() {
  const { user } = useAuth()
  return useQuery({
    queryKey: walletImportKeys.accountPending(user?.id),
    enabled: Boolean(user),
    staleTime: 30_000,
    queryFn: listWalletPendingPayments,
  })
}

/**
 * Answers one pending payment. Creating an account or posting on one adds a movement (and maybe an account), so the movement,
 * account and dashboard caches go stale; the pending list is refreshed either way (also after an error, which may mean the
 * payment was already gone).
 */
export function useResolveWalletPendingPayment() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, resolution }: { id: string; resolution: WalletPendingResolution }) =>
      resolveWalletPendingPayment(id, resolution),
    onSuccess: (_data, { resolution }) => {
      if (resolution.action === 'dismiss') return
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: transactionKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: accountKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: dashboardKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: tripKeys.all(user?.id) }),
      ])
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: walletImportKeys.accountPending(user?.id) }),
  })
}
