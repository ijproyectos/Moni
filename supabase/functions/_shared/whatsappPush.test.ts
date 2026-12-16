import { afterEach, describe, expect, it, vi } from 'vitest'
import { serverToday } from '../parse-movements/lib.ts'
import { processInboundMessage, type AdminClient } from './whatsappExpense.ts'
import type { ExpensePushContent } from './pushUser.ts'

const WA = '5491155556666'

afterEach(() => vi.unstubAllGlobals())

function setup(options: { logRow?: boolean; notifyThrows?: boolean; withNotify?: boolean } = {}) {
  const calls = { sent: [] as string[], pushes: [] as Array<{ userId: string; content: ExpensePushContent }>, tx: 0 }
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
            select: () => ({ eq: async () => ({ count: 0, error: null }) }),
            insert: async () => ({ error: null }),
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
            insert: () => {
              calls.tx += 1
              return { select: () => ({ single: async () => ({ data: { id: `t${calls.tx}` }, error: null }) }) }
            },
            delete: () => ({ eq: async () => ({ error: null }) }),
          }
      }
      throw new Error(`unexpected table ${table}`)
    },
    rpc: async (fn: string) => (fn === 'is_plus_user' ? { data: true, error: null } : { data: 1, error: null }),
  } as unknown as AdminClient
  // Undo needs a richer expense log: patch the table lookup for that one chain.
  const baseFrom = admin.from.bind(admin) as (t: string) => Record<string, unknown>
  ;(admin as unknown as { from: (t: string) => unknown }).from = (table: string) => {
    if (table === 'whatsapp_expense_log' && options.logRow) {
      return {
        select: () => ({
          eq: () => ({
            gte: () => ({
              order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { transaction_id: 't9' }, error: null }) }) }),
            }),
          }),
        }),
      }
    }
    return baseFrom(table)
  }
  const env = {
    admin,
    anthropicKey: 'key',
    sendReply: async (_to: string, text: string) => {
      calls.sent.push(text)
    },
    notifyPush:
      options.withNotify === false
        ? undefined
        : async (userId: string, content: ExpensePushContent) => {
            calls.pushes.push({ userId, content })
            if (options.notifyThrows) throw new Error('boom')
          },
    logLabel: 'test',
  }
  return { env, calls }
}

function stubModel(movements: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'record_movements', input: { movements } }] }))),
  )
}
const movement = (amount: number, note: string) => ({
  kind: 'expense',
  amount,
  note,
  category: 'Comida',
  account: null,
  occurred_on: serverToday(),
  confidence: 0.9,
})
const send = (env: ReturnType<typeof setup>['env'], body: string) => processInboundMessage(env, { waId: WA, wamid: 'wamid.1', body })

describe('WhatsApp core: web push', () => {
  it('notifies exactly once with the detailed content for one expense', async () => {
    const { env, calls } = setup()
    stubModel([movement(2500, 'almuerzo')])
    await send(env, 'almuerzo 2500')
    expect(calls.pushes).toHaveLength(1)
    expect(calls.pushes[0].userId).toBe('u1')
    expect(calls.pushes[0].content.body).toBe('Anoté $2.500 en Comida (almuerzo). Si me equivoqué, lo deshacés desde WhatsApp.')
    expect(calls.pushes[0].content.genericBody).toBe('Anoté un gasto nuevo')
    expect(calls.sent[0]).toContain('Cargué $2.500 en Comida')
  })

  it('sends a single summary push for several movements in one message', async () => {
    const { env, calls } = setup()
    stubModel([movement(100, 'a'), movement(200, 'b'), movement(300, 'c')])
    await send(env, 'a 100, b 200, c 300')
    expect(calls.tx).toBe(3)
    expect(calls.pushes).toHaveLength(1)
    expect(calls.pushes[0].content.body).toBe('Anoté 3 movimientos. Los ves en Actividad.')
  })

  it('does not notify when nothing was recorded', async () => {
    const { env, calls } = setup()
    stubModel([])
    await send(env, 'hola que tal')
    expect(calls.pushes).toHaveLength(0)
  })

  it('does not notify on undo', async () => {
    const { env, calls } = setup({ logRow: true })
    await send(env, 'deshacer')
    expect(calls.sent).toEqual(['Listo, lo deshice.'])
    expect(calls.pushes).toHaveLength(0)
  })

  it('does not notify for an assistant question', async () => {
    const { env, calls } = setup()
    const withAssistant = { ...env, assistant: { ask: async () => 'Gastaste $1.000.' } }
    await send(withAssistant, '¿cuánto gasté este mes?')
    expect(calls.pushes).toHaveLength(0)
  })

  it('still confirms the expense when the push hook throws', async () => {
    const { env, calls } = setup({ notifyThrows: true })
    stubModel([movement(2500, 'almuerzo')])
    await expect(send(env, 'almuerzo 2500')).resolves.toBeUndefined()
    expect(calls.sent[0]).toContain('Cargué $2.500 en Comida')
  })

  it('works unchanged without the dependency (Meta / Twilio)', async () => {
    const { env, calls } = setup({ withNotify: false })
    stubModel([movement(2500, 'almuerzo')])
    await send(env, 'almuerzo 2500')
    expect(calls.sent[0]).toContain('Cargué $2.500 en Comida')
    expect(calls.pushes).toHaveLength(0)
  })
})
