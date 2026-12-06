import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/api/authContext'
import { transactionKeys } from '@/features/transactions/api/queryKeys'
import type { ImportWindow } from '../domain/mpImport'
import {
  connectMp,
  dismissDuplicate,
  getConnection,
  getDuplicates,
  getSubscriptionSuggestions,
  getUnimportedCount,
  listMpImportedTransactionIds,
  syncNow,
  unlinkMp,
} from './mpImportRepository'
import { mpImportKeys } from './queryKeys'

export function useMpConnection() {
  const { user } = useAuth()
  return useQuery({
    queryKey: mpImportKeys.connection(user?.id),
    enabled: Boolean(user),
    queryFn: getConnection,
  })
}

/** Duplicates and suggestions only matter while the account is linked, so the caller gates them with `enabled`. */
export function useMpDuplicates(enabled: boolean) {
  const { user } = useAuth()
  return useQuery({
    queryKey: mpImportKeys.duplicates(user?.id),
    enabled: Boolean(user) && enabled,
    queryFn: getDuplicates,
  })
}

export function useMpSuggestions(enabled: boolean) {
  const { user } = useAuth()
  return useQuery({
    queryKey: mpImportKeys.suggestions(user?.id),
    enabled: Boolean(user) && enabled,
    queryFn: getSubscriptionSuggestions,
  })
}

export function useMpUnimported(enabled: boolean) {
  const { user } = useAuth()
  return useQuery({
    queryKey: mpImportKeys.unimported(user?.id),
    enabled: Boolean(user) && enabled,
    queryFn: getUnimportedCount,
  })
}

const EMPTY_IDS: ReadonlySet<string> = new Set()

/**
 * Ids of the movements that were imported from Mercado Pago. Display-only: an empty set while loading, offline
 * or on error, so a row simply keeps its category icon. Refreshed by every money change (transactions key family).
 */
export function useMpImportedIds(): ReadonlySet<string> {
  const { user } = useAuth()
  const { data } = useQuery({
    queryKey: transactionKeys.mpImported(user?.id),
    enabled: Boolean(user),
    // Short on purpose: the 15-minute import cron adds rows in the background, and a fresh import must show the MP icon soon.
    staleTime: 60_000,
    queryFn: () => listMpImportedTransactionIds().catch(() => new Set<string>()),
  })
  return data ?? EMPTY_IDS
}

const goTo = (url: string) => window.location.assign(url)

/** Starts the OAuth flow: asks the server for the URL and sends the browser to Mercado Pago. `navigate` is injectable. */
export function useConnectMp(navigate: (url: string) => void = goTo) {
  return useMutation({
    mutationFn: (window: ImportWindow) => connectMp(window),
    onSuccess: (url) => navigate(url),
  })
}

function useRefreshing<V = undefined>(mutationFn: (v: V) => Promise<void>, alsoMoney = false) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: mpImportKeys.all(user?.id) }),
        // A sync can add movements: refresh the "from Mercado Pago" ids too.
        alsoMoney && queryClient.invalidateQueries({ queryKey: transactionKeys.mpImported(user?.id) }),
      ]),
  })
}

export const useUnlinkMp = () => useRefreshing(unlinkMp)
export const useSyncNow = () => useRefreshing(syncNow, true)
export const useDismissDuplicate = () => useRefreshing<string>(dismissDuplicate)
