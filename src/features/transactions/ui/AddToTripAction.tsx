import { Plane } from 'lucide-react'
import { useState } from 'react'
import { DestinationGlyph } from '@/features/trips/ui/DestinationGlyph'
import { useTrips } from '@/features/trips/api/useTrips'
import { rangeLabel } from '@/features/trips/domain/dates'
import { tripStatus } from '@/features/trips/domain/trip'
import { toUserMessage } from '@/shared/lib/errors'
import { todayIso } from '@/shared/lib/month'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { useToast } from '@/shared/ui/toastContext'
import { useLinkTransactionToTrip } from '../api/useTransactions'
import type { Transaction } from '../domain/transaction'

/**
 * Whether an existing movement may be linked to a trip from its summary: a posted, plain personal expense that is not in a
 * trip yet. Shared/group expenses and installments are excluded; savings-funded ones are fine because only `trip_id` is sent.
 */
function canLinkToTrip(tx: Transaction): boolean {
  return (
    tx.kind === 'expense' &&
    tx.status === 'posted' &&
    !tx.tripId &&
    !tx.groupId &&
    !tx.sharedExpenseId &&
    !tx.guestExpenseId &&
    tx.installmentPlanId === null
  )
}

/**
 * "Agregar a un viaje" of a movement summary. Renders nothing unless the expense can be linked AND there is a trip to link it to
 * (not archived, not ended). Picking a trip links the SAME movement (no copy) and the button goes away.
 */
export function AddToTripAction({ transaction }: { transaction: Transaction }) {
  const trips = useTrips()
  const link = useLinkTransactionToTrip()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [linked, setLinked] = useState(false)

  const today = todayIso()
  const candidates = (trips.data ?? [])
    .filter((t) => !t.archivedAt && tripStatus(t, today) !== 'ended')
    .sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1))

  if (linked || !canLinkToTrip(transaction) || candidates.length === 0) return null

  async function pick(tripId: string, name: string) {
    try {
      await link.mutateAsync({ id: transaction.id, tripId })
    } catch (e) {
      toast.show(toUserMessage(e), { tone: 'error' })
      return
    }
    setLinked(true)
    setOpen(false)
    toast.show(`Agregado a ${name}`, { tone: 'success' })
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn('flex h-12 items-center justify-center gap-2 rounded-full bg-sand text-[15px] font-extrabold', FOCUS_RING)}
      >
        <Plane aria-hidden="true" className="size-[18px]" strokeWidth={2} />
        Agregar a un viaje
      </button>
      {open && (
        <ul aria-label="Elegí un viaje" className="flex flex-col rounded-[22px] bg-card px-2 py-1">
          {candidates.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                disabled={link.isPending}
                onClick={() => void pick(t.id, t.name)}
                className={cn('flex min-h-11 w-full items-center gap-3 rounded-[16px] px-2 py-2 text-left disabled:opacity-60', FOCUS_RING)}
              >
                <DestinationGlyph name={t.name} icon={t.icon} size={22} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">{t.name}</span>
                  <span className="block text-[12.5px] text-text-muted">{rangeLabel(t.startsOn, t.endsOn)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
