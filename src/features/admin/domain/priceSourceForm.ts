import type { ReferenceCurrency } from './types'

export interface PriceSourceFormValues {
  serviceId: string
  sourceUrl: string
  currency: ReferenceCurrency
  enabled: boolean
}

export interface PriceSourcePayload {
  serviceId: string
  sourceUrl: string
  expectedCurrency: ReferenceCurrency
  enabled: boolean
}

export type PriceSourceFormErrors = Partial<Record<'serviceId' | 'sourceUrl', string>>

/** Validates the "official page" form of the automatic price refresh. */
export function validatePriceSourceForm(
  values: PriceSourceFormValues,
): { ok: true; value: PriceSourcePayload } | { ok: false; errors: PriceSourceFormErrors } {
  const errors: PriceSourceFormErrors = {}
  if (!/^[a-z0-9_-]{1,40}$/.test(values.serviceId)) errors.serviceId = 'Elegí un servicio.'
  const sourceUrl = values.sourceUrl.trim()
  if (!/^https:\/\/[^\s]+$/.test(sourceUrl) || sourceUrl.length > 500)
    errors.sourceUrl = 'La página tiene que ser un enlace que empiece con https://.'
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      serviceId: values.serviceId,
      sourceUrl,
      expectedCurrency: values.currency,
      enabled: values.enabled,
    },
  }
}
