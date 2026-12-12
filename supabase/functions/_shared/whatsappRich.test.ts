import { afterEach, vi } from 'vitest'
import { serverToday } from '../parse-movements/lib.ts'
import {
  buildExpenseCard,
  processInboundMessage,
  REPLY_BUTTON_UNKNOWN,
  REPLY_LINK_DONE,
  REPLY_NOT_LINKED,
  REPLY_UNDO_DONE,
  REPLY_UNDO_EXPIRED,
  UNDO_WINDOW_MS,
  WELCOME_TEXT,
  type AdminClient,
  type ExpenseCard,
  type ExpenseMessage,
} from './whatsappExpense.ts'

const WA = '5491155556666'
const TX_OWN = '11111111-1111-4111-8111-111111111111'
const TX_OTHER = '22222222-2222-4222-8222-222222222222'
const TX_OLD = '33333333-3333-4333-8333-333333333333'

interface LogRow {
  user_id: string
  transaction_id: string
  created_at: string
}

interface Options {
  linked?: boolean
  logRows?: LogRow[]
  consumeResult?: string
}

/** Tiny filterable query: just enough of the supabase-js chain the core uses on whatsapp_expense_log. */
function logQuery(rows: LogRow[], countOnly: boolean) {
  const filters: Array<(row: LogRow) => boolean> = []
  const result = () => rows.filter((row) => filters.every((f) => f(row)))
  const query: Record<string, unknown> = {
    eq(column: keyof LogRow, value: string) {
      filters.push((row) => row[column] === value)
      return query
    },
    gte(column: keyof LogRow, value: string) {
      filters.push((row) => row[column] >= value)
      return query
    },
    order: () => query,
    limit: () => query,
    maybeSingle: async () => ({ data: result()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => resolve({ count: countOnly ? result().length : null, error: null }),
  }
  return query
}

function setup(options: Options = {}) {
  const calls = {
    sent: [] as string[],
    cards: [] as ExpenseCard[],
    welcomes: [] as string[],
    deleted: [] as string[],
    transactions: [] as Array<Record<string, unknown>>,
    rpc: [] as string[],
  }
  const logRows = options.logRows ?? []
  const list = (rows: unknown[]) => ({
    select: () => ({ eq: () => ({ is: () => ({ order: async () => ({ data: rows, error: null }) }) }) }),
  })
  const admin = {
    from(table: string) {
      switch (table) {
        case 'whatsapp_links':
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: options.linked === false ? null : { user_id: 'u1' }, error: null }),
              }),
            }),
          }
        case 'whatsapp_link_attempts':
          return { select: () => ({ eq: () => ({ gte: async () => ({ count: 0, error: null }) }) }), insert: async () => ({ error: null }) }
        case 'whatsapp_expense_log':
          return {
            select: (_cols: string, opts?: { head?: boolean }) => logQuery(logRows, Boolean(opts?.head)),
            insert: async () => ({ error: null }),
          }
        case 'categories':
          return list([{ id: 'c-comida', name: 'Comida', kind: 'expense' }])
        case 'accounts':
          return list([{ id: 'a1', name: 'Efectivo' }])
        case 'transactions':
          return {
            insert: (row: Record<string, unknown>) => {
              calls.transactions.push(row)
              return { select: () => ({ single: async () => ({ data: { id: `t${calls.transactions.length}` }, error: null }) }) }
            },
            delete: () => ({
              eq: async (_column: string, id: string) => {
                calls.deleted.push(id)
                return { error: null }
              },
            }),
          }
      }
      throw new Error(`unexpected table ${table}`)
    },
    rpc: async (fn: string) => {
      calls.rpc.push(fn)
      if (fn === 'consume_whatsapp_link_code') return { data: options.consumeResult ?? 'linked', error: null }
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
  }
  return { env, calls }
}

