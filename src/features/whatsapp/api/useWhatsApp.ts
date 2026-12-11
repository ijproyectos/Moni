import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/api/authContext'
import { getWhatsAppStatus, requestWhatsAppLinkCode, unlinkWhatsApp } from './whatsappRepository'

// Every key starts with the user id so a session change never serves another user's data. No query ever holds the
// link code: it only travels through the request mutation's return value into component state.
export const whatsappKeys = {
  all: (userId: string | undefined) => ['whatsapp', userId] as const,
  status: (userId: string | undefined) => ['whatsapp', userId, 'status'] as const,
}

/** `pollMs` re-reads the status on an interval (used while a code is waiting to be sent from the phone). */
export function useWhatsAppStatus(enabled = true, pollMs: number | false = false) {
  const { user } = useAuth()
  return useQuery({
    queryKey: whatsappKeys.status(user?.id),
    enabled: Boolean(user) && enabled,
    refetchInterval: pollMs,
    queryFn: getWhatsAppStatus,
  })
}

function useInvalidateWhatsApp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: whatsappKeys.all(user?.id) })
}

/** The resolved value is the plain code: the caller keeps it in state and never in a cache (gcTime 0). */
export function useRequestWhatsAppLinkCode() {
  return useMutation({ mutationFn: () => requestWhatsAppLinkCode(), gcTime: 0 })
}

export function useUnlinkWhatsApp() {
  const invalidate = useInvalidateWhatsApp()
  return useMutation({
    mutationFn: () => unlinkWhatsApp(),
    onSuccess: () => void invalidate(),
  })
}
