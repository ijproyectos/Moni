import mascot from '@/assets/mascot/expresion_atento.svg'
import { formatCompactDate } from '@/shared/lib/dates'
import { toUserMessage } from '@/shared/lib/errors'
import { argentinaTodayIso } from '@/shared/lib/month'
import { Button } from '@/shared/ui/Button'
import { useToast } from '@/shared/ui/toastContext'
import { useIncreaseNotices, useKeepIncrease, useRemindIncrease } from '../api/useIncreaseNotices'
import { formatChargeAmount, formatIncreasePrice, reminderDayFor, type ConfirmedIncrease } from '../domain/priceIncreaseNotice'
import type { Subscription } from '../domain/subscription'

/**
 * The detail of a confirmed price increase, inside the subscription: previous and current price, the two charges that back it, the
 * renewal date only when it is verified, and the two decisions. Opening it does not resolve anything; "Mantener" and
 * "Recordarme antes de renovar" are the only things that do. Nothing here cancels, pauses or marks anything as paid.
 */
export function IncreaseNoticePanel({ subscription }: { subscription: Subscription }) {
  const notices = useIncreaseNotices()
  const toast = useToast()
  const keep = useKeepIncrease()
  const remind = useRemindIncrease()
  const increase = notices.all.find((i) => i.subscription.id === subscription.id)
  if (!notices.available || !increase) return null
  const state = notices.rows.find((r) => r.eventKey === increase.eventKey)
  // A kept increase is closed: the panel is gone with it.
  if (state?.status === 'kept') return null
  return (
    <IncreaseNoticeBody
      increase={increase}
      reminderOn={state?.status === 'reminder_set' ? state.remindOn : null}
      busy={keep.isPending || remind.isPending}
      onKeep={async () => {
        try {
          await keep.mutateAsync(increase)
          toast.show('Listo, no te lo vuelvo a marcar')
        } catch (e) {
          toast.show(toUserMessage(e), { tone: 'error' })
        }
      }}
      onRemind={async () => {
        try {
          await remind.mutateAsync(increase)
          toast.show('Listo, te lo recuerdo antes de que se renueve')
        } catch (e) {
          toast.show(toUserMessage(e), { tone: 'error' })
        }
      }}
    />
  )
}

export function IncreaseNoticeBody({
  increase,
  reminderOn,
  busy,
  onKeep,
  onRemind,
}: {
  increase: ConfirmedIncrease
  reminderOn: string | null
  busy?: boolean
  onKeep: () => void
  onRemind: () => void
}) {
  // The reminder is offered only with a verified renewal date (and a day the server will accept).
  const canRemind = reminderOn === null && reminderDayFor(increase, argentinaTodayIso()) !== null
  return (
    <section aria-labelledby="increase-title" className="flex flex-col gap-2 rounded-[18px] bg-mint-soft px-3 py-3 text-mint-ink">
      <div className="flex items-center gap-2">
        <img src={mascot} alt="" aria-hidden="true" className="size-7 shrink-0 rounded-full" />
        <h3 id="increase-title" className="min-w-0 flex-1 font-display text-[15px] font-extrabold leading-tight">
          Subió una suscripción
        </h3>
      </div>
      <p className="text-[14px] leading-5">
        Pasó de <strong className="font-extrabold">{formatIncreasePrice(increase.fromCents, increase.usd)}</strong> a{' '}
        <strong className="font-extrabold">{formatIncreasePrice(increase.toCents, increase.usd)}</strong> (+{increase.percent}%).
      </p>
      <ul className="flex flex-col gap-0.5 text-[13.5px] leading-5">
        {[increase.before, increase.last].map((charge) => (
          <li key={charge.id}>
            Cobro del {formatCompactDate(charge.dueOn)}: <strong className="font-extrabold">{formatChargeAmount(charge)}</strong>
          </li>
        ))}
      </ul>
      {increase.nextRenewalOn && (
        <p className="text-[13.5px] leading-5">
          Próxima renovación: <strong className="font-extrabold">{formatCompactDate(increase.nextRenewalOn)}</strong>
        </p>
      )}
      {reminderOn && <p className="text-[13.5px] font-bold leading-5">Te lo recuerdo el {formatCompactDate(reminderOn)}.</p>}
      <div className="flex flex-col gap-2 pt-1">
        {canRemind && (
          <Button variant="dark" disabled={busy} onClick={onRemind}>
            Recordarme antes de renovar
          </Button>
        )}
        <Button variant="ghost" className="text-ink" disabled={busy} onClick={onKeep}>
          Mantener
        </Button>
      </div>
    </section>
  )
}
