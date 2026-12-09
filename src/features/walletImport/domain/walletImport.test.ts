import {
  PRODUCTION_APP_ORIGIN,
  formatWalletDate,
  movementPath,
  outcomeLabel,
  parseWalletImports,
  parseWalletStatus,
  walletErrorMessage,
  walletIngestUrl,
} from './walletImport'

describe('walletImport domain', () => {
  it('builds the Shortcut URL from the Supabase project URL', () => {
    expect(walletIngestUrl('https://abc.supabase.co')).toBe('https://abc.supabase.co/functions/v1/wallet-ingest')
    expect(walletIngestUrl('https://abc.supabase.co/')).toBe('https://abc.supabase.co/functions/v1/wallet-ingest')
  })

  it('shows the short address only on the production site, and the permanent direct URL anywhere else', () => {
    const direct = 'https://abc.supabase.co/functions/v1/wallet-ingest'
    expect(walletIngestUrl('https://abc.supabase.co', PRODUCTION_APP_ORIGIN)).toBe('https://ij-moni.netlify.app/pay')
    expect(walletIngestUrl('https://abc.supabase.co', `${PRODUCTION_APP_ORIGIN}/`)).toBe('https://ij-moni.netlify.app/pay')
    // Dev server, a Netlify deploy preview (it disappears), a look-alike host and the native shell never get the proxy.
    expect(walletIngestUrl('https://abc.supabase.co', 'http://localhost:3000')).toBe(direct)
    expect(walletIngestUrl('https://abc.supabase.co', 'https://deploy-preview-12--ij-moni.netlify.app')).toBe(direct)
    expect(walletIngestUrl('https://abc.supabase.co', 'https://ij-moni.netlify.app.evil.example')).toBe(direct)
    expect(walletIngestUrl('https://abc.supabase.co', 'capacitor://localhost')).toBe(direct)
  })

  it('parses the status and defaults anything missing', () => {
    expect(
      parseWalletStatus({
        enabled: true,
        plus: true,
        created_at: '2026-12-01T12:00:00Z',
        last_used_at: null,
        default_account_id: 'a1',
        imported_30d: 4,
      }),
    ).toEqual({
      enabled: true,
      plus: true,
      createdAt: '2026-12-01T12:00:00Z',
      lastUsedAt: null,
      defaultAccountId: 'a1',
      imported30d: 4,
    })
    expect(parseWalletStatus(null)).toEqual({
      enabled: false,
      plus: false,
      createdAt: null,
      lastUsedAt: null,
      defaultAccountId: null,
      imported30d: 0,
    })
  })

  it('keeps well-formed import rows and converts the amount to cents', () => {
    const rows = parseWalletImports([
      {
        id: 'w1',
        transaction_id: 't1',
        amount: 1234.5,
        merchant: 'Café',
        card: 'Visa',
        outcome: 'posted',
        reason: null,
        received_at: '2026-12-01T12:00:00Z',
      },
      { id: 'w2', outcome: 'something_new', received_at: '2026-12-01T12:00:00Z' },
      { id: 'w3', outcome: 'rejected', amount: 'abc', received_at: '2026-12-01T12:00:00Z', reason: 'importe inválido' },
    ])
    expect(rows.map((r) => r.id)).toEqual(['w1', 'w3'])
    expect(rows[0]?.cents).toBe(123450)
    expect(rows[1]?.cents).toBeNull()
  })

  it('labels each outcome in Spanish', () => {
    expect(outcomeLabel({ outcome: 'posted', reason: null })).toBe('Registrado')
    expect(outcomeLabel({ outcome: 'duplicate', reason: null })).toBe('Repetido')
    expect(outcomeLabel({ outcome: 'skipped_mp', reason: null })).toBe('Ya estaba por Mercado Pago')
    expect(outcomeLabel({ outcome: 'rejected', reason: 'importe inválido' })).toBe('Rechazado: importe inválido')
    expect(outcomeLabel({ outcome: 'rejected', reason: null })).toBe('Rechazado')
    expect(outcomeLabel({ outcome: 'skipped_mp', reason: 'mp_card' })).toBe('Lo trae Mercado Pago')
    expect(outcomeLabel({ outcome: 'rejected', reason: 'mp_card' })).toBe('Lo trae Mercado Pago')
  })

  it('links a registered payment to its movement', () => {
    expect(movementPath('t1')).toBe('/actividad?mov=t1')
  })

  it('formats dates in Argentina time', () => {
    expect(formatWalletDate('2026-12-01T15:05:00Z')).toBe('01/12/2026 12:05')
    expect(formatWalletDate(null)).toBeNull()
    expect(formatWalletDate('nope')).toBeNull()
  })

  it('maps the wallet RPC errors to Spanish', () => {
    expect(walletErrorMessage({ message: 'plus_required' })).toMatch(/Moni Plus/)
    expect(walletErrorMessage({ message: 'wallet_not_enabled' })).toMatch(/activá Apple Pay/)
    expect(walletErrorMessage({ message: 'account_not_found' })).toMatch(/ya no existe/)
    expect(walletErrorMessage({ message: 'account_archived' })).toMatch(/archivada/)
    expect(walletErrorMessage(new Error('boom'))).toBeTruthy()
  })
})
