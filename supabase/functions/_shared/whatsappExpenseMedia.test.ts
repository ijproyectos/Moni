import { afterEach, vi } from 'vitest'
import { serverToday } from '../parse-movements/lib.ts'
import {
  MAX_IMAGE_BYTES,
  processInboundMessage,
  REPLY_AUDIO_NO_TRANSCRIPT,
  REPLY_AUDIO_TOO_LARGE,
  REPLY_IMAGE_TOO_LARGE,
  REPLY_MEDIA_DOWNLOAD_FAILED,
  REPLY_NO_TEXT,
  REPLY_NOT_A_RECEIPT,
  REPLY_PLUS_REQUIRED,
  REPLY_QUOTA_EXCEEDED,
  REPLY_RECEIPT_CURRENCY,
  REPLY_RECEIPT_RATE_UNAVAILABLE,
  type AdminClient,
  type ExpenseMedia,
  type MediaFetchResult,
} from './whatsappExpense.ts'

const WA = '5491155556666'
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])

interface Options {
  plus?: boolean
  alreadyLogged?: boolean
  quotaError?: string
  /** Injected rates for foreign receipts; `null` makes the provider fail. */
  rates?: { reference: { rates: Record<string, number> } | null; card: { sell: number } | null } | null
}

function setup(options: Options = {}) {
  const calls = {
    rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    transactions: [] as Array<Record<string, unknown>>,
    logs: [] as Array<Record<string, unknown>>,
    sent: [] as string[],
  }
  const list = (rows: unknown[]) => ({
    select: () => ({ eq: () => ({ is: () => ({ order: async () => ({ data: rows, error: null }) }) }) }),
  })
  const admin = {
    from(table: string) {
      switch (table) {
        case 'whatsapp_links':
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: 'u1' }, error: null }) }) }) }
        case 'whatsapp_expense_log':
          return {
            select: () => ({ eq: async () => ({ count: options.alreadyLogged ? 1 : 0, error: null }) }),
            insert: async (row: Record<string, unknown>) => {
              calls.logs.push(row)
              return { error: null }
            },
          }
        case 'categories':
          return list([
            { id: 'c-comida', name: 'Comida', kind: 'expense' },
            { id: 'c-otros', name: 'Otros', kind: 'expense' },
          ])
        case 'accounts':
          return list([{ id: 'a1', name: 'Efectivo' }])
        case 'transactions':
          return {
            insert: (row: Record<string, unknown>) => {
              calls.transactions.push(row)
              return { select: () => ({ single: async () => ({ data: { id: `t${calls.transactions.length}` }, error: null }) }) }
            },
          }
      }
      throw new Error(`unexpected table ${table}`)
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.rpc.push({ fn, args })
      if (fn === 'is_plus_user') return { data: options.plus !== false, error: null }
      if (options.quotaError) return { data: null, error: { code: 'P0001', message: options.quotaError } }
      return { data: 1, error: null }
    },
  } as unknown as AdminClient
  const env = {
    admin,
    anthropicKey: 'key',
    sendReply: async (_to: string, text: string) => {
      calls.sent.push(text)
    },
    logLabel: 'test',
    fx:
      options.rates === undefined
        ? undefined
        : {
            getRates: async () => {
              if (options.rates === null) throw new Error('down')
              return options.rates
            },
          },
  }
  return { env, calls }
}

function stubAnthropic(toolName: string, input: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: toolName, input }] })))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const textInput = (amount = 2500) => ({
  movements: [{ kind: 'expense', amount, note: 'almuerzo', category: 'Comida', account: null, occurred_on: serverToday(), confidence: 0.9 }],
})
const receiptInput = (overrides: Record<string, unknown> = {}) => ({
  is_receipt: true,
  merchant: 'Carrefour',
  total: 12345.5,
  currency: 'ARS',
  date: null,
  category: 'Comida',
  confidence: 0.9,
  ...overrides,
})

function audio(overrides: Partial<ExpenseMedia> = {}): ExpenseMedia {
  return {
    kind: 'audio',
    mimeType: 'audio/ogg',
    byteSize: 30_000,
    transcript: 'almuerzo 2500',
    caption: null,
    fetchBytes: vi.fn(async () => ({ ok: false, reason: 'failed' }) as MediaFetchResult),
    ...overrides,
  }
}
function image(fetchBytes: ExpenseMedia['fetchBytes'], overrides: Partial<ExpenseMedia> = {}): ExpenseMedia {
  return { kind: 'image', mimeType: 'image/jpeg', byteSize: 100_000, transcript: null, caption: null, fetchBytes, ...overrides }
}
const okBytes = (bytes = JPEG) => vi.fn(async (): Promise<MediaFetchResult> => ({ ok: true, bytes, mimeType: 'image/jpeg' }))

