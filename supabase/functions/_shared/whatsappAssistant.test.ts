import { afterEach, vi } from 'vitest'
import {
  mayBeAssistantQuestion,
  processInboundMessage,
  REPLY_ASSISTANT_PLUS_REQUIRED,
  REPLY_ASSISTANT_QUOTA_EXCEEDED,
  REPLY_MODEL_UNAVAILABLE,
  REPLY_NOT_LINKED,
  type AdminClient,
  type ExpenseMedia,
} from './whatsappExpense.ts'
import { askAssistant, REPLY_ASSISTANT_DATA_FAILED, REPLY_ASSISTANT_TIMEOUT, REPLY_ASSISTANT_UNAVAILABLE } from './whatsappAssistant.ts'
import type { UserScopedDeps } from './userScopedClient.ts'
import type { Db } from '../insights-chat/tools.ts'

const WA = '5491155556666'

afterEach(() => vi.restoreAllMocks())

function setup(options: { plus?: boolean; quotaError?: string; linked?: boolean; askThrows?: boolean } = {}) {
  const calls = {
    rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    tables: [] as string[],
    sent: [] as string[],
    asked: [] as Array<{ userId: string; text: string }>,
  }
  const admin = {
    from(table: string) {
      calls.tables.push(table)
      if (table === 'whatsapp_links') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: options.linked === false ? null : { user_id: 'u1' }, error: null }),
            }),
          }),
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
    assistant: {
      ask: async (userId: string, text: string) => {
        calls.asked.push({ userId, text })
        if (options.askThrows) throw new Error('boom')
        return 'Gastaste $1.000.'
      },
    },
    sendReply: async (_to: string, text: string) => {
      calls.sent.push(text)
    },
    logLabel: 'test',
  }
  return { env, calls }
}

const send = (env: ReturnType<typeof setup>['env'], body: string | null, media?: ExpenseMedia) =>
  processInboundMessage(env, { waId: WA, wamid: 'wamid.1', body, ...(media ? { media } : {}) })

const voice = (transcript: string): ExpenseMedia => ({
  kind: 'audio',
  mimeType: 'audio/ogg',
  byteSize: 1000,
  transcript,
  caption: null,
  fetchBytes: async () => ({ ok: false, reason: 'failed' }),
})

describe('mayBeAssistantQuestion', () => {
  it('is true for questions, false for expenses, commands and non-text', () => {
    expect(mayBeAssistantQuestion('cuánto gasté este mes')).toBe(true)
    expect(mayBeAssistantQuestion('hola')).toBe(true)
    expect(mayBeAssistantQuestion('almuerzo 2500')).toBe(false)
    expect(mayBeAssistantQuestion('vincular')).toBe(false)
    expect(mayBeAssistantQuestion('deshacer')).toBe(false)
    expect(mayBeAssistantQuestion('borrar')).toBe(false)
    expect(mayBeAssistantQuestion(null)).toBe(false)
  })
})

describe('processInboundMessage: questions go to the assistant', () => {
  it('checks Plus, charges ONE shared insights_chat use, asks as the linked user and replies with the answer', async () => {
    const { env, calls } = setup()
    await send(env, 'cuánto gasté en comida este mes')
    expect(calls.rpc.map((c) => c.fn)).toEqual(['is_plus_user', 'consume_ai_quota_for'])
    expect(calls.rpc[1].args).toEqual({ p_user: 'u1', p_feature: 'insights_chat', p_daily_limit: 30 })
    expect(calls.asked).toEqual([{ userId: 'u1', text: 'cuánto gasté en comida este mes' }])
    expect(calls.sent).toEqual(['Gastaste $1.000.'])
  })

  it('turns Free users away before charging or asking', async () => {
    const { env, calls } = setup({ plus: false })
    await send(env, 'resumen')
    expect(calls.rpc.map((c) => c.fn)).toEqual(['is_plus_user'])
    expect(calls.asked).toHaveLength(0)
    expect(calls.sent).toEqual([REPLY_ASSISTANT_PLUS_REQUIRED])
  })

  it('maps quota errors to the assistant wording and never asks', async () => {
    const quota = setup({ quotaError: 'ai_quota_exceeded' })
    await send(quota.env, 'resumen')
    expect(quota.calls.sent).toEqual([REPLY_ASSISTANT_QUOTA_EXCEEDED])
    expect(quota.calls.asked).toHaveLength(0)
    const plusReq = setup({ quotaError: 'plus_required' })
    await send(plusReq.env, 'resumen')
    expect(plusReq.calls.sent).toEqual([REPLY_ASSISTANT_PLUS_REQUIRED])
  })

  it('answers with a generic error when the bridge throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { env, calls } = setup({ askThrows: true })
    await send(env, 'resumen')
    expect(calls.sent).toEqual([REPLY_MODEL_UNAVAILABLE])
  })

  it('keeps loading expenses exactly as before (never reaches the assistant)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const text of ['almuerzo 2500', 'uber 8000', 'cobré 50000']) {
      const { env, calls } = setup()
      env.admin.from = ((table: string) => {
        if (table === 'whatsapp_links') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: 'u1' }, error: null }) }) }) }
        if (table === 'whatsapp_expense_log') return { select: () => ({ eq: async () => ({ count: 1, error: null }) }) } // already processed: stops
        throw new Error(`unexpected table ${table}`)
      }) as never
      await send(env, text)
      expect(calls.asked).toHaveLength(0)
    }
  })

  it('without a bridge (Meta/Twilio) questions are not routed: no assistant quota, expense path as before', async () => {
    const { env, calls } = setup()
    const { assistant: _unused, ...withoutBridge } = env
    void _unused
    withoutBridge.admin.from = ((table: string) => {
      if (table === 'whatsapp_links') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: 'u1' }, error: null }) }) }) }
      if (table === 'whatsapp_expense_log') return { select: () => ({ eq: async () => ({ count: 1, error: null }) }) }
      throw new Error(`unexpected table ${table}`)
    }) as never
    await send(withoutBridge, 'cuánto gasté este mes')
    expect(calls.rpc.some((c) => c.args.p_feature === 'insights_chat')).toBe(false)
    expect(calls.asked).toHaveLength(0)
  })

  it('does not route "deshacer" or an unlinked number to the assistant', async () => {
    const unlinked = setup({ linked: false })
    await send(unlinked.env, 'cuánto gasté')
    expect(unlinked.calls.sent).toEqual([REPLY_NOT_LINKED])
    expect(unlinked.calls.asked).toHaveLength(0)
  })

  it('routes a voice transcript with the same rule: one shared use, Plus checked once', async () => {
    const { env, calls } = setup()
    await send(env, null, voice('cuánto me queda para el mes'))
    expect(calls.rpc.map((c) => c.fn)).toEqual(['is_plus_user', 'consume_ai_quota_for'])
    expect(calls.rpc[1].args.p_feature).toBe('insights_chat')
    expect(calls.sent).toEqual(['Gastaste $1.000.'])
  })

  it('a voice transcript that says "deshacer" is a question-like text, never an undo command', async () => {
    const { env, calls } = setup()
    await send(env, null, voice('deshacer'))
    expect(calls.tables).not.toContain('transactions')
  })
})

