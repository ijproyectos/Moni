import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  mayBeAssistantQuestion,
  mayBeRecurringRequest,
  processInboundMessage,
  REPLY_BUTTON_UNKNOWN,
  REPLY_MODEL_UNAVAILABLE,
  REPLY_NOT_LINKED,
  REPLY_PLUS_REQUIRED,
  type AdminClient,
  type RecurringBridge,
} from './whatsappExpense.ts'
import { REPLY_RECURRING_EXPIRED, REPLY_RECURRING_PLUS_REQUIRED, type RecurringDb } from './whatsappRecurring.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const WA = '5491155556666'
const USER = '11111111-1111-1111-1111-111111111111'
const ACC = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CAT = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const PENDING = '99999999-9999-9999-9999-999999999999'

/** Chainable, awaitable query builder that resolves to `result` whatever is chained on it. */
function chain(result: unknown) {
  const builder: Record<string, unknown> = {}
  const self = () => builder
  for (const name of ['select', 'eq', 'is', 'neq', 'gte', 'order', 'limit', 'insert']) builder[name] = self
  builder.maybeSingle = async () => result
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve)
  return builder
}

interface Options {
  linked?: boolean
  plus?: boolean
  withBridge?: boolean
  claimRow?: { kind: string; payload: unknown } | null
}

function setup(options: Options = {}) {
  const calls = {
    rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    sent: [] as string[],
    buttons: [] as Array<{ body: string; ids: string[] }>,
    scopedRpc: [] as string[],
  }
  const admin = {
    from(table: string) {
      switch (table) {
        case 'whatsapp_links':
          return chain({ data: options.linked === false ? null : { user_id: USER }, error: null })
        case 'whatsapp_expense_log':
          return chain({ count: 0, error: null, data: null })
        case 'accounts':
          return chain({ data: [{ id: ACC, name: 'Santander' }], error: null })
        case 'categories':
          return chain({ data: [{ id: CAT, name: 'Servicios', kind: 'expense' }], error: null })
        case 'transactions':
        case 'fixed_expenses':
          return chain({ data: [], error: null })
        default:
          throw new Error(`unexpected table ${table}`)
      }
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.rpc.push({ fn, args })
      if (fn === 'is_plus_user') return { data: options.plus !== false, error: null }
      if (fn === 'create_whatsapp_pending_action') return { data: PENDING, error: null }
      if (fn === 'claim_whatsapp_pending_action') {
        return { data: options.claimRow ? [options.claimRow] : [], error: null }
      }
      return { data: 1, error: null }
    },
  } as unknown as AdminClient

  const db: RecurringDb = {
    rpc: async (fn) => {
      calls.scopedRpc.push(fn)
      return { data: 'x', error: null }
    },
  }
  const bridge: RecurringBridge = {
    scoped: {
      admin: {
        auth: {
          admin: {
            getUserById: async () => ({
              data: { user: { id: USER, email: 'a@example.com', email_confirmed_at: '2026-01-01' } },
              error: null,
            }),
            generateLink: async () => ({ data: { properties: { hashed_token: 'h' } }, error: null }),
            signOut: async () => ({ error: null }),
          },
        },
      },
      createAnonClient: () => ({
        auth: { verifyOtp: async () => ({ data: { session: { access_token: 't', user: { id: USER } } }, error: null }) },
      }),
      createDataClient: () => db,
      log: () => {},
    },
    sendButtons: async (_to, body, buttons) => {
      calls.buttons.push({ body, ids: buttons.map((b) => b.id) })
      return true
    },
  }
  const env = {
    admin,
    anthropicKey: 'key',
    ...(options.withBridge === false ? {} : { recurring: bridge }),
    sendReply: async (_to: string, text: string) => {
      calls.sent.push(text)
    },
    logLabel: 'test',
  }
  return { env, calls }
}

const sendText = (env: ReturnType<typeof setup>['env'], body: string, wamid = 'wamid.1') =>
  processInboundMessage(env, { waId: WA, wamid, body })
const tap = (env: ReturnType<typeof setup>['env'], id: string) =>
  processInboundMessage(env, { waId: WA, wamid: 'wamid.tap', body: null, action: { type: 'button', id } })

