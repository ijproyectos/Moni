import { formatForeign, parseWalletFxChoices } from './walletFxChoice'

const row = {
  id: 'ch1',
  transaction_id: 'tx1',
  merchant: 'Padaria',
  original_currency: 'BRL',
  original_amount: 42.5,
  usd_amount: '8.50',
  fx_rate_ars_per_usd: '1500.0000',
  ars_amount: 12750,
  status: 'pending',
  created_at: '2026-12-08T15:00:00Z',
}

describe('parseWalletFxChoices', () => {
  it('maps a pending row to cents', () => {
    expect(parseWalletFxChoices([row])).toEqual([
      {
        id: 'ch1',
        transactionId: 'tx1',
        merchant: 'Padaria',
        currency: 'BRL',
        originalCents: 4250,
        usdCents: 850,
        rate: 1500,
        arsCents: 1_275_000,
        createdAt: '2026-12-08T15:00:00Z',
      },
    ])
  })

  it.each([
    [{ ...row, status: 'resolved' }],
    [{ ...row, original_currency: 'CLP' }],
    [{ ...row, usd_amount: 0 }],
    [{ ...row, fx_rate_ars_per_usd: 'x' }],
    [{ ...row, merchant: '' }],
    [null],
  ])('drops a malformed row %#', (bad) => {
    expect(parseWalletFxChoices([bad])).toEqual([])
  })

  it('returns nothing for a non-array', () => {
    expect(parseWalletFxChoices(null)).toEqual([])
  })
})

describe('formatForeign', () => {
  it('uses the same symbols as the movement note', () => {
    expect(formatForeign('BRL', 4250)).toBe('R$ 42,50')
    expect(formatForeign('EUR', 1200)).toBe('€ 12')
    expect(formatForeign('GBP', 320)).toBe('£ 3,20')
    expect(formatForeign('USD', 123456)).toBe('US$ 1.234,56')
  })
})
