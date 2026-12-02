import { useState } from 'react'
import { formatAmountInput } from '@/shared/lib/amountInput'
import type { Cents } from '@/shared/lib/money'
import { AmountInput } from '@/shared/ui/AmountInput'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import { parseConfirmAmount } from '../domain/confirmAmount'

/**
 * Presentational: confirms one installment with the registered amount prefilled and editable, because the bank can charge
 * something different (interest, adjustments). The container decides what happens on confirm.
 */
export function ConfirmInstallmentSheet({
  title,
  registeredCents,
  isBusy = false,
  error = null,
  onConfirm,
  onClose,
}: {
  /** What is being confirmed, e.g. "Heladera · cuota 3 de 12". */
  title: string
  /** Amount registered when the purchase was loaded. */
  registeredCents: Cents
  isBusy?: boolean
  error?: string | null
  /** Called with the amount to confirm (the registered one when it was not edited). */
  onConfirm: (amountCents: Cents) => void
  onClose: () => void
}) {
  const formatMoney = useFormatMoney()
  const [text, setText] = useState(formatAmountInput(registeredCents))
  const parsed = parseConfirmAmount(text)
  const changed = parsed.ok && parsed.cents !== registeredCents
  // A message is shown only once the person typed something wrong; the empty field just disables the button.
  const validation = !parsed.ok && text.trim() !== '' ? parsed.message : null

  return (
    <BottomSheet title="Confirmar cuota" subtitle={title} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (parsed.ok && !isBusy) onConfirm(parsed.cents)
        }}
      >
        <p className="text-[15px] leading-6 text-text-muted">
          El banco puede cobrarte un monto distinto (intereses, ajustes). Si es otro, corregilo
          antes de confirmar.
        </p>
        <AmountInput
          aria-label="Monto de la cuota"
          value={text}
          invalid={validation !== null}
          onChange={(event) => setText(event.target.value)}
          autoFocus
        />
        {changed && (
          <p className="text-[14px] text-text-muted">
            Monto registrado: {formatMoney(registeredCents)}
          </p>
        )}
        {validation && (
          <p role="alert" className="text-[14px] text-expense">
            {validation}
          </p>
        )}
        {error && (
          <p role="alert" className="text-center text-sm text-expense">
            {error}
          </p>
        )}
        <Button type="submit" disabled={!parsed.ok || isBusy}>
          {isBusy ? 'Confirmando…' : 'Confirmar cuota'}
        </Button>
      </form>
    </BottomSheet>
  )
}