const send = (env: ReturnType<typeof setup>['env'], media: ExpenseMedia | undefined, wamid = 'wamid.1') =>
  processInboundMessage(env, { waId: WA, wamid, body: null, media })

afterEach(() => vi.unstubAllGlobals())

describe('voice notes', () => {
  it('creates the expense from the provider transcript and charges one whatsapp_voice use only', async () => {
    const { env, calls } = setup()
    stubAnthropic('record_movements', textInput())
    await send(env, audio())
    expect(calls.transactions).toHaveLength(1)
    expect(calls.logs).toEqual([{ wamid: 'wamid.1', user_id: 'u1', transaction_id: 't1' }])
    expect(calls.sent[0]).toContain('Cargué $2.500 en Comida')
    const charges = calls.rpc.filter((c) => c.fn === 'consume_ai_quota_for')
    expect(charges.map((c) => c.args.p_feature)).toEqual(['whatsapp_voice'])
    expect(charges[0].args.p_daily_limit).toBe(20)
  })

  it('asks to retry when there is no transcript (no charge, no model call)', async () => {
    const { env, calls } = setup()
    const fetchMock = stubAnthropic('record_movements', textInput())
    await send(env, audio({ transcript: null }))
    await send(env, audio({ transcript: '   ' }), 'wamid.2')
    expect(calls.sent).toEqual([REPLY_AUDIO_NO_TRANSCRIPT, REPLY_AUDIO_NO_TRANSCRIPT])
    expect(calls.rpc.some((c) => c.fn === 'consume_ai_quota_for')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an announced audio over 2 MB', async () => {
    const { env, calls } = setup()
    await send(env, audio({ byteSize: 2_000_001 }))
    expect(calls.sent).toEqual([REPLY_AUDIO_TOO_LARGE])
  })

  it('does not treat a transcript as an undo/link command', async () => {
    const { env, calls } = setup()
    stubAnthropic('record_movements', { movements: [] })
    await send(env, audio({ transcript: 'deshacer' }))
    expect(calls.transactions).toHaveLength(0)
  })

  it('reports the daily quota being exhausted', async () => {
    const { env, calls } = setup({ quotaError: 'ai_quota_exceeded' })
    await send(env, audio())
    expect(calls.sent).toEqual([REPLY_QUOTA_EXCEEDED])
  })
})

describe('receipt photos', () => {
  it('creates the expense through the shared path, with undo log and default account', async () => {
    const { env, calls } = setup()
    stubAnthropic('record_receipt', receiptInput())
    const fetchBytes = okBytes()
    await send(env, image(fetchBytes, { caption: 'comida' }))
    expect(fetchBytes).toHaveBeenCalledWith(MAX_IMAGE_BYTES)
    expect(calls.transactions).toEqual([
      expect.objectContaining({ owner_id: 'u1', account_id: 'a1', category_id: 'c-comida', kind: 'expense', amount: 12345.5, note: 'Carrefour' }),
    ])
    expect(calls.logs).toHaveLength(1)
    expect(calls.sent[0]).toContain('Cargué $12.345,50 en Comida (Carrefour)')
    expect(calls.sent[0]).toContain('deshacer')
    const charges = calls.rpc.filter((c) => c.fn === 'consume_ai_quota_for')
    expect(charges.map((c) => [c.args.p_feature, c.args.p_daily_limit])).toEqual([['whatsapp_receipt', 30]])
  })

  it('sends the caption to the model as a hint', async () => {
    const { env } = setup()
    const fetchMock = stubAnthropic('record_receipt', receiptInput())
    await send(env, image(okBytes(), { caption: 'es del <super>' }))
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body)
    expect(JSON.stringify(body.messages[0].content)).toContain('es del &lt;super&gt;')
  })

  it('answers when the photo is not a receipt, or in a currency it cannot price', async () => {
    const { env, calls } = setup()
    stubAnthropic('record_receipt', receiptInput({ is_receipt: false }))
    await send(env, image(okBytes()))
    stubAnthropic('record_receipt', receiptInput({ currency: 'XXX' }))
    await send(env, image(okBytes()), 'wamid.2')
    expect(calls.sent).toEqual([REPLY_NOT_A_RECEIPT, REPLY_RECEIPT_CURRENCY])
    expect(calls.transactions).toHaveLength(0)
  })

  it('converts a BRL receipt to pesos and mentions the conversion in the reply', async () => {
    const { env, calls } = setup({
      rates: { reference: { rates: { USD: 0.001, BRL: 0.005 } }, card: { sell: 1500 } },
    })
    stubAnthropic('record_receipt', receiptInput({ currency: 'BRL', total: 42.5, merchant: 'Padaria' }))
    await send(env, image(okBytes()))
    expect(calls.transactions).toEqual([
      expect.objectContaining({ amount: 12750, note: 'Padaria · R$ 42,50' }),
    ])
    expect(calls.sent[0]).toContain('Cargué $12.750 en Comida')
    expect(calls.sent[0]).toContain('Ticket en R$ 42,50 → $12.750 (dólar tarjeta)')
  })

  it('tells the person when the rates are unavailable and saves nothing', async () => {
    const { env, calls } = setup({ rates: null })
    stubAnthropic('record_receipt', receiptInput({ currency: 'BRL' }))
    await send(env, image(okBytes()))
    expect(calls.sent).toEqual([REPLY_RECEIPT_RATE_UNAVAILABLE])
    expect(calls.transactions).toHaveLength(0)
  })

  it('rejects an announced image over the cap without downloading or charging', async () => {
    const { env, calls } = setup()
    const fetchBytes = okBytes()
    await send(env, image(fetchBytes, { byteSize: MAX_IMAGE_BYTES + 1 }))
    expect(calls.sent).toEqual([REPLY_IMAGE_TOO_LARGE])
    expect(fetchBytes).not.toHaveBeenCalled()
    expect(calls.rpc.some((c) => c.fn === 'consume_ai_quota_for')).toBe(false)
  })

  it('maps a stream cut (too_large) and a failed download to clear replies, uncharged', async () => {
    const { env, calls } = setup()
    await send(env, image(vi.fn(async (): Promise<MediaFetchResult> => ({ ok: false, reason: 'too_large' }))))
    await send(env, image(vi.fn(async (): Promise<MediaFetchResult> => ({ ok: false, reason: 'failed' }))), 'wamid.2')
    expect(calls.sent).toEqual([REPLY_IMAGE_TOO_LARGE, REPLY_MEDIA_DOWNLOAD_FAILED])
    expect(calls.rpc.some((c) => c.fn === 'consume_ai_quota_for')).toBe(false)
  })

  it('rejects bytes that are not a real image (magic bytes)', async () => {
    const { env, calls } = setup()
    await send(env, image(okBytes(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))))
    expect(calls.sent).toEqual([REPLY_NOT_A_RECEIPT])
  })

  it('a Free user is told it is a Plus feature BEFORE anything is downloaded', async () => {
    const { env, calls } = setup({ plus: false })
    const fetchBytes = okBytes()
    await send(env, image(fetchBytes))
    await send(env, audio(), 'wamid.2')
    expect(calls.sent).toEqual([REPLY_PLUS_REQUIRED, REPLY_PLUS_REQUIRED])
    expect(fetchBytes).not.toHaveBeenCalled()
  })

  it('does not duplicate a wamid that already produced a transaction', async () => {
    const { env, calls } = setup({ alreadyLogged: true })
    const fetchMock = stubAnthropic('record_receipt', receiptInput())
    await send(env, image(okBytes()))
    expect(calls.transactions).toHaveLength(0)
    expect(calls.sent).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(calls.rpc.some((c) => c.fn === 'consume_ai_quota_for')).toBe(false)
  })

  it('reports the receipt quota being exhausted', async () => {
    const { env, calls } = setup({ quotaError: 'ai_quota_exceeded' })
    await send(env, image(okBytes()))
    expect(calls.sent).toEqual([REPLY_QUOTA_EXCEEDED])
  })
})

describe('other message kinds', () => {
  it('keeps answering REPLY_NO_TEXT when there is no body and no media', async () => {
    const { env, calls } = setup()
    await send(env, undefined)
    expect(calls.sent).toEqual([REPLY_NO_TEXT])
  })
})
