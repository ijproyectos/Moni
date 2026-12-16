import { z } from 'zod'
import { REFERENCE_PRICES, referencePrice } from './referencePrices'
import type { SubscriptionPeriod } from './subscription'

// Reference prices maintained by the owner in public.subscription_reference_prices (admin panel). The bundled
// REFERENCE_PRICES are only the fallback for a missing row, an offline device or a failed fetch.

const rowSchema = z.object({
  service_id: z.string().min(1),
  plan: z.string().nullable(),
  currency: z.enum(['ARS', 'USD']),
  monthly_amount: z.number().positive().nullable(),
  yearly_amount: z.number().positive().nullable(),
  source_url: z.string().min(1),
  checked_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // true = the price includes taxes, false = it does not, null / missing = unknown.
  tax_included: z.boolean().nullable().optional(),
})

export type PriceCurrency = 'ARS' | 'USD'

export interface ReferencePriceRow {
  serviceId: string
  /** null = the service has no plans. */
  plan: string | null
  currency: PriceCurrency
  monthlyAmount: number | null
  yearlyAmount: number | null
  sourceUrl: string
  /** ISO date (YYYY-MM-DD) the owner verified the price. */
  checkedOn: string
  /** true = taxes included, false = not included, null = unknown. */
  taxIncluded: boolean | null
}

export interface ResolvedPrice {
  currency: PriceCurrency
  /** Major units (pesos or dollars) for the requested billing period. */
  amount: number
  sourceUrl: string
  checkedOn: string
  /** null = unknown (always the case for the bundled USD fallback). */
  taxIncluded: boolean | null
}

/** Validates what the table returns. Anything that is not an array throws; a malformed row is dropped. */
export function parseReferencePriceRows(raw: unknown): ReferencePriceRow[] {
  const list = z.array(z.unknown()).parse(raw)
  const rows: ReferencePriceRow[] = []
  for (const item of list) {
    const parsed = rowSchema.safeParse(item)
    if (!parsed.success) continue
    const r = parsed.data
    if (r.monthly_amount === null && r.yearly_amount === null) continue
    rows.push({
      serviceId: r.service_id,
      plan: r.plan,
      currency: r.currency,
      monthlyAmount: r.monthly_amount,
      yearlyAmount: r.yearly_amount,
      sourceUrl: r.source_url,
      checkedOn: r.checked_on,
      taxIncluded: r.tax_included ?? null,
    })
  }
  return rows
}

/**
 * Price for service + plan + period. A table row wins; without a row for that service and plan the bundled
 * USD price is used. A row without an amount for the period (e.g. no yearly price) yields nothing: the yearly
 * amount is never derived from the monthly one.
 */
export function resolveReferencePrice(
  rows: readonly ReferencePriceRow[] | undefined,
  serviceId: string,
  plan: string,
  period: SubscriptionPeriod,
): ResolvedPrice | undefined {
  // Reference prices exist for monthly and yearly billing only: a weekly price is never derived from them.
  if (period === 'weekly') return undefined
  const wanted = plan.trim()
  const row = rows?.find((r) => r.serviceId === serviceId && (r.plan ?? '') === wanted)
  if (row) {
    const amount = period === 'monthly' ? row.monthlyAmount : row.yearlyAmount
    return amount === null
      ? undefined
      : {
          currency: row.currency,
          amount,
          sourceUrl: row.sourceUrl,
          checkedOn: row.checkedOn,
          taxIncluded: row.taxIncluded,
        }
  }
  const bundled = referencePrice(serviceId, wanted, period)
  return bundled
    ? {
        currency: 'USD',
        amount: bundled.usd,
        sourceUrl: bundled.sourceUrl,
        checkedOn: bundled.checkedOn,
        taxIncluded: null,
      }
    : undefined
}

/** True when any plan of the service has a reference price (table or bundled). */
export function hasAnyReferencePrice(
  rows: readonly ReferencePriceRow[] | undefined,
  serviceId: string,
): boolean {
  return (
    Boolean(rows?.some((r) => r.serviceId === serviceId)) ||
    REFERENCE_PRICES.some((p) => p.serviceId === serviceId)
  )
}

/** True when some price of the service is in USD, i.e. the dollar rate may be needed. */
export function mayNeedDollarRate(
  rows: readonly ReferencePriceRow[] | undefined,
  serviceId: string,
): boolean {
  return (
    Boolean(rows?.some((r) => r.serviceId === serviceId && r.currency === 'USD')) ||
    REFERENCE_PRICES.some((p) => p.serviceId === serviceId)
  )
}