function stubModel(input: unknown) {
  const fetchMock = vi.fn(async () =>
    Response.json({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'record_recurring', input }] }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('transport gating helpers', () => {
  it('flags recurring requests, and the assistant helper only yields them when recurring is on', () => {
    expect(mayBeRecurringRequest('agregá gasto fijo edesur 25000 todos los 10')).toBe(true)
    expect(mayBeRecurringRequest('pagué la luz')).toBe(true)
    expect(mayBeRecurringRequest('almuerzo 2500')).toBe(false)
    expect(mayBeRecurringRequest('deshacer')).toBe(false)
    expect(mayBeRecurringRequest(null)).toBe(false)
    expect(mayBeAssistantQuestion('pagué la luz')).toBe(true) // old behavior without the flag
    expect(mayBeAssistantQuestion('pagué la luz', true)).toBe(false)
  })
})

describe('processInboundMessage: recurring items', () => {
  it('turns Free users away BEFORE any quota use or model call', async () => {
    const fetchMock = stubModel({})
    const { env, calls } = setup({ plus: false })
    await sendText(env, 'agregá gasto fijo edesur 25000 todos los 10')
    expect(calls.sent).toEqual([REPLY_RECURRING_PLUS_REQUIRED])
    expect(calls.rpc.map((c) => c.fn)).toEqual(['is_plus_user'])
    expect(fetchMock).not.toHaveBeenCalled()

    const pay = setup({ plus: false })
    await sendText(pay.env, 'pagué la luz')
    expect(pay.calls.sent).toEqual([REPLY_PLUS_REQUIRED])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('charges the text-expense quota ONCE, calls the model once and proposes with buttons (nothing written)', async () => {
    const fetchMock = stubModel({
      kind: 'fixed',
      name: 'edesur',
      amount: 25000,
      currency: 'ARS',
      period: 'monthly',
      due_day: 10,
      due_month: null,
    })
    const { env, calls } = setup()
    await sendText(env, 'agregá gasto fijo edesur 25000 todos los 10')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const quota = calls.rpc.filter((c) => c.fn === 'consume_ai_quota_for')
    expect(quota).toEqual([
      { fn: 'consume_ai_quota_for', args: { p_user: USER, p_feature: 'whatsapp_expense', p_daily_limit: 30 } },
    ])
    expect(calls.rpc.filter((c) => c.fn === 'create_whatsapp_pending_action')).toHaveLength(1)
    expect(calls.buttons).toHaveLength(1)
    expect(calls.buttons[0]?.ids).toEqual([`rec:ok:${PENDING}`, `rec:no:${PENDING}`])
    expect(calls.scopedRpc).toHaveLength(0) // nothing is written before the tap
    expect(calls.sent).toHaveLength(0)
  })

  it('a "pagué ..." that matches no fixed expense continues as a normal expense, charged once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchMock = vi.fn(async () => new Response('{}', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    const { env, calls } = setup()
    await sendText(env, 'pagué 2500 de taxi')
    expect(calls.rpc.filter((c) => c.fn === 'consume_ai_quota_for')).toHaveLength(1)
    expect(calls.rpc.filter((c) => c.fn === 'create_whatsapp_pending_action')).toHaveLength(0)
    expect(calls.sent).toEqual([REPLY_MODEL_UNAVAILABLE]) // the plain expense model call was attempted
  })

  it('without the bridge (Meta, Twilio) the same text keeps being read as an expense', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    const { env, calls } = setup({ withBridge: false })
    await sendText(env, 'agregá gasto fijo edesur 25000 todos los 10')
    expect(calls.rpc.map((c) => c.fn)).toEqual(['consume_ai_quota_for'])
    expect(calls.rpc[0]?.args.p_feature).toBe('whatsapp_expense')
    expect(calls.buttons).toHaveLength(0)
  })

  it('Confirmar from the linked number claims the action and runs the RPC through the user session', async () => {
    const { env, calls } = setup({
      claimRow: {
        kind: 'fixed_create',
        payload: {
          name: 'Edesur',
          kind_id: 'luz',
          amount_cents: 2_500_000,
          period: 'monthly',
          next_on: '2027-01-10',
          account_id: ACC,
          account_name: 'Santander',
          category_id: CAT,
          category_name: 'Servicios',
        },
      },
    })
    await tap(env, `rec:ok:${PENDING}`)
    expect(calls.rpc).toEqual([
      { fn: 'claim_whatsapp_pending_action', args: { p_id: PENDING, p_user: USER, p_decision: 'confirmed' } },
    ])
    expect(calls.scopedRpc).toEqual(['create_fixed_expense'])
    expect(calls.sent[0]).toContain('Listo, creé el gasto fijo Edesur')
  })

  it('an expired, used or foreign action (the database returns no row) answers generically and runs nothing', async () => {
    const { env, calls } = setup({ claimRow: null })
    await tap(env, `rec:ok:${PENDING}`)
    expect(calls.sent).toEqual([REPLY_RECURRING_EXPIRED])
    expect(calls.scopedRpc).toHaveLength(0)
  })

  it('an unlinked number tapping the button gets the link notice and nothing is claimed', async () => {
    const { env, calls } = setup({ linked: false })
    await tap(env, `rec:ok:${PENDING}`)
    expect(calls.sent).toEqual([REPLY_NOT_LINKED])
    expect(calls.rpc).toHaveLength(0)
  })

  it('the button means nothing on a transport without the bridge', async () => {
    const { env, calls } = setup({ withBridge: false })
    await tap(env, `rec:ok:${PENDING}`)
    expect(calls.sent).toEqual([REPLY_BUTTON_UNKNOWN])
    expect(calls.rpc).toHaveLength(0)
  })
})
