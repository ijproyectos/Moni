import { WalletCards } from 'lucide-react'
import { useState } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { toUserMessage } from '@/shared/lib/errors'
import { formatArs } from '@/shared/lib/money'
import { MASK } from '@/shared/ui/AmountDisplay'
import { cn } from '@/shared/ui/cn'
import { FIELD_CLASS } from '@/shared/ui/fieldStyles'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { useHiddenAmounts } from '@/shared/ui/hiddenAmountsContext'
import { useToast } from '@/shared/ui/toastContext'
import { usePendingWalletPayments, useResolveWalletPendingPayment } from '../api/useWalletPendingPayments'
import type { WalletPendingPayment, WalletPendingResolution } from '../domain/walletPendingPayment'

/** The accounts the person can post a pending payment on (the picker lists them by name). */
export interface PendingAccountOption {
  id: string
  name: string
}

interface WalletPendingPromptProps {
  payments: readonly WalletPendingPayment[]
  accounts: readonly PendingAccountOption[]
  onResolve: (payment: WalletPendingPayment, resolution: WalletPendingResolution) => void
  /** The payment whose answer is being saved: its buttons are disabled meanwhile. */
  busyId?: string | null
}

const BUTTON =
  'min-h-11 rounded-full px-3 text-[14px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-60'

interface PendingCardProps {
  payment: WalletPendingPayment
  accounts: readonly PendingAccountOption[]
  busy: boolean
  money: (text: string) => string
  onResolve: (resolution: WalletPendingResolution) => void
}

function PendingCard({ payment, accounts, busy, money, onResolve }: PendingCardProps) {
  const [picking, setPicking] = useState(false)
  const [accountId, setAccountId] = useState('')
  const chosen = accounts.some((a) => a.id === accountId) ? accountId : (accounts[0]?.id ?? '')
  const amount = money(formatArs(payment.amountCents))

  return (
    <article
      aria-label={`Pago pendiente en ${payment.merchant}`}
      className="rounded-[18px] bg-mint-soft px-3 py-3 text-mint-ink"
    >
      <div className="flex items-start gap-2">
        <WalletCards aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
        <p className="min-w-0 flex-1 text-[14px] leading-snug">
          {payment.card ? (
            <>
              Pagaste {amount} en <span className="break-words font-bold">{payment.merchant}</span> con{' '}
              <span className="break-words font-bold">{payment.card}</span> y no tenés una cuenta con ese nombre.
            </>
          ) : (
            <>
              Pagaste {amount} en <span className="break-words font-bold">{payment.merchant}</span> y no tenés una cuenta
              para cargarlo.
            </>
          )}
        </p>
      </div>

      {picking ? (
        <div className="mt-3 flex flex-col gap-2">
          <select
            aria-label={`Cuenta para el pago en ${payment.merchant}`}
            className={FIELD_CLASS}
            value={chosen}
            disabled={busy}
            onChange={(event) => setAccountId(event.target.value)}
          >
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setPicking(false)}
              className={cn(BUTTON, 'flex-1 border border-mint-ink/30 bg-transparent', FOCUS_RING)}
            >
              Volver
            </button>
            <button
              type="button"
              disabled={busy || chosen === ''}
              onClick={() => onResolve({ action: 'use_account', accountId: chosen })}
              className={cn(BUTTON, 'flex-1 bg-mint text-[#F1EEDD]', FOCUS_RING)}
            >
              Cargar acá
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {payment.card ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onResolve({ action: 'create_account' })}
              className={cn(BUTTON, 'bg-mint text-[#F1EEDD]', FOCUS_RING)}
            >
              Crear cuenta «{payment.card}» y cargar
            </button>
          ) : null}
          {accounts.length > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setPicking(true)}
              className={cn(BUTTON, 'border border-mint-ink/30 bg-transparent', FOCUS_RING)}
            >
              Cargar en otra cuenta
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => onResolve({ action: 'dismiss' })}
            className={cn(BUTTON, 'bg-transparent underline underline-offset-2', FOCUS_RING)}
          >
            Descartar
          </button>
        </div>
      )}
    </article>
  )
}

/**
 * Apple Pay payments that had no account: one card each, asking where to load them ("Crear cuenta «tarjeta» y cargar",
 * "Cargar en otra cuenta" or "Descartar"). Nothing is created until the person answers. Renders nothing without pending
 * payments. Amounts follow the hide-amounts eye.
 */
export function WalletPendingPrompt({ payments, accounts, onResolve, busyId = null }: WalletPendingPromptProps) {
  const { hidden } = useHiddenAmounts()
  if (payments.length === 0) return null
  const money = (text: string) => (hidden ? MASK : text)
  return (
    <section aria-labelledby="wallet-pending-title" className="mx-[18px] flex flex-col gap-2">
      <h2 id="wallet-pending-title" className="sr-only">
        Pagos sin cuenta
      </h2>
      {payments.map((payment) => (
        <PendingCard
          key={payment.id}
          payment={payment}
          accounts={accounts}
          busy={busyId === payment.id}
          money={money}
          onResolve={(resolution) => onResolve(payment, resolution)}
        />
      ))}
    </section>
  )
}

function successMessage(payment: WalletPendingPayment, resolution: WalletPendingResolution): string {
  if (resolution.action === 'dismiss') return 'Listo, descarté el pago'
  if (resolution.action === 'create_account') return `Listo, creé la cuenta «${payment.card ?? ''}» y cargué el pago`
  return 'Listo, cargué el pago'
}

/** Inicio wiring: the pending payments and their answer. Nothing while loading, on error or without pending payments. */
export function WalletPendingPrompts() {
  const pending = usePendingWalletPayments()
  const accounts = useAccounts()
  const resolve = useResolveWalletPendingPayment()
  const toast = useToast()
  const busyId = resolve.isPending ? (resolve.variables?.id ?? null) : null
  const options = (accounts.data ?? []).map((a) => ({ id: a.id, name: a.name }))
  return (
    <WalletPendingPrompt
      payments={pending.data ?? []}
      accounts={options}
      busyId={busyId}
      onResolve={(payment, resolution) =>
        resolve.mutate(
          { id: payment.id, resolution },
          {
            onSuccess: () => toast.show(successMessage(payment, resolution)),
            onError: (error) => toast.show(toUserMessage(error), { tone: 'error' }),
          },
        )
      }
    />
  )
}