describe('askAssistant', () => {
  const scopedOk = (): UserScopedDeps<Db> => ({
    admin: {
      auth: {
        admin: {
          getUserById: async () => ({ data: { user: { id: 'u1', email: 'a@b.c', email_confirmed_at: 'x' } }, error: null }),
          generateLink: async () => ({ data: { properties: { hashed_token: 'h' } }, error: null }),
          signOut: async () => ({ error: null }),
        },
      },
    },
    createAnonClient: () => ({
      auth: { verifyOtp: async () => ({ data: { session: { access_token: 't', user: { id: 'u1' } } }, error: null }) },
    }),
    createDataClient: () =>
      ({
        from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
        rpc: async () => ({ data: null, error: null }),
      }) as unknown as Db,
    log: () => {},
  })
  const textResponse = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] })
  const base = { anthropicKey: 'k', today: () => '2026-12-12' }

  it('returns the model answer as WhatsApp text (double bold -> single), from ONE user message', async () => {
    const seen: unknown[] = []
    const reply = await askAssistant(
      { ...base, scoped: scopedOk(), callModel: async (body) => (seen.push(body), textResponse('Gastaste **$1.000**.')) },
      'u1',
      'cuánto gasté',
    )
    expect(reply).toBe('Gastaste *$1.000*.')
    const sent = seen[0] as { system: string; messages: Array<{ role: string }> }
    expect(JSON.stringify(sent.system)).toContain('This reply goes to WhatsApp')
    expect(sent.messages).toHaveLength(1)
    expect(sent.messages[0].role).toBe('user')
  })

  it('keeps single-asterisk bold, strips unbalanced ones and other markdown', async () => {
    const reply = await askAssistant(
      {
        ...base,
        scoped: scopedOk(),
        callModel: async () => textResponse('## Jon\nvenís bien: gastaste *US$ 1.200* y te quedan **US$ 800** *roto'),
      },
      'u1',
      'cómo vengo',
    )
    expect(reply).toBe('Jon\nvenís bien: gastaste *US$ 1.200* y te quedan *US$ 800* roto')
  })

  it('answers the generic data message (no model call) when the session fails', async () => {
    const scoped = scopedOk()
    scoped.createAnonClient = () => ({ auth: { verifyOtp: async () => ({ data: null, error: { code: 'x' } }) } })
    const callModel = vi.fn()
    expect(await askAssistant({ ...base, scoped, callModel }, 'u1', 'hola')).toBe(REPLY_ASSISTANT_DATA_FAILED)
    expect(callModel).not.toHaveBeenCalled()
  })

  it('aborts when the session belongs to another user (no model call)', async () => {
    const scoped = scopedOk()
    scoped.createAnonClient = () => ({
      auth: { verifyOtp: async () => ({ data: { session: { access_token: 't', user: { id: 'other' } } }, error: null }) },
    })
    const callModel = vi.fn()
    expect(await askAssistant({ ...base, scoped, callModel }, 'u1', 'hola')).toBe(REPLY_ASSISTANT_DATA_FAILED)
    expect(callModel).not.toHaveBeenCalled()
  })

  it('maps model failure and timeout to short replies', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await askAssistant({ ...base, scoped: scopedOk(), callModel: async () => null }, 'u1', 'hola')).toBe(
      REPLY_ASSISTANT_UNAVAILABLE,
    )
    let t = 0
    const timedOut = await askAssistant(
      { ...base, scoped: scopedOk(), callModel: async () => null, now: () => (t += 60_000) },
      'u1',
      'hola',
    )
    expect(timedOut).toBe(REPLY_ASSISTANT_TIMEOUT)
  })
})
