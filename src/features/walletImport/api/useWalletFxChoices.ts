import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accountKeys } from '@/features/accounts/api/queryKeys'
import { useAuth } from '@/features/auth/api/authContext'
import { dashboardKeys } from '@/features/dashboard/api/queryKeys'
import { transactionKeys } from '@/features/transactions/api/queryKeys'
import { tripKeys } from '@/features/trips/api/queryKeys'
import type { WalletFxDecision } from '../domain/walletFxChoice'
import { walletImportKeys } from './useWalletImport'
import { listPendingWalletFxChoices, resolveWalletFxChoice } from './walletFxRepository'

/** Apple Pay purchases charged abroad that still wait for "Dejar en pesos" / "Pasar a dólares". */
export function usePendingWalletFxChoices() {
  const { user } = useAuth()
  return useQuery({
    queryKey: walletImportKeys.fxPending(user?.id),
    enabled: Boolean(user),
    staleTime: 30_000,
    queryFn: listPendingWalletFxChoices,
  })
}

/**
 * Resolves one prompt. "Pasar a dólares" changes the movement (Original US$ … in its detail), so the movement caches go stale
 * like after any edit; the pending list is refreshed either way (also after an error, which may mean it was already gone).
 */
export function useResolveWalletFxChoice() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ choiceId, choice }: { choiceId: string; choice: WalletFxDecision }) =>
      resolveWalletFxChoice(choiceId, choice),
    onSuccess: (_data, { choice }) => {
      if (choice !== 'usd') return
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: transactionKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: accountKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: dashboardKeys.all(user?.id) }),
        queryClient.invalidateQueries({ queryKey: tripKeys.all(user?.id) }),
      ])
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: walletImportKeys.fxPending(user?.id) }),
  })
}
