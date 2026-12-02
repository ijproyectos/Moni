import { describe, expect, it } from 'vitest'
import {
  daysSinceChecked,
  parseAmountField,
  validateReferencePriceForm,
  type ReferencePriceFormValues,
} from './referencePriceForm'

const valid: ReferencePriceFormValues = {
  serviceId: 'netflix',
  plan: 'Premium',
  currency: 'ARS',
  monthly: '17999,50',
  yearly: '',
  sourceUrl: 'https://www.netflix.com/ar/',
  checkedOn: '2026-12-01',
  taxIncluded: '',
}

describe('parseAmountField', () => {
  it('accepts comma or dot decimals and empty', () => {
    expect(parseAmountField('17999,50')).toBe(17999.5)
    expect(parseAmountField(' 20.5 ')).toBe(20.5)
    expect(parseAmountField('')).toBeNull()
  })
  it('rejects zero, negatives, three decimals and text', () => {
    for (const bad of ['0', '-5', '1,234', 'abc', '1.000,00'])
      expect(Number.isNaN(parseAmountField(bad)), bad).toBe(true)
  })
})

describe('validateReferencePriceForm', () => {
  it('builds the payload, mapping a blank plan to none', () => {
    expect(validateReferencePriceForm(valid)).toEqual({
      ok: true,
      value: {
        serviceId: 'netflix',
        plan: 'Premium',
        currency: 'ARS',
        monthlyAmount: 17999.5,
        yearlyAmount: null,
        sourceUrl: 'https://www.netflix.com/ar/',
        checkedOn: '2026-12-01',
        taxIncluded: null,
      },
    })
    const noPlan = validateReferencePriceForm({ ...valid, plan: '  ' })
    expect(noPlan.ok && noPlan.value.plan).toBeNull()
  })

  it('needs a service', () => {
    const result = validateReferencePriceForm({ ...valid, serviceId: '' })
    expect(!result.ok && result.errors.serviceId).toBeTruthy()
  })

  it('needs at least one amount, and both must be valid', () => {
    const none = validateReferencePriceForm({ ...valid, monthly: '', yearly: '' })
    expect(!none.ok && none.errors.amount).toMatch(/al menos un monto/)
    const bad = validateReferencePriceForm({ ...valid, yearly: '-1' })
    expect(!bad.ok && bad.errors.amount).toMatch(/mayores a cero/)
    expect(validateReferencePriceForm({ ...valid, monthly: '', yearly: '190000' }).ok).toBe(true)
  })

  it('requires an https source', () => {
    for (const sourceUrl of ['http://x.com', 'netflix.com', 'https://a b.com', ''])
      expect(validateReferencePriceForm({ ...valid, sourceUrl }).ok, sourceUrl).toBe(false)
  })

  it('requires a real calendar date', () => {
    for (const checkedOn of ['', '2026-02-30', '12/11/2026'])
      expect(validateReferencePriceForm({ ...valid, checkedOn }).ok, checkedOn).toBe(false)
  })

  it('limits the plan to 40 characters', () => {
    expect(validateReferencePriceForm({ ...valid, plan: 'x'.repeat(41) }).ok).toBe(false)
  })
})

describe('daysSinceChecked', () => {
  it('counts whole days', () => {
    expect(daysSinceChecked('2026-10-30', '2026-12-01')).toBe(32)
    expect(daysSinceChecked('2026-12-01', '2026-12-01')).toBe(0)
  })
})
