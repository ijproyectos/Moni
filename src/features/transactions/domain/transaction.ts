import { z } from 'zod'
import { parseAmountInput } from '@/shared/lib/amountInput'
import type { RowStatus, TransactionKind, TransactionStatus } from '@/shared/lib/database.types'
import type { Cents } from '@/shared/lib/money'
import { isIsoDate, type IsoDate } from '@/shared/lib/month'
import { matchMerchantBrand, type BrandId } from '@/shared/lib/merchantBrands'

/** Kinds the user can create in the app. The rest belong to shared expenses. */
export type EntryKind = 'expense' | 'income'

export interface Transaction {
  id: string
  /** null only for an expense paid straight from savings (it touches no account). */
  accountId: string | null
  categoryId: string | null
  kind: TransactionKind
  amountCents: Cents
  occurredOn: IsoDate
  note: string | null
  status: TransactionStatus
  voidedAt: string | null
  sharedExpenseId: string | null
  /** Group the movement belongs to (shared expense paid, or settlement in/out); null for personal movements. */
  groupId?: string | null
  /** Expense with people without an account that this payment belongs to. */
  guestExpenseId?: string | null
  /** Statement of a card charge (its closing date); null for anything else. */
  statementClosingOn: IsoDate | null
  /** Installment of a purchase in cuotas: plan, number and total. All null for ordinary movements. */
  installmentPlanId: string | null
  installmentNumber: number | null
  installmentsTotal: number | null
  /** Amount originally registered for an installment whose amount was corrected when it was confirmed; null otherwise. */
  plannedAmountCents?: Cents | null
  /** Personal trip this expense belongs to (null for anything else). */
  tripId?: string | null
  /** Category inside the trip (predefined key or custom category id) and the booking this expense is a payment of. */
  tripCategory?: string | null
  bookingId?: string | null
  /** 'savings' when it was paid from savings (the movement says so). */
  funding?: 'savings' | null
  /** Amount in USD when it was loaded in dollars (`amountCents` is its peso equivalent). */
  originalAmountCents?: Cents | null
  originalCurrency?: string | null
  /** Dólar tarjeta (ARS per USD) used to convert `originalAmountCents`; stored with the movement, never recalculated. */
  fxRate?: number | null
  /** Value in the trip's currency and the rate used, fixed when it was registered (never recalculated). */
  tripAmountCents?: Cents | null
  tripFxRate?: number | null
  createdAt: string
}

export interface Transfer {
  id: string
  fromAccountId: string
  toAccountId: string
  amountCents: Cents
  occurredOn: IsoDate
  note: string | null
  status: RowStatus
  voidedAt: string | null
  createdAt: string
}

const amountField = z.string().transform((value, ctx) => {
  const cents = parseAmountInput(value)
  if (cents === null || cents <= 0) {
    ctx.addIssue({ code: 'custom', message: 'Ingresá un monto mayor a cero.' })
    return z.NEVER
  }
  return cents
})

const dateField = z.string().refine(isIsoDate, 'Elegí una fecha válida.')

const noteField = z
  .string()
  .trim()
  .max(200, 'El nombre puede tener hasta 200 caracteres.')
  .optional()
  .transform((value) => (value ? value : null))

/** Paid straight from savings: it has no account, and its amount is tied to the withdrawal, so only its name can change. */
export function isSavingsFunded(tx: Pick<Transaction, 'funding'>): boolean {
  return tx.funding === 'savings'
}

/** A movement loaded in dollars keeps its original: USD cents, the currency and the rate. All three or none. */
export function hasUsdOriginal(
  tx: Pick<Transaction, 'originalAmountCents' | 'originalCurrency' | 'fxRate'>,
): boolean {
  return (
    tx.originalCurrency === 'USD' &&
    typeof tx.originalAmountCents === 'number' &&
    tx.originalAmountCents > 0 &&
    typeof tx.fxRate === 'number' &&
    tx.fxRate > 0
  )
}

export const transactionFormSchema = z
  .object({
    kind: z.enum(['expense', 'income']),
    accountId: z.string().uuid('Elegí una cuenta.'),
    categoryId: z.string().uuid('Elegí una categoría.'),
    /** Pesos (the ledger currency). With USD it is the peso equivalent of `originalAmountCents` at `fxRate`. */
    amount: amountField,
    occurredOn: dateField,
    note: noteField,
    /** Absent = pesos. With 'USD' the original fields below are mandatory. */
    currency: z.enum(['ARS', 'USD']).optional(),
    fxRate: z.number().nullish(),
    originalAmountCents: z.number().nullish(),
  })
  .superRefine((v, ctx) => {
    const usd = v.currency === 'USD'
    const hasRate = v.fxRate != null
    const hasOriginal = v.originalAmountCents != null
    if (!usd) {
      if (hasRate || hasOriginal) {
        ctx.addIssue({ code: 'custom', path: ['currency'], message: 'Faltan datos de la moneda.' })
      }
      return
    }
    const { fxRate, originalAmountCents } = v
    if (fxRate == null || originalAmountCents == null) {
      ctx.addIssue({ code: 'custom', path: ['currency'], message: 'Faltan datos de la moneda.' })
      return
    }
    if (!(fxRate > 0)) {
      ctx.addIssue({ code: 'custom', path: ['fxRate'], message: 'La cotización tiene que ser mayor a cero.' })
    }
    if (!Number.isInteger(originalAmountCents) || originalAmountCents <= 0) {
      ctx.addIssue({ code: 'custom', path: ['originalAmountCents'], message: 'Ingresá un monto mayor a cero.' })
    }
  })

