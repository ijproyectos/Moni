import { describe, expect, it } from 'vitest'
import {
  DERIVED_BALANCE_CAPTION,
  REVIEW_BALANCE_CHIP,
  describeBalance,
  isMercadoPagoWallet,
} from './balanceDisplay'
import { makeAccount } from './testing'

describe('describeBalance', () => {
  it('labels cash and bank amounts as derived', () => {
    for (const kind of ['cash', 'bank'] as const) {
      const d = describeBalance(makeAccount({ kind, balanceCents: 100 }))
      expect(d.hidden).toBe(false)
      expect(d.derived).toBe(true)
      expect(d.caption).toBe(DERIVED_BALANCE_CAPTION)
      expect(d.review).toBe(false)
      expect(d.chip).toBeNull()
      expect(d.notice).toBeNull()
    }
  })

  it('leaves credit cards untouched', () => {
    const d = describeBalance(makeAccount({ kind: 'credit_card', balanceCents: -500 }))
    expect(d).toEqual({ hidden: false, derived: false, caption: null, review: false, chip: null, notice: null })
  })

  it('flags a negative cash balance', () => {
    const d = describeBalance(makeAccount({ kind: 'cash', balanceCents: -1 }))
    expect(d.review).toBe(true)
    expect(d.chip).toBe(REVIEW_BALANCE_CHIP)
    expect(d.notice).toContain('Si el saldo real es otro, ajustalo.')
  })

  it('uses neutral wording for a negative bank balance', () => {
    const d = describeBalance(makeAccount({ kind: 'bank', name: 'Santander', balanceCents: -1 }))
    expect(d.review).toBe(true)
    expect(d.notice).toContain('Si no es un descubierto, ajustalo.')
  })

  it('does not warn on zero', () => {
    expect(describeBalance(makeAccount({ balanceCents: 0 })).review).toBe(false)
  })

  it('shows wallets like any derived balance (Según tus movimientos), warning when negative', () => {
    const ok = describeBalance(makeAccount({ kind: 'wallet', name: 'Mercado Pago', balanceCents: 5 }))
    expect(ok).toMatchObject({ hidden: false, derived: true, caption: 'Según tus movimientos', review: false })
    const neg = describeBalance(makeAccount({ kind: 'wallet', name: 'Ualá', balanceCents: -5 }))
    expect(neg).toMatchObject({ hidden: false, review: true, chip: 'Revisá este saldo' })
  })

  it('recognizes the wallet by brand, not by loose name', () => {
    expect(isMercadoPagoWallet({ kind: 'wallet', name: '  mercado pago ' })).toBe(true)
    expect(isMercadoPagoWallet({ kind: 'wallet', name: 'Mi billetera' })).toBe(false)
  })
})
