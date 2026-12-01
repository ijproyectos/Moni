import { useQuery } from '@tanstack/react-query'
import { getReferencePrices } from './referencePricesRepository'

export const REFERENCE_PRICES_KEY = ['subscriptions', 'reference-prices'] as const
const STALE_MS = 30 * 60 * 1000

/**
 * Owner-maintained reference prices. Not user-specific; it rides the per-user persisted cache. While loading,
 * offline or after a failure `data` is undefined and the form uses the bundled prices.
 */
export function useReferencePrices(enabled = true) {
  return useQuery({
    queryKey: REFERENCE_PRICES_KEY,
    queryFn: getReferencePrices,
    enabled,
    staleTime: STALE_MS,
    retry: false,
  })
}
