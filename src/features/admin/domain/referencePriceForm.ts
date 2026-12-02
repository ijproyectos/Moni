import type { ReferenceCurrency } from './types'

/** '' = the tax treatment is unknown. */
export type TaxChoice = '' | 'yes' | 'no'

export interface ReferencePriceFormValues {
  serviceId: string
  /** Empty = the service has no plan. */
  plan: string
  currency: ReferenceCurrency
  monthly: string
  yearly: string
  sourceUrl: string
  checkedOn: string
  taxIncluded: TaxChoice
}

export interface ReferencePricePayload {
  serviceId: string
  plan: string | null
  currency: ReferenceCurrency
  monthlyAmount: number | null
  yearlyAmount: number | null
  sourceUrl: string
  checkedOn: string
  /** true = taxes included, false = not included, null = unknown. */
  taxIncluded: boolean | null
}

export type ReferencePriceFormErrors = Partial<
  Record<'serviceId' | 'plan' | 'amount' | 'sourceUrl' | 'checkedOn', string>
>

const AMOUNT_MAX = 999_999_999_999

/** "17999,50" or "17999.50" to a positive number with at most two decimals; empty = none; NaN = invalid. */
export function parseAmountField(text: string): number | null {
  const value = text.trim()
  if (value === '') return null
  if (!/^\d+([.,]\d{1,2})?$/.test(value)) return Number.NaN
  const amount = Number(value.replace(',', '.'))
  return amount > 0 && amount <= AMOUNT_MAX ? amount : Number.NaN
}

function isRealIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Validates the admin form. Returns either the payload for the function or the Spanish error per field. */
export function validateReferencePriceForm(
  values: ReferencePriceFormValues,
): { ok: true; value: ReferencePricePayload } | { ok: false; errors: ReferencePriceFormErrors } {
  const errors: ReferencePriceFormErrors = {}
  if (!/^[a-z0-9_-]{1,40}$/.test(values.serviceId)) errors.serviceId = 'Elegí un servicio.'
  const plan = values.plan.trim()
  if (plan.length > 40) errors.plan = 'El plan puede tener hasta 40 caracteres.'
  const monthly = parseAmountField(values.monthly)
  const yearly = parseAmountField(values.yearly)
  if (Number.isNaN(monthly) || Number.isNaN(yearly))
    errors.amount = 'Los montos deben ser mayores a cero, con hasta dos decimales.'
  else if (monthly === null && yearly === null)
    errors.amount = 'Cargá al menos un monto: mensual o anual.'
  const sourceUrl = values.sourceUrl.trim()
  if (!/^https:\/\/[^\s]+$/.test(sourceUrl) || sourceUrl.length > 500)
    errors.sourceUrl = 'La fuente tiene que ser un enlace que empiece con https://.'
  if (!isRealIsoDate(values.checkedOn))
    errors.checkedOn = 'Elegí la fecha en que verificaste el precio.'
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      serviceId: values.serviceId,
      plan: plan === '' ? null : plan,
      currency: values.currency,
      monthlyAmount: monthly,
      yearlyAmount: yearly,
      sourceUrl,
      checkedOn: values.checkedOn,
      taxIncluded: values.taxIncluded === 'yes' ? true : values.taxIncluded === 'no' ? false : null,
    },
  }
}

/** Whole days between the check date and today (both ISO dates). */
export function daysSinceChecked(checkedOn: string, today: string): number {
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${checkedOn}T00:00:00Z`)
  return Math.max(0, Math.round(ms / 86_400_000))
}

/** A price not checked for this many days is flagged as stale in the panel. */
export const STALE_PRICE_DAYS = 60
