import type { TaxChoice } from './referencePriceForm'
import type { PriceCheckStatus, PriceOrigin, ReferenceCurrency, ReferencePriceRow } from './types'

/**
 * An enabled source unreadable for this many runs in a row is flagged in the panel. Keep it equal to
 * `unreadableAlertRuns` in supabase/functions/refresh-subscription-prices/config.ts.
 */
export const UNREADABLE_ALERT_RUNS = 3

/** Pesos as "$19.999" and dollars as "USD 20"; "—" when there is no amount. */
export function formatReferenceAmount(value: number | null, currency: ReferenceCurrency): string {
  if (value === null) return '—'
  const text = value.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
  return currency === 'USD' ? `USD ${text}` : `$${text}`
}

/** "+60,5%" / "-12%". */
export function formatChangePct(pct: number): string {
  const text = Math.abs(pct).toLocaleString('es-AR', { maximumFractionDigits: 2 })
  return `${pct < 0 ? '-' : '+'}${text}%`
}

/** A held change: the automatic check found a price the safety brake did not apply. */
export function isHeld(row: ReferencePriceRow): boolean {
  return row.proposed_at !== null
}

export interface HeldChange {
  key: string
  serviceId: string
  plan: string | null
  text: string
}

/** "Netflix Premium: de $19.999 a $40.000 (+100,01%)". Null when nothing is held. */
export function describeHeldChange(row: ReferencePriceRow, serviceName: string): HeldChange | null {
  if (!isHeld(row) || row.proposed_monthly_amount === null) return null
  const from = formatReferenceAmount(row.monthly_amount, row.currency)
  const to = formatReferenceAmount(row.proposed_monthly_amount, row.currency)
  const pct = row.proposed_change_pct === null ? '' : ` (${formatChangePct(row.proposed_change_pct)})`
  return {
    key: `${row.service_id}|${row.plan ?? ''}`,
    serviceId: row.service_id,
    plan: row.plan,
    text: `${[serviceName, row.plan].filter(Boolean).join(' ')}: de ${from} a ${to}${pct}`,
  }
}

const STATUS_TEXT: Record<PriceCheckStatus, string> = {
  ok: 'Verificado',
  unchanged: 'Sin cambios',
  unreadable: 'Sin verificar: no se pudo leer la página',
  error: 'Sin verificar: no se pudo leer la página',
  held: 'Cambio grande en espera',
}

/** Plain-words status. A pending held change wins; a row never checked by the job is "Verificado" (by hand). */
export function priceStatusText(row: ReferencePriceRow): string {
  if (isHeld(row)) return STATUS_TEXT.held
  return row.last_check_status ? STATUS_TEXT[row.last_check_status] : STATUS_TEXT.ok
}

export function taxText(taxIncluded: boolean | null): string {
  return taxIncluded === true ? 'Con impuestos' : taxIncluded === false ? 'Sin impuestos' : 'No se sabe'
}

export function originText(origin: PriceOrigin): string {
  return origin === 'auto' ? 'Automático' : 'Manual'
}

export function taxChoiceOf(taxIncluded: boolean | null): TaxChoice {
  return taxIncluded === true ? 'yes' : taxIncluded === false ? 'no' : ''
}
