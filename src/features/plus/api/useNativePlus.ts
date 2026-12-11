// React Query glue for the RevenueCat (native-app) purchase flow. The ENTITLEMENT itself (is the person Plus right
// now) is already unified across Mercado Pago and RevenueCat in public.plus_entitlements, so usePlus() /
// useSubscriptionState() keep being the source of truth for "is Plus" — these hooks only drive the native purchase
// action and its own store-side state (RevenueCat's CustomerInfo), not a parallel "is Plus" concept.

import { Capacitor } from '@capacitor/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/features/auth/api/authContext'
import {
  configureRevenueCat,
  getNativeEntitlement,
  purchaseMonthlyPlus,
  restoreNativePurchases,
} from './revenueCat'
import { plusKeys } from './queryKeys'
import { usePlus } from './usePlus'

/** How often the server's Plus status is re-read after a native purchase, and for how long before giving up. */
export const NATIVE_ACTIVATION_POLL_MS = 2_000
export const NATIVE_ACTIVATION_TIMEOUT_MS = 30_000

/** Configures the RevenueCat SDK for the signed-in user. No-op on web or while there is no user. */
export function useConfigureRevenueCat() {
  const { user } = useAuth()
  useEffect(() => {
    if (user && Capacitor.isNativePlatform()) void configureRevenueCat(user.id)
  }, [user])
}

/** RevenueCat's own view of the subscription, used only to render the native purchase screen's state. */
export function useNativeEntitlement() {
  const { user } = useAuth()
  return useQuery({
    queryKey: [...plusKeys.all(user?.id), 'native'] as const,
    enabled: Boolean(user) && Capacitor.isNativePlatform(),
    queryFn: getNativeEntitlement,
    staleTime: 30_000,
  })
}

/**
 * Buys the monthly package through the store. On success, the server's entitlement (plus_entitlements) is updated
 * by revenuecat-webhook asynchronously — it can lag a few seconds behind the store confirming the purchase, same
 * as Mercado Pago's own webhook. Invalidating here makes the next usePlus()/useNativeEntitlement() read pick it up
 * once it lands; useNativeActivation() below keeps polling until it does.
 */
export function usePurchaseNativePlus() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: purchaseMonthlyPlus,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: plusKeys.all(user?.id) }),
  })
}

export function useRestoreNativePurchases() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: restoreNativePurchases,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: plusKeys.all(user?.id) }),
  })
}

export type NativeActivationPhase = 'idle' | 'activating' | 'delayed'

/**
 * After a successful native purchase, `begin()` starts a short, bounded poll of the server's Plus status
 * (every NATIVE_ACTIVATION_POLL_MS, up to NATIVE_ACTIVATION_TIMEOUT_MS) until revenuecat-webhook has written the
 * entitlement. `activating` while waiting; `delayed` if the time ran out (not an error: the store already
 * confirmed the purchase and the webhook can still land later); back to `idle` as soon as the person is Plus.
 * Timers are cleared on unmount.
 */
export function useNativeActivation(): { phase: NativeActivationPhase; begin: () => void } {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const { isPlus } = usePlus()
  const [waiting, setWaiting] = useState<'activating' | 'delayed' | null>(null)
  const userId = user?.id

  useEffect(() => {
    if (waiting !== 'activating' || isPlus) return
    const poll = setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: plusKeys.status(userId) })
    }, NATIVE_ACTIVATION_POLL_MS)
    const giveUp = setTimeout(() => setWaiting('delayed'), NATIVE_ACTIVATION_TIMEOUT_MS)
    return () => {
      clearInterval(poll)
      clearTimeout(giveUp)
    }
  }, [waiting, isPlus, queryClient, userId])

  const begin = useCallback(() => setWaiting('activating'), [])
  return { phase: isPlus || waiting === null ? 'idle' : waiting, begin }
}
