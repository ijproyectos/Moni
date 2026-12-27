import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/api/authContext'
import {
  createWalletToken,
  getWalletStatus,
  listRecentWalletImports,
  revokeWalletToken,
  setWalletDefaultAccount,
} from './walletImportRepository'

// Every key starts with the user id so a session change never serves another user's data. None of these queries ever
// holds the Shortcut token: it only travels through the create mutation's return value into component state.
export const walletImportKeys = {
  all: (userId: string | undefined) => ['wallet-import', userId] as const,
  status: (userId: string | undefined) => ['wallet-import', userId, 'status'] as const,
  recent: (userId: string | undefined) => ['wallet-import', userId, 'recent'] as const,
  fxPending: (userId: string | undefined) => ['wallet-import', userId, 'fx-pending'] as const,
  accountPending: (userId: string | undefined) => ['wallet-import', userId, 'account-pending'] as const,
}

export function useWalletStatus(enabled = true) {
  const { user } = useAuth()
  return useQuery({
    queryKey: walletImportKeys.status(user?.id),
    enabled: Boolean(user) && enabled,
    queryFn: getWalletStatus,
  })
}

export function useRecentWalletImports(enabled: boolean) {
  const { user } = useAuth()
  return useQuery({
    queryKey: walletImportKeys.recent(user?.id),
    enabled: Boolean(user) && enabled,
    staleTime: 60_000,
    queryFn: listRecentWalletImports,
  })
}

function useInvalidateWallet() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: walletImportKeys.all(user?.id) })
}

/**
 * Creates or rotates the token. The resolved value is the plaintext token: the caller moves it into local state and
 * calls `reset()` so it does not linger in the mutation cache either. Mutations are never persisted (see
 * PersistedQueryProvider), and the status refetch below never contains the token.
 */
export function useCreateWalletToken() {
  const invalidate = useInvalidateWallet()
  return useMutation({
    mutationFn: () => createWalletToken(),
    // Dropped from the mutation cache as soon as the caller resets it: the token must not stay around in memory.
    gcTime: 0,
    onSuccess: () => void invalidate(),
  })
}

export function useRevokeWalletToken() {
  const invalidate = useInvalidateWallet()
  return useMutation({
    mutationFn: () => revokeWalletToken(),
    onSuccess: () => void invalidate(),
  })
}

export function useSetWalletDefaultAccount() {
  const invalidate = useInvalidateWallet()
  return useMutation({
    mutationFn: (accountId: string | null) => setWalletDefaultAccount(accountId),
    onSettled: () => void invalidate(),
  })
}
