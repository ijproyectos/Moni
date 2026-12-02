import { useState } from 'react'
import { toUserMessage } from '@/shared/lib/errors'
import type { Cents } from '@/shared/lib/money'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import { useToast } from '@/shared/ui/toastContext'
import { useConfirmInstallment } from '../api/useCards'
import { ConfirmInstallmentSheet } from './ConfirmInstallmentSheet'

export interface InstallmentToConfirm {
  transactionId: string
  /** Name of the purchase. */
  description: string
  number: number
  /** Total number of installments, when known. */
  count: number | null
  amountCents: Cents
}

/**
 * Container: confirms one installment through the database and, on success, tells the person and closes. Every money
 * screen refreshes through the shared invalidation of `useConfirmInstallment`.
 */
export function ConfirmInstallment({
  target,
  onClose,
}: {
  target: InstallmentToConfirm
  onClose: () => void
}) {
  const confirm = useConfirmInstallment()
  const toast = useToast()
  const formatMoney = useFormatMoney()
  const [error, setError] = useState<string | null>(null)

  async function save(amountCents: Cents) {
    setError(null)
    try {
      const confirmed = await confirm.mutateAsync({
        transactionId: target.transactionId,
        // Null keeps the registered amount untouched (and `planned_amount` unset).
        amountCents: amountCents === target.amountCents ? null : amountCents,
      })
      // The RPC is idempotent: for an installment that was already confirmed (another device, a double tap) it returns the
      // stored row and ignores the amount sent. Do not claim the typed amount was applied when it was not.
      if (typeof confirmed?.amountCents === 'number' && confirmed.amountCents !== amountCents) {
        toast.show(`Esa cuota ya estaba confirmada por ${formatMoney(confirmed.amountCents)}`)
      } else {
        toast.show('Cuota confirmada')
      }
      onClose()
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  return (
    <ConfirmInstallmentSheet
      title={`${target.description} · cuota ${target.number}${target.count ? ` de ${target.count}` : ''}`}
      registeredCents={target.amountCents}
      isBusy={confirm.isPending}
      error={error}
      onConfirm={(cents) => void save(cents)}
      onClose={onClose}
    />
  )
}
