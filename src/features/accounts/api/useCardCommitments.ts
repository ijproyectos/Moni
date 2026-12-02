import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useAuth } from '@/features/auth/api/authContext'
import { type CardCommitment } from '../domain/cardCommitments'
import { listCardCommitments } from './accountsRepository'
import { accountKeys } from './queryKeys'

/**
 * Installments waiting for confirmation, per card id. They are not debt, so `account_balances` does not know them, but they
 * already use the credit limit: every "Disponible" of a card subtracts them. While loading, or on a database without the view,
 * the map is empty and the screens fall back to the balance-only figure.
 */
export function useCardCommitments(): {
  byAccount: ReadonlyMap<string, CardCommitment>
  isLoading: boolean
} {
  const { user } = useAuth()
  const query = useQuery({
    queryKey: accountKeys.cardCommitments(user?.id),
    enabled: Boolean(user),
    queryFn: listCardCommitments,
    retry: false,
  })
  const byAccount = useMemo(
    () => new Map((query.data ?? []).map((c) => [c.accountId, c])),
    [query.data],
  )
  return { byAccount, isLoading: query.isLoading }
}
