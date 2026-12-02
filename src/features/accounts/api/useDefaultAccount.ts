import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/api/authContext'
import { profileQueryKey, useProfile } from '@/features/auth/api/useProfile'
import { parseDefaultAccountId } from '../domain/defaultAccount'
import { setDefaultAccount } from './accountsRepository'

/**
 * The account the person marked as default (kept in their profile, so it follows them across devices). `isLoading` is true only
 * while the profile has never loaded; an error or a missing column reads as "no default".
 */
export function useDefaultAccountId(): { defaultAccountId: string | null; isLoading: boolean } {
  const profile = useProfile()
  return {
    defaultAccountId: parseDefaultAccountId(profile.data?.default_account_id),
    isLoading: profile.isLoading,
  }
}

/** Sets or clears the default account. Only the profile changes, so only the profile refreshes. */
export function useSetDefaultAccount() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: (accountId: string | null) => setDefaultAccount(accountId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: profileQueryKey(user?.id) }),
  })
}
