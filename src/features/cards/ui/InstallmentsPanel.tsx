import { CreditCard, Pencil, ShoppingBag, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { formatMonthShortYear, monthNameOf } from '@/shared/lib/dates'
import { toUserMessage } from '@/shared/lib/errors'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import { Button } from '@/shared/ui/Button'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { IconTile, MoniGlyph, OptionRow, Panel, ProgressBar } from '@/shared/ui/kit'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useToast } from '@/shared/ui/toastContext'
import { useConfirmDueInstallments, useVoidInstallmentPlan } from '../api/useCards'
import { useInstallmentViews } from '../api/useInstallmentViews'
import type { InstallmentPlanView } from '../domain/plans'
import { ConfirmInstallment, type InstallmentToConfirm } from './ConfirmInstallment'
import { RenameInstallmentPlanSheet } from './RenameInstallmentPlanSheet'

/** Screen 076 — installment purchases of the person's credit cards, from the database. */
export function InstallmentsPanel() {
  const formatMoney = useFormatMoney()
  const accounts = useAccounts()
  const voidPlan = useVoidInstallmentPlan()
  const confirmAll = useConfirmDueInstallments()
  const toast = useToast()
  const [voiding, setVoiding] = useState<InstallmentPlanView | null>(null)
  const [voidError, setVoidError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<InstallmentPlanView | null>(null)
  const [confirming, setConfirming] = useState<InstallmentToConfirm | null>(null)
  const [confirmingAll, setConfirmingAll] = useState(false)
  const [confirmAllError, setConfirmAllError] = useState<string | null>(null)

  const { views, monthlyCents: monthly, dueCount, dueCents, isLoading, isError } = useInstallmentViews()
  const cardNames = new Map((accounts.data ?? []).map((a) => [a.id, a.name]))

  const left = views.reduce((sum, v) => sum + v.remainingCents, 0)
  const [first, second] = views

  if (isLoading) return <Skeleton className="h-48" />
  if (isError) {
    return (
      <p role="alert" className="py-6 text-center text-text-muted">
        No pudimos cargar tus compras en cuotas.
      </p>
    )
  }

  async function confirmVoid() {
    if (!voiding) return
    try {
      await voidPlan.mutateAsync(voiding.id)
      toast.show('Compra en cuotas anulada')
      setVoiding(null)
      setVoidError(null)
    } catch (e) {
      setVoidError(toUserMessage(e))
    }
  }

  async function confirmAllDue() {
    try {
      const count = await confirmAll.mutateAsync(null)
      toast.show(count === 1 ? 'Cuota confirmada' : `${count} cuotas confirmadas`)
      setConfirmingAll(false)
      setConfirmAllError(null)
    } catch (e) {
      setConfirmAllError(toUserMessage(e))
    }
  }

  return (
    <>
      <section className="rounded-[28px] bg-forest p-5 text-cream">
        <p className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-text-muted-on-dark">
          Pagás en cuotas
        </p>
        <p className="flex items-baseline gap-2">
          <span className="font-display text-[clamp(30px,9vw,38px)] font-extrabold leading-tight">
            {formatMoney(monthly)}
          </span>
          <span className="text-[17px] text-text-muted-on-dark">por mes</span>
        </p>
        <p className="text-[16px] text-text-muted-on-dark">
          En total te quedan {formatMoney(left)} por pagar
        </p>
      </section>

      {dueCount > 0 && (
        <Panel className="flex flex-col gap-2">
          <p className="text-[16px] leading-6">
            <strong className="font-extrabold">
              {dueCount === 1 ? 'Tenés 1 cuota para confirmar' : `Tenés ${dueCount} cuotas para confirmar`}
            </strong>{' '}
            ({formatMoney(dueCents)}). Todavía no son parte de tu deuda ni de tu gasto: se suman cuando las
            confirmás.
          </p>
          <Button
            onClick={() => {
              setConfirmAllError(null)
              setConfirmingAll(true)
            }}
          >
            Confirmar todas ({dueCount})
          </Button>
        </Panel>
      )}

      {views.length === 0 && (
        <p className="py-4 text-center text-[16px] text-text-muted">
          Todavía no cargaste compras en cuotas. Tocá + para sumar la primera.
        </p>
      )}

      {views.map((c) => (
        <Panel key={c.id}>
          <div className="flex items-center gap-3">
            <IconTile icon={ShoppingBag} color="var(--color-income)" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[19px] font-extrabold">{c.description}</span>
              <span className="block text-[15px] text-text-muted">
                {cardNames.get(c.accountId) ?? 'Tarjeta'} · termina en{' '}
                {formatMonthShortYear(c.endsOn).replace(' de ', ' ')}
              </span>
            </span>
            <span className="text-right">
              <span className="block text-[19px] font-extrabold">
                {formatMoney(c.installmentCents)}
              </span>
              <span className="block text-[14px] text-text-muted">por mes</span>
            </span>
          </div>
          <ProgressBar value={c.paid / c.count} className="mt-3" />
          {(c.dueCount > 0 || c.scheduledCount > 0) && (
            <p className="mt-2 text-[14px] text-text-muted">
              {c.dueCount > 0 && (
                <span className="font-extrabold text-ink">{c.dueCount} por confirmar</span>
              )}
              {c.dueCount > 0 && c.scheduledCount > 0 && ' · '}
              {c.scheduledCount > 0 &&
                `${c.scheduledCount} ${c.scheduledCount === 1 ? 'programada' : 'programadas'}`}
            </p>
          )}
          {c.nextDue && (
            <Button
              variant="secondary"
              className="mt-2"
              aria-label={`Confirmar cuota ${c.nextDue.number} de ${c.description}`}
              onClick={() => {
                if (!c.nextDue) return
                setConfirming({
                  transactionId: c.nextDue.transactionId,
                  description: c.description,
                  number: c.nextDue.number,
                  count: c.count,
                  amountCents: c.nextDue.amountCents,
                })
              }}
            >
              Confirmar
            </Button>
          )}
          <div className="mt-2 flex items-center justify-between gap-2 text-[15px] font-extrabold">
            <span>
              Cuota {c.paid} de {c.count}
            </span>
            <span>Faltan {formatMoney(c.remainingCents)}</span>
            <span className="flex items-center">
              <button
                type="button"
                aria-label={`Cambiar nombre de ${c.description}`}
                onClick={() => setRenaming(c)}
                className="flex size-11 items-center justify-center rounded-full text-ink"
              >
                <Pencil aria-hidden="true" className="size-5" />
              </button>
              <button
                type="button"
                aria-label={`Anular ${c.description}`}
                onClick={() => {
                  setVoidError(null)
                  setVoiding(c)
                }}
                className="flex size-11 items-center justify-center rounded-full text-expense"
              >
                <Trash2 aria-hidden="true" className="size-5" />
              </button>
            </span>
          </div>
        </Panel>
      ))}

      {first && second && (
        <Panel className="flex items-start gap-4">
          <span className="flex size-16 shrink-0 items-center justify-center rounded-[16px] bg-gold/40">
            <MoniGlyph className="size-9" />
          </span>
          <p className="text-[16px] leading-6">
            <strong className="font-extrabold">Sugerido:</strong> en {monthNameOf(first.endsOn)}{' '}
            dejás de pagar {first.description.toLowerCase()} y liberás{' '}
            {formatMoney(first.installmentCents)} por mes. En {monthNameOf(second.endsOn)},{' '}
            {formatMoney(second.installmentCents)} más.
          </p>
        </Panel>
      )}
      <OptionRow
        to="/metas/cuotas"
        icon={
          <IconTile icon={CreditCard} bg="color-mix(in srgb, var(--color-gold) 30%, transparent)" />
        }
        title="¿Vas a comprar algo en cuotas?"
        subtitle="Compará si te conviene"
      />

      {confirming && <ConfirmInstallment target={confirming} onClose={() => setConfirming(null)} />}

      {confirmingAll && (
        <ConfirmDialog
          title={`¿Confirmar ${dueCount === 1 ? '1 cuota' : `${dueCount} cuotas`}?`}
          message={
            confirmAllError ??
            `Se suman a tu deuda y a tu gasto con el monto que cargaste (${formatMoney(dueCents)} en total). Si el banco te cobró otro monto, confirmalas de a una y corregilo.`
          }
          confirmLabel="Confirmar"
          isBusy={confirmAll.isPending}
          onConfirm={() => void confirmAllDue()}
          onCancel={() => {
            setConfirmingAll(false)
            setConfirmAllError(null)
          }}
        />
      )}

      {renaming && <RenameInstallmentPlanSheet plan={renaming} onClose={() => setRenaming(null)} />}

      {voiding && (
        <ConfirmDialog
          title="¿Anular la compra en cuotas?"
          message={
            voidError ??
            `Se anulan todas las cuotas de "${voiding.description}", también las que todavía no llegaron, y baja tu deuda. Esta acción no se puede deshacer.`
          }
          confirmLabel="Anular compra"
          isBusy={voidPlan.isPending}
          onConfirm={() => void confirmVoid()}
          onCancel={() => {
            setVoiding(null)
            setVoidError(null)
          }}
        />
      )}
    </>
  )
}
