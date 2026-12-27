import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { FxRates } from '../_shared/currencyConvertReply.ts'
import { buildApplePayForeignPush } from '../_shared/pushUser.ts'
import {
  type ForeignDeps,
  type ForeignIngestArgs,
  foreignCreatedMessage,
  handleWalletIngest,
  type IngestArgs,
  type IngestDeps,
  MESSAGES,
  parseAmount,
  parseForeignAmount,
  priceForeignCharge,
  rateUnavailableMessage,
  WALLET_FOREIGN_CURRENCIES,
} from './lib.ts'

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012-_9'
const URL = 'https://example.supabase.co/functions/v1/wallet-ingest'
const NOW = new Date('2026-12-08T15:00:00.000Z')

// Reference rates are units of X per 1 ARS: USD 0.001 (1.000 ARS/USD), BRL 0.005 (US$ 0,20 per real), EUR 0.0008
// (US$ 1,25 per euro), GBP 0.0005 (US$ 2 per pound). Dólar tarjeta: $1.500.
const RATES: FxRates = {
  reference: { rates: { USD: 0.001, BRL: 0.005, EUR: 0.0008, GBP: 0.0005 } },
  card: { sell: 1500 },
}

describe('parseForeignAmount', () => {
  it.each([
    ['R$ 42,50', 'BRL', 42.5],
    ['R$42,50', 'BRL', 42.5],
    ['R$ 42,50', 'BRL', 42.5],
    ['42,50 R$', 'BRL', 42.5],
    ['BRL 1.234,56', 'BRL', 1234.56],
    ['US$ 7.50', 'USD', 7.5],
    ['USD 7,50', 'USD', 7.5],
    ['US$ 1,234.56', 'USD', 1234.56],
    ['u$s 5', 'USD', 5],
    ['10 USD', 'USD', 10],
    ['US$ 10 USD', 'USD', 10],
    ['€ 12,00', 'EUR', 12],
    ['12 EUR', 'EUR', 12],
    ['£3.20', 'GBP', 3.2],
    ['10 GBP', 'GBP', 10],
  ])('reads %j as %s %d', (raw, currency, amount) => {
    expect(parseForeignAmount(raw)).toEqual({ ok: true, currency, amount })
  })

  it.each([['CLP 5.000'], ['¥ 100'], ['₿ 1'], ['R$ 10 USD'], ['1.234,56 pesos uy'], ['10 AR$']])(
    'rejects %j as unsupported_currency',
    (raw) => {
      expect(parseForeignAmount(raw)).toEqual({ ok: false, reason: 'unsupported_currency' })
    },
  )

  it.each([['R$'], ['R$ -5'], ['US$ 0'], ['US$ 1,2,3'], [''], [42], [null]])('rejects %j as missing_data', (raw) => {
    expect(parseForeignAmount(raw)).toEqual({ ok: false, reason: 'missing_data' })
  })

  it('leaves pesos to parseAmount, which still rejects every foreign text', () => {
    expect(parseAmount('$ 1.234,56')).toEqual({ ok: true, amount: 1234.56 })
    expect(parseAmount('R$ 42,50')).toEqual({ ok: false, reason: 'unsupported_currency' })
  })
})