type Env = ReturnType<typeof setup>['env']
const withRich = (env: Env, calls: ReturnType<typeof setup>['calls'], cardResult = true) => ({
  ...env,
  sendCard: async (_to: string, card: ExpenseCard) => {
    calls.cards.push(card)
    return cardResult
  },
  sendWelcome: async (_to: string, text: string) => {
    calls.welcomes.push(text)
  },
})

afterEach(() => vi.unstubAllGlobals())

describe('welcome after linking', () => {
  const linkMessage: ExpenseMessage = { waId: WA, wamid: 'w1', body: 'vincular ABCD2345' }

  it('sends the usual confirmation first, then the welcome', async () => {
    const { env, calls } = setup({ linked: false })
    await processInboundMessage(withRich(env, calls), linkMessage)
    expect(calls.sent).toEqual([REPLY_LINK_DONE])
    expect(calls.welcomes).toEqual([WELCOME_TEXT])
    expect(WELCOME_TEXT).toContain('Soy Moni')
    expect(WELCOME_TEXT.length).toBeLessThanOrEqual(1024)
  })

  it('does not send a welcome when the link is refused', async () => {
    const { env, calls } = setup({ linked: false, consumeResult: 'invalid' })
    await processInboundMessage(withRich(env, calls), linkMessage)
    expect(calls.welcomes).toEqual([])
  })

  it('keeps the transport without sendWelcome exactly as before', async () => {
    const { env, calls } = setup({ linked: false })
    await processInboundMessage(env, linkMessage)
    expect(calls.sent).toEqual([REPLY_LINK_DONE])
  })

  it('a failing welcome never breaks the link flow', async () => {
    const { env, calls } = setup({ linked: false })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await processInboundMessage(
      { ...env, sendWelcome: async () => { throw new Error('boom') } },
      linkMessage,
    )
    expect(calls.sent).toEqual([REPLY_LINK_DONE])
    error.mockRestore()
  })
})

describe('expense card', () => {
  function stubModel(movements: unknown[]) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'record_movements', input: { movements } }] }))),
    )
  }
  const movement = (overrides: Record<string, unknown> = {}) => ({
    kind: 'expense', amount: 2500, note: 'almuerzo', category: 'Comida', account: null, occurred_on: serverToday(), confidence: 0.9, ...overrides,
  })
  const send = (env: Env) => processInboundMessage(env, { waId: WA, wamid: 'w-exp', body: 'almuerzo 2500' })

  it('sends the card (not the text) with an undo button bound to the transaction', async () => {
    const { env, calls } = setup()
    stubModel([movement()])
    await send(withRich(env, calls))
    expect(calls.sent).toEqual([])
    expect(calls.cards).toEqual([
      {
        body: 'Cargué $2.500 en Comida (almuerzo) 🐱.',
        footer: 'Podés deshacerlo por 10 min',
        undoButton: { id: 'undo:t1', title: 'Deshacer' },
      },
    ])
  })

  it('falls back to the plain text when the card could not be delivered', async () => {
    const { env, calls } = setup()
    stubModel([movement()])
    await send(withRich(env, calls, false))
    expect(calls.sent).toEqual(['Cargué $2.500 en Comida (almuerzo) 🐱.\nSi me equivoqué, respondé "deshacer".'])
  })

  it('falls back to the plain text when sendCard throws', async () => {
    const { env, calls } = setup()
    stubModel([movement()])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await send({ ...env, sendCard: async () => { throw new Error('boom') } })
    expect(calls.sent).toHaveLength(1)
    error.mockRestore()
  })

  it('without sendCard (Meta/Twilio) the text is unchanged', async () => {
    const { env, calls } = setup()
    stubModel([movement()])
    await send(env)
    expect(calls.sent).toEqual(['Cargué $2.500 en Comida (almuerzo) 🐱.\nSi me equivoqué, respondé "deshacer".'])
  })

  it('summarizes several movements with one button that undoes the last one', () => {
    const base = { amountCents: 100_00, note: null, categoryId: 'c', accountId: 'a', confidence: 0.9 } as const
    const card = buildExpenseCard(
      [
        { movement: { ...base, kind: 'expense', occurredOn: '2026-11-20' }, categoryName: 'Comida' },
        { movement: { ...base, kind: 'income', occurredOn: '2026-11-21' }, categoryName: 'Sueldo' },
      ],
      'tx-last',
      '2026-11-21',
    )
    expect(card.body).toBe('Cargué $100 en Comida 🐱. Fecha: 20/11.\nCargué un ingreso de $100 🐱.')
    expect(card.undoButton).toEqual({ id: 'undo:tx-last', title: 'Deshacer el último' })
  })
})

