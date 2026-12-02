import { describe, expect, it } from 'vitest'
import { validatePriceSourceForm } from './priceSourceForm'
import { validateReferencePriceForm, type ReferencePriceFormValues } from './referencePriceForm'
import {
  describeHeldChange,
  formatChangePct,
  formatReferenceAmount,
  originText,
  priceStatusText,
  taxChoiceOf,
  taxText,
} from './referencePriceStatus'
import type { ReferencePriceRow } from './types'

const row = (over: Partial<ReferencePriceRow> = {}): ReferencePriceRow => ({
  service_id: 'netflix',
  plan: 'Premium',
  currency: 'ARS',
  monthly_amount: 19999,
  yearly_amount: null,
  source_url: 'https://help.netflix.com/es/node/24926/ar',
  checked_on: '2026-12-01',
  updated_at: '2026-12-01T12:00:00Z',
  updated_by: null,
  tax_included: false,
  origin: 'auto',
  last_checked_at: '2026-12-01T12:00:00Z',
  last_check_status: 'ok',
  proposed_monthly_amount: null,
  proposed_yearly_amount: null,
  proposed_at: null,
  proposed_change_pct: null,
  ...over,
})

describe('tax choice in the form payload', () => {
  const valid: ReferencePriceFormValues = {
    serviceId: 'netflix',
    plan: 'Premium',
    currency: 'ARS',
    monthly: '19999',
    yearly: '',
    sourceUrl: 'https://help.netflix.com/es/node/24926/ar',
    checkedOn: '2026-12-01',
    taxIncluded: '',
  }

  it('maps yes / no / unknown', () => {
    const tax = (taxIncluded: ReferencePriceFormValues['taxIncluded']) => {
      const result = validateReferencePriceForm({ ...valid, taxIncluded })
      return result.ok ? result.value.taxIncluded : 'invalid'
    }
    expect(tax('yes')).toBe(true)
    expect(tax('no')).toBe(false)
    expect(tax('')).toBeNull()
    expect(taxChoiceOf(true)).toBe('yes')
    expect(taxChoiceOf(false)).toBe('no')
    expect(taxChoiceOf(null)).toBe('')
  })
})

describe('plain-words labels', () => {
  it('describes the status of a row', () => {
    expect(priceStatusText(row())).toBe('Verificado')
    expect(priceStatusText(row({ last_check_status: null, origin: 'manual' }))).toBe('Verificado')
    expect(priceStatusText(row({ last_check_status: 'unchanged' }))).toBe('Sin cambios')
    expect(priceStatusText(row({ last_check_status: 'unreadable' }))).toBe('Sin verificar: no se pudo leer la página')
    expect(priceStatusText(row({ last_check_status: 'error' }))).toBe('Sin verificar: no se pudo leer la página')
    expect(priceStatusText(row({ last_check_status: 'held' }))).toBe('Cambio grande en espera')
  })

  it('a pending held change wins over a later unreadable check', () => {
    const held = row({
      last_check_status: 'unreadable',
      proposed_at: '2026-12-16T07:00:00Z',
      proposed_monthly_amount: 40000,
    })
    expect(priceStatusText(held)).toBe('Cambio grande en espera')
  })

  it('describes tax and origin', () => {
    expect(taxText(true)).toBe('Con impuestos')
    expect(taxText(false)).toBe('Sin impuestos')
    expect(taxText(null)).toBe('No se sabe')
    expect(originText('auto')).toBe('Automático')
    expect(originText('manual')).toBe('Manual')
  })
})

describe('held change text', () => {
  it('reads "de $A a $B (+N%)" with the service name', () => {
    const held = row({ proposed_at: '2026-12-16T07:00:00Z', proposed_monthly_amount: 40000, proposed_change_pct: 100.01 })
    expect(describeHeldChange(held, 'Netflix')).toMatchObject({
      key: 'netflix|Premium',
      text: 'Netflix Premium: de $19.999 a $40.000 (+100,01%)',
    })
  })

  it('shows a decrease and a service without a plan', () => {
    const held = row({ plan: null, proposed_at: 'x', proposed_monthly_amount: 5000, proposed_change_pct: -75 })
    expect(describeHeldChange(held, 'Netflix')?.text).toBe('Netflix: de $19.999 a $5.000 (-75%)')
  })

  it('is null when nothing is held', () => {
    expect(describeHeldChange(row(), 'Netflix')).toBeNull()
  })

  it('formats amounts and percents', () => {
    expect(formatReferenceAmount(null, 'ARS')).toBe('—')
    expect(formatReferenceAmount(20, 'USD')).toBe('USD 20')
    expect(formatChangePct(60.5)).toBe('+60,5%')
  })
})

describe('validatePriceSourceForm', () => {
  const source = {
    serviceId: 'netflix',
    sourceUrl: ' https://help.netflix.com/es/node/24926/ar ',
    currency: 'ARS' as const,
    enabled: true,
  }

  it('builds the payload', () => {
    expect(validatePriceSourceForm(source)).toEqual({
      ok: true,
      value: {
        serviceId: 'netflix',
        sourceUrl: 'https://help.netflix.com/es/node/24926/ar',
        expectedCurrency: 'ARS',
        enabled: true,
      },
    })
  })

  it('rejects a missing service and a non-https page', () => {
    expect(validatePriceSourceForm({ ...source, serviceId: '' })).toMatchObject({
      ok: false,
      errors: { serviceId: expect.any(String) },
    })
    expect(validatePriceSourceForm({ ...source, sourceUrl: 'http://x.com' })).toMatchObject({
      ok: false,
      errors: { sourceUrl: expect.any(String) },
    })
  })
})