describe('priceForeignCharge', () => {
  it('prices reais with the reference USD rate and the dólar tarjeta', () => {
    expect(priceForeignCharge('BRL', 42.5, RATES, NOW.getTime())).toEqual({
      currency: 'BRL',
      originalAmount: 42.5,
      label: 'R$ 42,50',
      arsCents: 1_275_000,
      arsAmount: 12_750,
      usdAmount: 8.5,
      fxRate: 1500,
    })
  })

  it('prices dollars with the dólar tarjeta only, keeping the exact charge as the USD amount', () => {
    const noReference: FxRates = { reference: null, card: { sell: 1512.5 } }
    expect(priceForeignCharge('USD', 7.5, noReference, NOW.getTime())).toMatchObject({
      label: 'US$ 7,50',
      arsAmount: 11_343.75,
      usdAmount: 7.5,
      fxRate: 1512.5,
    })
  })

  it.each([
    ['EUR', 12, '€ 12', 15, 22_500],
    ['GBP', 3.2, '£ 3,20', 6.4, 9_600],
  ] as const)('prices %s', (currency, amount, label, usd, ars) => {
    expect(priceForeignCharge(currency, amount, RATES, NOW.getTime())).toMatchObject({
      label,
      usdAmount: usd,
      arsAmount: ars,
      fxRate: 1500,
    })
  })

  it('never uses the reference-only fallback for a movement', () => {
    expect(priceForeignCharge('USD', 10, { reference: RATES.reference, card: null }, NOW.getTime())).toBeNull()
    expect(priceForeignCharge('BRL', 10, { reference: RATES.reference, card: null }, NOW.getTime())).toBeNull()
  })

  it('needs the reference rates for a non-USD currency', () => {
    expect(priceForeignCharge('BRL', 10, { reference: null, card: { sell: 1500 } }, NOW.getTime())).toBeNull()
    expect(priceForeignCharge('BRL', 10, { reference: { rates: { USD: 0.001 } }, card: { sell: 1500 } }, NOW.getTime())).toBeNull()
  })

  it('accepts a stored tarjeta of a few days ago but not a stale one', () => {
    const recent: FxRates = { reference: null, card: { sell: 1500, asOfDay: '2026-12-05' } }
    const stale: FxRates = { reference: null, card: { sell: 1500, asOfDay: '2026-11-20' } }
    expect(priceForeignCharge('USD', 10, recent, NOW.getTime())?.arsAmount).toBe(15_000)
    expect(priceForeignCharge('USD', 10, stale, NOW.getTime())).toBeNull()
  })

  it('returns null without rates', () => {
    expect(priceForeignCharge('USD', 10, null, NOW.getTime())).toBeNull()
  })
})

describe('foreign messages', () => {
  it('tells what was recorded and how', () => {
    expect(foreignCreatedMessage(16_200, 'R$ 42,50')).toBe(
      'Moni registró $16.200 (R$ 42,50 al dólar tarjeta). Podés pasarlo a dólares desde la app.',
    )
    expect(rateUnavailableMessage('R$ 42,50')).toBe(
      'No pude traer la cotización para pasar R$ 42,50 a pesos, así que no lo registré. Cargalo a mano en Moni.',
    )
  })

  it('builds the push question, with a generic line for hidden details', () => {
    expect(buildApplePayForeignPush('R$ 42,50', 'Padaria', '$16.200')).toEqual({
      title: 'Apple Pay',
      body: 'Pagaste R$ 42,50 en Padaria. Ya lo cargué en pesos ($16.200). ¿Lo pasás a dólares?',
      genericBody: 'Anoté un gasto nuevo. Abrí Moni para revisarlo.',
      url: '/',
    })
  })
})

// ---------------------------------------------------------------------------------------------------------------------

type RpcResult = { data: unknown; error: { code?: string } | null }

const createdForeign = {
  status: 'created',
  transaction_id: 'tx-9',
  amount: 12750,
  merchant: 'Padaria',
  account_name: 'Visa',
  choice_id: 'ch-1',
}

function setup(foreignResult: RpcResult = { data: createdForeign, error: null }, rates: FxRates | null = RATES) {
  const logs: string[] = []
  const ingest = vi.fn<(args: IngestArgs) => Promise<RpcResult>>(async () => ({
    data: { status: 'created', amount: 1, merchant: 'x' },
    error: null,
  }))
  const foreignIngest = vi.fn<(args: ForeignIngestArgs) => Promise<RpcResult>>(async () => foreignResult)
  const getRates = vi.fn<ForeignDeps['getRates']>(async () => rates)
  const onCreated = vi.fn<NonNullable<IngestDeps['onCreated']>>(async () => {})
  const deps: IngestDeps = {
    ingest,
    foreign: { getRates, ingest: foreignIngest },
    now: () => NOW,
    log: (label) => logs.push(label),
    onCreated,
  }
  return { deps, ingest, foreignIngest, getRates, onCreated, logs }
}

