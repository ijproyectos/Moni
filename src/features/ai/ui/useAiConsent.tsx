import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '@/features/auth/api/authContext'
import { readAiConsent, revokeAiConsent, writeAiConsent } from '../domain/aiConsent'
import { AiConsentSheet } from './AiConsentSheet'

/** The signed-in user id, or null where there is no auth provider (isolated screens and tests). */
function useOptionalUserId(): string | null {
  try {
    return useAuth().user?.id ?? null
  } catch {
    return null
  }
}

export interface AiConsent {
  granted: boolean
  /** Withdraws the consent: the next AI use asks again. */
  revoke: () => void
  /** Resolves true right away when already granted; otherwise opens the sheet and resolves true only on acceptance. */
  ensure: () => Promise<boolean>
  /** Render this once in the screen that calls `ensure`: it is the consent sheet while one is open. */
  sheet: ReactNode
}

/** Per-user AI consent. Each screen owns its instance (no global state); the value lives in localStorage. */
export function useAiConsent(): AiConsent {
  const userId = useOptionalUserId()
  const [granted, setGranted] = useState(() => readAiConsent(userId))
  const [open, setOpen] = useState(false)
  const pending = useRef<((accepted: boolean) => void) | null>(null)
  const [trackedUser, setTrackedUser] = useState(userId)
  if (trackedUser !== userId) {
    setTrackedUser(userId)
    setGranted(readAiConsent(userId))
  }

  const settle = useCallback((accepted: boolean) => {
    pending.current?.(accepted)
    pending.current = null
    setOpen(false)
  }, [])

  // Leaving the screen with the sheet open counts as declining: nothing may be sent afterwards.
  useEffect(() => () => pending.current?.(false), [])

  const ensure = useCallback((): Promise<boolean> => {
    if (granted) return Promise.resolve(true)
    pending.current?.(false)
    return new Promise<boolean>((resolve) => {
      pending.current = resolve
      setOpen(true)
    })
  }, [granted])

  const revoke = useCallback(() => {
    revokeAiConsent(userId)
    setGranted(false)
  }, [userId])

  const sheet = open ? (
    <AiConsentSheet
      onAccept={() => {
        writeAiConsent(userId)
        setGranted(true)
        settle(true)
      }}
      onDecline={() => settle(false)}
    />
  ) : null

  return { granted, revoke, ensure, sheet }
}
