import { describe, expect, it, vi } from 'vitest'
import {
  formatArs,
  handleWalletIngest,
  type IngestArgs,
  type IngestDeps,
  MAX_BODY_BYTES,
  MESSAGES,
  parseAmount,
  pendingAccountMessage,
  sanitizeText,
  sha256Hex,
} from './lib.ts'

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012-_9'
const URL = 'https://example.supabase.co/functions/v1/wallet-ingest'

describe('parseAmount', () => {
  it.each([
    [1234.56, 1234.56],
    [100, 100],
    [12.3, 12.3],
    ['$ 1.234,56', 1234.56],
    ['$1,234.56', 1234.56],
    ['ARS 1234,5', 1234.5],
    ['ARS 1.234,56', 1234.56],
    ['$ 1.234', 1234],
    ['1 234,56', 1234.56],
    ['1.234', 1234],
    ['1234.56', 1234.56],
    ['1234.5', 1234.5],
    ['12,5', 12.5],
    ['0,99', 0.99],
    ['1,234', 1234],
    ['1.234.567,89', 1234567.89],
    ['1,234,567.89', 1234567.89],
    ['1.234.567', 1234567],
    ['AR$ 2.500', 2500],
    ['2.500 $', 2500],
    ['  750  ', 750],
    ['AR 1.500', 1500],
  ])('parses %j as %d', (raw, expected) => {
    expect(parseAmount(raw)).toEqual({ ok: true, amount: expected })
  })

  it.each([
    [0],
    [-5],
    ['-1.234,56'],
    ['−50'],
    ['(50)'],
    ['0'],
    ['0,00'],
    ['$ 0,001'],
    ['1,2345'],
    ['12.34.5'],
    ['1.23,45'],
    ['1,234,56'],
    [''],
    ['   '],
    [null],
    [undefined],
    [{}],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [1_000_000_000],
    ['1.000.000.000'],
  ])('rejects %j as missing_data', (raw) => {
    expect(parseAmount(raw)).toEqual({ ok: false, reason: 'missing_data' })
  })

  it.each([['USD 10'], ['US$ 10,50'], ['U$S 100'], ['10 USD'], ['€ 12,00'], ['12 EUR'], ['u$s 5'], ['R$ 10'], ['CLP 5.000'], ['10 GBP'], ['¥ 100'], ['₿ 1'], ['1.234,56 pesos uy']])(
    'rejects %j as unsupported_currency',
    (raw) => {
      expect(parseAmount(raw)).toEqual({ ok: false, reason: 'unsupported_currency' })
    },
  )
})

describe('sanitizeText', () => {
  it('trims, collapses whitespace and removes control characters', () => {
    expect(sanitizeText('  Café\u0000  Martínez\n\t ')).toBe('Café Martínez')
    expect(sanitizeText('Kiosco‮evil​')).toBe('Kiosco evil')
  })
  it('caps at 80 characters without splitting surrogate pairs', () => {
    expect(sanitizeText('a'.repeat(200))).toHaveLength(80)
    expect(Array.from(sanitizeText('😀'.repeat(100)))).toHaveLength(80)
  })
  it('accepts finite numbers and rejects other types', () => {
    expect(sanitizeText(1234)).toBe('1234')
    expect(sanitizeText(null)).toBe('')
    expect(sanitizeText({ a: 1 })).toBe('')
    expect(sanitizeText(['x'])).toBe('')
  })
})

describe('formatArs', () => {
  it('formats Argentine style, cents only when present', () => {
    expect(formatArs(1234.56)).toBe('$1.234,56')
    expect(formatArs(1234)).toBe('$1.234')
    expect(formatArs(0.5)).toBe('$0,50')
    expect(formatArs(1234567.8)).toBe('$1.234.567,80')
  })
})

