import { ChevronRight, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import {
  changesLabel,
  countNewMovements,
  readLastSeen,
  writeLastSeen,
  type ChangeCandidate,
} from '../domain/homeChanges'

/** Where the list of everything that was loaded lives. */
export const CHANGES_PATH = '/actividad'

/**
 * "Lo que cambió": one small row that groups the movements loaded since the person last reviewed Inicio (it never lists
 * them one by one). The starting point is kept per person on this device, and moves forward when they open the detail or
 * leave Inicio. Renders nothing without new movements, without a signed-in person or while the history is not loaded.
 *
 * The origin of each movement (photo, voice, manual, integration) is not stored anywhere yet, so no breakdown is shown.
 */
export function WhatChangedRow({
  transactions,
  userId,
}: {
  transactions?: readonly ChangeCandidate[]
  userId: string | null
}) {
  // Read once per visit: the count stays steady while the screen is open.
  const [lastSeen] = useState(() => (userId ? readLastSeen(userId) : null))
  const user = useRef(userId)
  user.current = userId

  useEffect(() => {
    // First visit: this is the starting point (nothing is "new" yet).
    if (userId && readLastSeen(userId) === null) writeLastSeen(userId)
    return () => {
      if (user.current) writeLastSeen(user.current)
    }
  }, [userId])

  if (!userId || !transactions) return null
  const count = countNewMovements(transactions, lastSeen)
  if (count === 0) return null
  return (
    <section aria-labelledby="changes-title" className="mx-[18px]">
      <Link
        to={CHANGES_PATH}
        onClick={() => writeLastSeen(userId)}
        className={cn('flex items-center gap-3 rounded-[18px] bg-card px-4 py-3 active:opacity-80', FOCUS_RING)}
      >
        <Sparkles aria-hidden="true" className="size-5 shrink-0 text-mint-ink" strokeWidth={2.2} />
        <span className="min-w-0 flex-1">
          <h2 id="changes-title" className="text-[12.5px] font-semibold text-text-muted">
            Lo que cambió
          </h2>
          <span className="block break-words text-[14px] font-bold leading-tight text-ink">{changesLabel(count)}</span>
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-text-muted" strokeWidth={2.4} />
      </Link>
    </section>
  )
}