export type TransactionFormInput = z.input<typeof transactionFormSchema>
/** Parsed form: `amount` is integer cents and an empty note is `null`. */
export type TransactionFormValues = z.output<typeof transactionFormSchema>

export const transferFormSchema = z
  .object({
    fromAccountId: z.string().uuid('Elegí la cuenta de origen.'),
    toAccountId: z.string().uuid('Elegí la cuenta de destino.'),
    amount: amountField,
    occurredOn: dateField,
    note: noteField,
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    message: 'El origen y el destino deben ser cuentas distintas.',
    path: ['toAccountId'],
  })

export type TransferFormInput = z.input<typeof transferFormSchema>
export type TransferFormValues = z.output<typeof transferFormSchema>

/** Only posted expense/income feed statistics; transfers and shared-expense kinds never do. */
export function countsInStatistics(tx: Pick<Transaction, 'kind' | 'status'>): boolean {
  return tx.status === 'posted' && (tx.kind === 'expense' || tx.kind === 'income')
}

/**
 * How a movement counts in the totals that mirror the server summaries: posted expenses are expense and posted income is
 * income. Everything else is neither: transfers, adjustments, group kinds, scheduled/voided and money moved to savings
 * (`savings_out`/`savings_in`): saving is not spending and a savings withdrawal is never income. Savings are shown apart
 * ("Ahorrado") by `savedCents`.
 */
export function statisticsKind(tx: Pick<Transaction, 'kind' | 'status'>): EntryKind | null {
  if (tx.status !== 'posted') return null
  if (tx.kind === 'expense') return 'expense'
  if (tx.kind === 'income') return 'income'
  return null
}

/** Money moved to savings by the given movements (posted `savings_out`), for the "Ahorrado" figure. */
export function savedCents(transactions: readonly Pick<Transaction, 'kind' | 'status' | 'amountCents'>[]): Cents {
  let total = 0
  for (const tx of transactions) if (tx.status === 'posted' && tx.kind === 'savings_out') total += tx.amountCents
  return total
}

/** Income positive, expense negative (savings excluded); 0 for anything that is neither. */
export function signedAmount(tx: Transaction): Cents {
  const kind = statisticsKind(tx)
  if (kind === null) return 0
  return kind === 'income' ? tx.amountCents : -tx.amountCents
}

/** Kinds that put money into the account; every other kind takes it out. Same rule as `account_balances`. */
export function addsToBalance(kind: string): boolean {
  return (
    kind === 'income' ||
    kind === 'settlement_in' ||
    kind === 'adjustment_in' ||
    kind === 'opening_in' ||
    kind === 'savings_in'
  )
}

/** Money moved to / back from savings: managed only from Ahorros y metas, never edited or voided as a plain movement. */
export function isSavingsMove(kind: string): boolean {
  return kind === 'savings_out' || kind === 'savings_in'
}

/** Only plain expenses and incomes can wear the Mercado Pago avatar; adjustments, savings and group movements keep theirs. */
export function canShowMpAvatar(kind: string): boolean {
  return kind === 'expense' || kind === 'income'
}

/** Well-known brand named by a movement (its name, or the merchant text Mercado Pago gave it), only for kinds that can wear a logo. */
export function movementBrand(kind: string, note: string | null | undefined): BrandId | null {
  return canShowMpAvatar(kind) ? matchMerchantBrand(note ?? null) : null
}

/** Corrections of an account balance. They move the balance but are never income or expense. */
export function isAdjustment(kind: string): boolean {
  return kind === 'adjustment_in' || kind === 'adjustment_out'
}

/** The money an account started with ("Saldo inicial"): moves the balance, is neither income nor expense. */
export function isOpening(kind: string): boolean {
  return kind === 'opening_in'
}

/**
 * A later installment of a card plan that has not been confirmed yet (status 'scheduled'). It is not spent, not debt and
 * not part of any month total until it is confirmed. It is decided by the status only: a POSTED plan row dated in the
 * future (the current installment) is a real, confirmed charge and is NOT scheduled.
 */
export function isScheduled(tx: Pick<Transaction, 'status'>): boolean {
  return tx.status === 'scheduled'
}

/** A scheduled installment whose statement closing date has arrived: it can be confirmed now. */
export function isConfirmable(
  tx: Pick<Transaction, 'status' | 'statementClosingOn' | 'occurredOn'>,
  today: IsoDate,
): boolean {
  return isScheduled(tx) && (tx.statementClosingOn ?? tx.occurredOn) <= today
}

/** What a group or savings movement is, in words: told apart in Movimientos and Inicio. Both families are managed away from the plain edit/void flows. */
export function groupKindLabel(kind: string): string | null {
  if (kind === 'shared_payment') return 'Gasto grupal'
  if (kind === 'settlement_out') return 'Pago de deuda'
  if (kind === 'settlement_in') return 'Cobro de deuda'
  if (kind === 'savings_out') return 'Ahorro'
  if (kind === 'savings_in') return 'Retiro de ahorro'
  return null
}