describe('undo button', () => {
  const now = Date.now()
  const rows: LogRow[] = [
    { user_id: 'u1', transaction_id: TX_OWN, created_at: new Date(now - 60_000).toISOString() },
    { user_id: 'u2', transaction_id: TX_OTHER, created_at: new Date(now - 60_000).toISOString() },
    { user_id: 'u1', transaction_id: TX_OLD, created_at: new Date(now - UNDO_WINDOW_MS - 60_000).toISOString() },
  ]
  const tap = (env: Env, id: string, wamid = 'w-btn') =>
    processInboundMessage(env, { waId: WA, wamid, body: null, action: { type: 'button', id } })

  it('undoes the tapped transaction of the linked user', async () => {
    const { env, calls } = setup({ logRows: rows })
    await tap(env, `undo:${TX_OWN}`)
    expect(calls.deleted).toEqual([TX_OWN])
    expect(calls.sent).toEqual([REPLY_UNDO_DONE])
    expect(calls.rpc).toEqual([]) // no quota, no plus check
  })

  it('refuses a transaction that belongs to someone else', async () => {
    const { env, calls } = setup({ logRows: rows })
    await tap(env, `undo:${TX_OTHER}`)
    expect(calls.deleted).toEqual([])
    expect(calls.sent).toEqual([REPLY_UNDO_EXPIRED])
  })

  it('refuses a transaction outside the 10 minute window', async () => {
    const { env, calls } = setup({ logRows: rows })
    await tap(env, `undo:${TX_OLD}`)
    expect(calls.deleted).toEqual([])
    expect(calls.sent).toEqual([REPLY_UNDO_EXPIRED])
  })

  it.each(['hola', 'undo:', 'undo:123', `undo:${TX_OWN}; drop`, 'redo:' + TX_OWN])('ignores unknown id %s politely', async (id) => {
    const { env, calls } = setup({ logRows: rows })
    await tap(env, id)
    expect(calls.deleted).toEqual([])
    expect(calls.sent).toEqual([REPLY_BUTTON_UNKNOWN])
  })

  it('answers "not linked" to an unlinked number', async () => {
    const { env, calls } = setup({ linked: false, logRows: rows })
    await tap(env, `undo:${TX_OWN}`)
    expect(calls.deleted).toEqual([])
    expect(calls.sent).toEqual([REPLY_NOT_LINKED])
  })

  it('a repeated tap deletes once: the second one finds nothing to undo', async () => {
    const live = rows.map((row) => ({ ...row }))
    const { env, calls } = setup({ logRows: live })
    // The real database cascades the log row away when the transaction is deleted; mimic that.
    const originalFrom = env.admin.from.bind(env.admin)
    ;(env.admin as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      const builder = originalFrom(table as never) as Record<string, unknown>
      if (table !== 'transactions') return builder
      return {
        ...builder,
        delete: () => ({
          eq: async (_c: string, id: string) => {
            calls.deleted.push(id)
            const index = live.findIndex((row) => row.transaction_id === id)
            if (index >= 0) live.splice(index, 1)
            return { error: null }
          },
        }),
      }
    }
    await tap(env, `undo:${TX_OWN}`, 'w-1')
    await tap(env, `undo:${TX_OWN}`, 'w-1')
    expect(calls.deleted).toEqual([TX_OWN])
    expect(calls.sent).toEqual([REPLY_UNDO_DONE, REPLY_UNDO_EXPIRED])
  })
})