function request(body: unknown): Request {
  return new Request(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-moni-wallet-token': TOKEN },
    body: JSON.stringify(body),
  })
}

async function read(res: Response): Promise<{ status: number; json: Record<string, unknown> }> {
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }
}

const BRL_BODY = { amount: 'R$ 42,50', merchant: 'Padaria', card: 'Visa' }

describe('handleWalletIngest: foreign currency', () => {
  it('records a BRL charge in pesos and answers with both amounts', async () => {
    const { deps, ingest, foreignIngest, onCreated } = setup()
    const res = await read(await handleWalletIngest(request(BRL_BODY), deps))
    expect(res.status).toBe(200)
    expect(res.json).toEqual({
      ok: true,
      status: 'created',
      message: 'Moni registró $12.750 (R$ 42,50 al dólar tarjeta). Podés pasarlo a dólares desde la app.',
    })
    expect(ingest).not.toHaveBeenCalled()
    expect(foreignIngest).toHaveBeenCalledTimes(1)
    expect(foreignIngest.mock.calls[0][0]).toMatchObject({
      p_amount: 12_750,
      p_merchant: 'Padaria',
      p_card: 'Visa',
      p_received_at: NOW.toISOString(),
      p_original_currency: 'BRL',
      p_original_amount: 42.5,
      p_usd_amount: 8.5,
      p_fx_rate: 1500,
      p_original_label: 'R$ 42,50',
    })
    expect(foreignIngest.mock.calls[0][0].p_token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(onCreated).toHaveBeenCalledWith({
      transactionId: 'tx-9',
      amount: 12_750,
      merchant: 'Padaria',
      foreign: { label: 'R$ 42,50' },
    })
  })

  it('keeps a foreign charge with no account as pending and tells the person to open Moni', async () => {
    const { deps, onCreated } = setup({
      data: { status: 'pending_account', pending_id: 'p-2', amount: 12750, merchant: 'Padaria', card: 'Visa' },
      error: null,
    })
    const onPendingAccount = vi.fn(async () => {})
    const res = await read(await handleWalletIngest(request(BRL_BODY), { ...deps, onPendingAccount }))
    expect(res.json).toEqual({
      ok: true,
      status: 'pending_account',
      message: 'Guardé el pago de Padaria, falta elegir la cuenta: abrí Moni.',
    })
    expect(onPendingAccount).toHaveBeenCalledWith({ pendingId: 'p-2', amount: 12_750, merchant: 'Padaria', card: 'Visa' })
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('answers a duplicate of the same Apple Pay event without a second push', async () => {
    const { deps, onCreated } = setup({ data: { status: 'duplicate', amount: 12750, merchant: 'Padaria' }, error: null })
    const res = await read(await handleWalletIngest(request(BRL_BODY), deps))
    expect(res.json).toMatchObject({ ok: true, status: 'duplicate', message: MESSAGES.duplicate })
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('does not record anything without a usable rate and asks to load it by hand', async () => {
    const { deps, foreignIngest, logs } = setup(undefined, { reference: null, card: null })
    const res = await read(await handleWalletIngest(request(BRL_BODY), deps))
    expect(res.json).toEqual({ ok: false, status: 'rejected', message: rateUnavailableMessage('R$ 42,50') })
    expect(foreignIngest).not.toHaveBeenCalled()
    expect(logs).toContain('wallet-ingest: rejected rate_unavailable BRL')
    expect(logs.join(' ')).not.toContain('Padaria')
  })

  it('treats a failing rates provider as no rates', async () => {
    const { deps, foreignIngest, getRates } = setup()
    getRates.mockRejectedValueOnce(new Error('down'))
    const res = await read(await handleWalletIngest(request(BRL_BODY), deps))
    expect(res.json.message).toBe(rateUnavailableMessage('R$ 42,50'))
    expect(foreignIngest).not.toHaveBeenCalled()
  })

  it('still rejects an unsupported currency before any rate or database call', async () => {
    const { deps, getRates, foreignIngest, ingest } = setup()
    const res = await read(await handleWalletIngest(request({ ...BRL_BODY, amount: 'CLP 5.000' }), deps))
    expect(res.json).toMatchObject({ ok: false, message: MESSAGES.unsupported_currency })
    expect(getRates).not.toHaveBeenCalled()
    expect(foreignIngest).not.toHaveBeenCalled()
    expect(ingest).not.toHaveBeenCalled()
  })

  it('keeps pesos on the original RPC even with foreign support', async () => {
    const { deps, ingest, foreignIngest, getRates } = setup()
    await handleWalletIngest(request({ ...BRL_BODY, amount: '$ 1.234,56' }), deps)
    expect(ingest).toHaveBeenCalledTimes(1)
    expect(foreignIngest).not.toHaveBeenCalled()
    expect(getRates).not.toHaveBeenCalled()
  })

  it('without foreign support a foreign amount is rejected as before', async () => {
    const { deps, getRates } = setup()
    const res = await read(await handleWalletIngest(request(BRL_BODY), { ...deps, foreign: undefined }))
    expect(res.json).toMatchObject({ ok: false, message: MESSAGES.unsupported_currency })
    expect(getRates).not.toHaveBeenCalled()
  })

  it('rejects a foreign charge without merchant before fetching rates', async () => {
    const { deps, getRates } = setup()
    const res = await read(await handleWalletIngest(request({ amount: 'US$ 7.50', merchant: ' ', name: '' }), deps))
    expect(res.json.message).toBe(MESSAGES.missing_data)
    expect(getRates).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: 'rejected', reason: 'invalid_fx' }, MESSAGES.invalid_fx],
    [{ status: 'rejected', reason: 'plus_required' }, MESSAGES.plus_required],
    [{ status: 'skipped_mp', reason: 'mp_card' }, MESSAGES.skipped_mp],
  ])('maps %j', async (data, message) => {
    const { deps, onCreated } = setup({ data, error: null })
    const res = await read(await handleWalletIngest(request(BRL_BODY), deps))
    expect(res.json.message).toBe(message)
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('answers server_error when the foreign RPC fails', async () => {
    const { deps } = setup({ data: null, error: { code: 'PGRST202' } })
    const res = await read(await handleWalletIngest(request(BRL_BODY), deps))
    expect(res.json).toMatchObject({ ok: false, status: 'error', message: MESSAGES.server_error })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// RPC contract mirrors: the migration validates again what this file computes.

describe('migration 20270112000000 mirrors', () => {
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20270112000000_wallet_foreign_currency.sql'), 'utf8')

  it('accepts exactly the same currencies', () => {
    const check = /original_currency in \(([^)]*)\)/.exec(sql)
    expect(check).not.toBeNull()
    const codes = (check?.[1] ?? '').split(',').map((c) => c.trim().replace(/'/g, ''))
    expect(codes).toEqual([...WALLET_FOREIGN_CURRENCIES])
  })

  it('maps each currency to the symbol the label uses', () => {
    for (const currency of WALLET_FOREIGN_CURRENCIES) {
      const symbol = priceForeignCharge(currency, 1234.56, RATES, NOW.getTime())?.label.split(' ')[0]
      expect(sql).toContain(`when '${currency}' then '${symbol}'`)
    }
  })

  it('labels match the label pattern of the migration', () => {
    const source = /v_label !~ '([^']+)'/.exec(sql)?.[1]
    expect(source).toBeDefined()
    const pattern = new RegExp(source ?? '$^')
    for (const [currency, amount] of [['BRL', 42.5], ['USD', 123456.78], ['EUR', 12], ['GBP', 0.05]] as const) {
      const label = priceForeignCharge(currency, amount, RATES, NOW.getTime())?.label ?? ''
      expect(label).toMatch(pattern)
    }
  })

  it('uses the RPC names and parameters this function sends', () => {
    expect(sql).toContain('create or replace function public.ingest_wallet_foreign_transaction(')
    for (const param of ['p_original_currency', 'p_original_amount', 'p_usd_amount', 'p_fx_rate', 'p_original_label']) {
      expect(sql).toContain(`  ${param} `)
    }
    expect(sql).toContain("reason', 'invalid_fx'")
    expect(MESSAGES).toHaveProperty('invalid_fx')
  })
})
