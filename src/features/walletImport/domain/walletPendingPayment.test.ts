import { parseWalletPendingPayments } from './walletPendingPayment'

const row = { id: 'p1', amount: 1200.5, merchant: 'Netflix', card: 'Cocos', received_at: '2026-12-08T15:00:00Z' }

describe('parseWalletPendingPayments', () => {
  it('maps a row to cents', () => {
    expect(parseWalletPendingPayments([row])).toEqual([
      { id: 'p1', amountCents: 120_050, merchant: 'Netflix', card: 'Cocos', receivedAt: '2026-12-08T15:00:00Z' },
    ])
  })

  it('accepts a numeric string amount and no card', () => {
    expect(parseWalletPendingPayments([{ ...row, amount: '800.00', card: null }])).toMatchObject([
      { amountCents: 80_000, card: null },
    ])
    expect(parseWalletPendingPayments([{ ...row, card: '   ' }])).toMatchObject([{ card: null }])
  })

  it.each([
    [{ ...row, amount: 0 }],
    [{ ...row, amount: 'x' }],
    [{ ...row, amount: null }],
    [{ ...row, merchant: '' }],
    [{ ...row, id: '' }],
    [{ ...row, received_at: undefined }],
    [null],
  ])('drops a malformed row %#', (bad) => {
    expect(parseWalletPendingPayments([bad])).toEqual([])
  })

  it('returns nothing for a non-array', () => {
    expect(parseWalletPendingPayments(null)).toEqual([])
  })
})
