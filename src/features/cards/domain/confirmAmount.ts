import { parseAmountInput } from '@/shared/lib/amountInput'
import type { Cents } from '@/shared/lib/money'

/** Same bound as the database (`confirm_installment`): the amount is below 1.000.000.000.000. */
export const INSTALLMENT_AMOUNT_LIMIT_CENTS: Cents = 1_000_000_000_000 * 100

export type ConfirmAmountResult = { ok: true; cents: Cents } | { ok: false; message: string }

/**
 * Validates the amount typed when confirming an installment: greater than zero, at most 2 decimals, below the database
 * bound. The text is es-AR style ("1.234,50").
 */
export function parseConfirmAmount(text: string): ConfirmAmountResult {
  if (text.trim() === '') return { ok: false, message: 'Ingresá el monto de la cuota.' }
  const cents = parseAmountInput(text)
  if (cents === null) {
    return { ok: false, message: 'Ingresá un monto válido, con hasta 2 decimales.' }
  }
  if (cents <= 0) return { ok: false, message: 'El monto tiene que ser mayor a cero.' }
  if (cents >= INSTALLMENT_AMOUNT_LIMIT_CENTS) return { ok: false, message: 'El monto es demasiado grande.' }
  return { ok: true, cents }
}