describe('sha256Hex', () => {
  it('matches the known digest', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

// ---------------------------------------------------------------------------------------------------------------------

type RpcResult = { data: unknown; error: { code?: string } | null }

function setup(
  result: RpcResult = {
    data: { status: 'created', amount: 1234.56, merchant: 'Café', account_name: 'Visa Galicia' },
    error: null,
  },
) {
  const logs: string[] = []
  const ingest = vi.fn<(args: IngestArgs) => Promise<RpcResult>>(async () => result)
  const deps: IngestDeps = {
    ingest,
    now: () => new Date('2026-12-08T15:00:00.000Z'),
    log: (label) => logs.push(label),
  }
  return { deps, ingest, logs }
}

function request(body: unknown, init: { method?: string; token?: string | null; raw?: string } = {}): Request {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (init.token !== null) headers.set('x-moni-wallet-token', init.token ?? TOKEN)
  const method = init.method ?? 'POST'
  return new Request(URL, {
    method,
    headers,
    body: method === 'GET' ? undefined : (init.raw ?? JSON.stringify(body)),
  })
}

async function read(res: Response): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
  const text = await res.text()
  return { status: res.status, text, json: JSON.parse(text) as Record<string, unknown> }
}

const BODY = { amount: '$ 1.234,56', merchant: '  Café  ', card: 'Visa Galicia', name: 'Café' }

describe('handleWalletIngest', () => {
  it('rejects non-POST with 405', async () => {
    const { deps, ingest } = setup()
    const res = await read(await handleWalletIngest(request(null, { method: 'GET' }), deps))
    expect(res.status).toBe(405)
    expect(res.json.ok).toBe(false)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('rejects a missing token with 401 JSON', async () => {
    const { deps, ingest } = setup()
    const res = await read(await handleWalletIngest(request(BODY, { token: null }), deps))
    expect(res.status).toBe(401)
    expect(res.json).toMatchObject({ ok: false, message: MESSAGES.missing_token })
    expect(ingest).not.toHaveBeenCalled()
  })

  it('rejects a malformed token with 401 without calling the database', async () => {
    const { deps, ingest } = setup()
    const res = await read(await handleWalletIngest(request(BODY, { token: 'short' }), deps))
    expect(res.status).toBe(401)
    expect(res.json.message).toBe(MESSAGES.invalid_token)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('rejects a body over 4 KB with 413', async () => {
    const { deps, ingest } = setup()
    const raw = JSON.stringify({ ...BODY, name: 'x'.repeat(MAX_BODY_BYTES) })
    const res = await read(await handleWalletIngest(request(null, { raw }), deps))
    expect(res.status).toBe(413)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('answers 200 with a readable message for invalid JSON', async () => {
    const { deps, ingest } = setup()
    const res = await read(await handleWalletIngest(request(null, { raw: '{nope' }), deps))
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ ok: false, message: MESSAGES.bad_request })
    expect(ingest).not.toHaveBeenCalled()
  })

  it('rejects foreign currency before the database', async () => {
    const { deps, ingest } = setup()
    const res = await read(await handleWalletIngest(request({ ...BODY, amount: 'US$ 10' }), deps))
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ ok: false, message: MESSAGES.unsupported_currency })
    expect(ingest).not.toHaveBeenCalled()
  })

  it('rejects a missing amount or merchant', async () => {
    const { deps, ingest } = setup()
    const noAmount = await read(await handleWalletIngest(request({ ...BODY, amount: '' }), deps))
    expect(noAmount.json.message).toBe(MESSAGES.missing_data)
    const noMerchant = await read(await handleWalletIngest(request({ ...BODY, merchant: ' ', name: '' }), deps))
    expect(noMerchant.json.message).toBe(MESSAGES.missing_data)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('sends the hashed token, parsed amount, clean text and the server time', async () => {
    const { deps, ingest } = setup()
    const res = await read(await handleWalletIngest(request(BODY), deps))
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ ok: true, status: 'created', message: 'Moni registró $1.234,56 en Café (Visa Galicia).' })
    expect(ingest).toHaveBeenCalledWith({
      p_token_hash: await sha256Hex(TOKEN),
      p_amount: 1234.56,
      p_merchant: 'Café',
      p_card: 'Visa Galicia',
      p_received_at: '2026-12-08T15:00:00.000Z',
    })
  })

  it('falls back to name when merchant is empty and sends a null card when absent', async () => {
    const { deps, ingest } = setup()
    await handleWalletIngest(request({ amount: 50, merchant: '', name: 'Subte' }), deps)
    expect(ingest.mock.calls[0][0]).toMatchObject({ p_merchant: 'Subte', p_card: null, p_amount: 50 })
  })

  it.each([
    [{ status: 'duplicate', amount: 1, merchant: 'x' }, 200, true, MESSAGES.duplicate],
    [{ status: 'skipped_mp', reason: 'mp_card', amount: 1, merchant: 'x' }, 200, true, 'Ese pago lo trae la importación de Mercado Pago.'],
    [{ status: 'rejected', reason: 'invalid_token' }, 401, false, MESSAGES.invalid_token],
    [{ status: 'rejected', reason: 'plus_required' }, 200, false, MESSAGES.plus_required],
    [{ status: 'rejected', reason: 'missing_data' }, 200, false, MESSAGES.missing_data],
    // Databases without migration 20270114000000 still discard the payment with this reason.
    [{ status: 'rejected', reason: 'no_account' }, 200, false, MESSAGES.no_account],
    [
      { status: 'pending_account', pending_id: 'p-1', amount: 1200, merchant: 'Netflix', card: 'Cocos' },
      200,
      true,
      'Guardé el pago de Netflix, falta elegir la cuenta: abrí Moni.',
    ],
    [{ status: 'rejected', reason: 'no_category' }, 200, false, MESSAGES.no_category],
    [{ status: 'rejected', reason: 'rate_limited' }, 200, false, MESSAGES.rate_limited],
    [{ status: 'rejected', reason: 'something_new' }, 200, false, MESSAGES.server_error],
    [{ status: 'weird' }, 200, false, MESSAGES.server_error],
  ])('maps %j to HTTP %d', async (data, httpStatus, ok, message) => {
    const { deps } = setup({ data, error: null })
    const res = await read(await handleWalletIngest(request(BODY), deps))
    expect(res.status).toBe(httpStatus)
    expect(res.json).toMatchObject({ ok, message })
  })

  it('maps an RPC error to 200 with a retry message', async () => {
    const { deps } = setup({ data: null, error: { code: '57014' } })
    const res = await read(await handleWalletIngest(request(BODY), deps))
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ ok: false, message: MESSAGES.server_error })
  })

  it('uses the amount and merchant the database stored in the created message', async () => {
    const { deps } = setup({ data: { status: 'created', amount: 99.9, merchant: 'Kiosco' }, error: null })
    const res = await read(await handleWalletIngest(request(BODY), deps))
    expect(res.json.message).toBe('Moni registró $99,90 en Kiosco.')
  })

  it('includes the account name in the created message when the database returns it', async () => {
    const { deps } = setup({ data: { status: 'created', amount: 500, merchant: 'Kiosco', account_name: 'Galicia' }, error: null })
    const res = await read(await handleWalletIngest(request(BODY), deps))
    expect(res.json).toMatchObject({ ok: true, message: 'Moni registró $500 en Kiosco (Galicia).' })
  })

  it('never puts the token or its hash in logs or responses', async () => {
    const hash = await sha256Hex(TOKEN)
    const cases: RpcResult[] = [
      { data: { status: 'created', amount: 1, merchant: 'x' }, error: null },
      { data: { status: 'rejected', reason: 'invalid_token' }, error: null },
      { data: null, error: { code: 'XX000' } },
    ]
    for (const result of cases) {
      const { deps, logs } = setup(result)
      const res = await read(await handleWalletIngest(request(BODY), deps))
      for (const text of [res.text, ...logs]) {
        expect(text).not.toContain(TOKEN)
        expect(text).not.toContain(hash)
      }
    }
    const { deps, logs } = setup()
    const bad = await read(await handleWalletIngest(request(BODY, { token: 'bad token!' }), deps))
    expect(bad.text).not.toContain('bad token!')
    expect(logs.join(' ')).not.toContain('bad token!')
  })
})

describe('handleWalletIngest: push hook', () => {
  const created = { status: 'created', transaction_id: 'tx-1', amount: 1234.56, merchant: 'Café', account_name: 'Visa Galicia' }

  it('calls onCreated once for a newly created movement', async () => {
    const { deps } = setup({ data: created, error: null })
    const onCreated = vi.fn(async () => {})
    const res = await read(await handleWalletIngest(request(BODY), { ...deps, onCreated }))
    expect(res.json.status).toBe('created')
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(onCreated).toHaveBeenCalledWith({ transactionId: 'tx-1', amount: 1234.56, merchant: 'Café' })
  })

  it.each([
    [{ status: 'duplicate', amount: 1, merchant: 'x' }],
    [{ status: 'skipped_mp', reason: 'mp_card' }],
    [{ status: 'rejected', reason: 'plus_required' }],
    [{ status: 'rejected', reason: 'invalid_token' }],
  ])('does not call onCreated for %j', async (data) => {
    const { deps } = setup({ data, error: null })
    const onCreated = vi.fn(async () => {})
    await handleWalletIngest(request(BODY), { ...deps, onCreated })
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('does not call onCreated when the database fails or the request is rejected', async () => {
    const { deps } = setup({ data: null, error: { code: 'XX000' } })
    const onCreated = vi.fn(async () => {})
    await handleWalletIngest(request(BODY), { ...deps, onCreated })
    await handleWalletIngest(request({ ...BODY, amount: 'US$ 10' }), { ...deps, onCreated })
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('still answers created when the hook throws', async () => {
    const { deps } = setup({ data: created, error: null })
    const onCreated = vi.fn(async () => {
      throw new Error('push down')
    })
    const res = await read(await handleWalletIngest(request(BODY), { ...deps, onCreated }))
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ ok: true, status: 'created' })
  })
})

describe('handleWalletIngest: pending account', () => {
  const pending = { status: 'pending_account', pending_id: 'p-1', amount: 1200, merchant: 'Netflix', card: 'Cocos' }
  const body = { amount: '$ 1.200', merchant: 'Netflix', card: 'Cocos' }

  it('keeps the payment as pending: HTTP 200, ok, status pending_account and a message that asks to open Moni', async () => {
    const { deps } = setup({ data: pending, error: null })
    const res = await read(await handleWalletIngest(request(body), deps))
    expect(res.status).toBe(200)
    expect(res.json).toEqual({
      ok: true,
      status: 'pending_account',
      message: 'Guardé el pago de Netflix, falta elegir la cuenta: abrí Moni.',
    })
    expect(res.json.message).toBe(pendingAccountMessage('Netflix'))
  })

  it('calls onPendingAccount once with the stored data, and never onCreated', async () => {
    const { deps } = setup({ data: pending, error: null })
    const onPendingAccount = vi.fn(async () => {})
    const onCreated = vi.fn(async () => {})
    await handleWalletIngest(request(body), { ...deps, onPendingAccount, onCreated })
    expect(onPendingAccount).toHaveBeenCalledTimes(1)
    expect(onPendingAccount).toHaveBeenCalledWith({ pendingId: 'p-1', amount: 1200, merchant: 'Netflix', card: 'Cocos' })
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('has no card in the hook when the database returns none', async () => {
    const { deps } = setup({ data: { ...pending, card: null }, error: null })
    const onPendingAccount = vi.fn(async () => {})
    await handleWalletIngest(request(body), { ...deps, onPendingAccount })
    expect(onPendingAccount).toHaveBeenCalledWith(expect.objectContaining({ card: null }))
  })

  it.each([
    [{ status: 'duplicate', amount: 1200, merchant: 'Netflix' }],
    [{ status: 'rejected', reason: 'no_category' }],
    [{ status: 'created', transaction_id: 'tx-1', amount: 1200, merchant: 'Netflix' }],
  ])('does not call onPendingAccount for %j', async (data) => {
    const { deps } = setup({ data, error: null })
    const onPendingAccount = vi.fn(async () => {})
    await handleWalletIngest(request(body), { ...deps, onPendingAccount })
    expect(onPendingAccount).not.toHaveBeenCalled()
  })

  it('still answers pending_account when the push hook throws', async () => {
    const { deps, logs } = setup({ data: pending, error: null })
    const onPendingAccount = vi.fn(async () => {
      throw new Error('push down')
    })
    const res = await read(await handleWalletIngest(request(body), { ...deps, onPendingAccount }))
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ ok: true, status: 'pending_account' })
    expect(logs).toContain('wallet-ingest: push hook failed')
  })
})
