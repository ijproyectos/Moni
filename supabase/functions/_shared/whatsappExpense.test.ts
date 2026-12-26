import {
  formatConfirmationReply,
  formatPesos,
  isUndoCommand,
  LINK_MAX_FAILED_ATTEMPTS,
  parseLinkCommand,
  pickFallbackCategoryId,
  processInboundMessage,
  REPLY_LINK_ALREADY_LINKED,
  REPLY_LINK_DONE,
  REPLY_LINK_FAILED,
  REPLY_LINK_INVALID,
  REPLY_LINK_RATE_LIMITED,
  REPLY_NOT_LINKED,
  type AdminClient,
  type ConfirmedMovement,
} from './whatsappExpense.ts'
import type { CategoryRef, ParsedMovement } from '../parse-movements/lib.ts'

describe('isUndoCommand', () => {
  it('matches "deshacer"/"borrar" case- and whitespace-insensitively, nothing else', () => {
    expect(isUndoCommand('deshacer')).toBe(true)
    expect(isUndoCommand('  Deshacer  ')).toBe(true)
    expect(isUndoCommand('BORRAR')).toBe(true)
    expect(isUndoCommand('deshacer el gasto')).toBe(false)
    expect(isUndoCommand('')).toBe(false)
  })
})

describe('formatPesos', () => {
  it('formats whole and fractional pesos the Argentine way', () => {
    expect(formatPesos(1_234_50)).toBe('$1.234,50')
    expect(formatPesos(1_500_00)).toBe('$1.500')
    expect(formatPesos(50)).toBe('$0,50')
  })
})

describe('pickFallbackCategoryId', () => {
  const categories: CategoryRef[] = [
    { id: 'sueldo', name: 'Sueldo', kind: 'income' },
    { id: 'comida', name: 'Comida', kind: 'expense' },
    { id: 'otros-expense', name: 'Otros', kind: 'expense' },
    { id: 'otros-income', name: 'otros', kind: 'income' }, // case-insensitive match on purpose
  ]

  it('prefers "otros" among categories of the requested kind', () => {
    expect(pickFallbackCategoryId(categories, 'expense')).toBe('otros-expense')
    expect(pickFallbackCategoryId(categories, 'income')).toBe('otros-income')
  })

  it('falls back to the first (oldest) category of that kind when there is no "otros"', () => {
    const noOtros: CategoryRef[] = [
      { id: 'first', name: 'Super', kind: 'expense' },
      { id: 'second', name: 'Transporte', kind: 'expense' },
    ]
    expect(pickFallbackCategoryId(noOtros, 'expense')).toBe('first')
  })

  it('returns null when there is no category of that kind at all', () => {
    expect(pickFallbackCategoryId([], 'expense')).toBeNull()
    expect(pickFallbackCategoryId([{ id: 'x', name: 'Sueldo', kind: 'income' }], 'expense')).toBeNull()
  })
})

describe('formatConfirmationReply', () => {
  function movement(overrides: Partial<ParsedMovement> = {}): ParsedMovement {
    return {
      kind: 'expense',
      amountCents: 1_500_00,
      note: null,
      categoryId: 'comida',
      accountId: 'cuenta-1',
      occurredOn: '2026-11-21',
      confidence: 0.9,
      ...overrides,
    }
  }

  it('confirms a single expense with its category and an undo hint', () => {
    const items: ConfirmedMovement[] = [{ movement: movement(), categoryName: 'Comida' }]
    expect(formatConfirmationReply(items)).toBe(
      'Cargué $1.500 en Comida 🐱.\nSi me equivoqué, respondé "deshacer".',
    )
  })

  it('includes the note and handles income wording', () => {
    const items: ConfirmedMovement[] = [
      { movement: movement({ note: 'nafta' }), categoryName: 'Auto' },
      { movement: movement({ kind: 'income', amountCents: 50_000_00, note: null }), categoryName: 'Sueldo' },
    ]
    const text = formatConfirmationReply(items)
    expect(text).toContain('Cargué $1.500 en Auto (nafta) 🐱.')
    expect(text).toContain('Cargué un ingreso de $50.000 🐱.')
  })
})

describe('parseLinkCommand', () => {
  it('reads "VINCULAR <code>" ignoring case, spacing and dashes inside the code', () => {
    expect(parseLinkCommand('VINCULAR ABCD2345')).toEqual({ code: 'ABCD2345' })
    expect(parseLinkCommand('  vincular   abcd-2345 ')).toEqual({ code: 'ABCD2345' })
    expect(parseLinkCommand('Vincular ABCD 2345')).toEqual({ code: 'ABCD2345' })
  })

  it('returns an empty code when the keyword has no usable code, and null for anything else', () => {
    expect(parseLinkCommand('vincular')).toEqual({ code: '' })
    expect(parseLinkCommand('vincular ABC')).toEqual({ code: '' })
    expect(parseLinkCommand('vincular 0OIL0OIL')).toEqual({ code: '' }) // ambiguous characters are never issued
    expect(parseLinkCommand('vinculado ABCD2345')).toBeNull()
    expect(parseLinkCommand('almuerzo 2500')).toBeNull()
    expect(parseLinkCommand('')).toBeNull()
  })
})

describe('processInboundMessage: linking a number with "VINCULAR <code>"', () => {
  const WA = '5491155556666'
  const CODE = 'ABCD2345'

  interface FakeOptions {
    linkedUserId?: string | null
    failedAttempts?: number
    consumeResult?: string
    consumeError?: boolean
  }

  function setup(options: FakeOptions = {}) {
    const calls = { rpc: [] as Array<{ fn: string; args: unknown }>, attemptInserts: 0, sent: [] as string[] }
    const admin = {
      from(table: string) {
        if (table === 'whatsapp_links') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: options.linkedUserId ? { user_id: options.linkedUserId } : null,
                  error: null,
                }),
              }),
            }),
          }
        }
        if (table === 'whatsapp_link_attempts') {
          return {
            select: () => ({
              eq: () => ({
                gte: async () => ({ count: options.failedAttempts ?? 0, error: null }),
              }),
            }),
            insert: async () => {
              calls.attemptInserts += 1
              return { error: null }
            },
          }
        }
        throw new Error(`unexpected table ${table}`)
      },
      rpc: async (fn: string, args: unknown) => {
        calls.rpc.push({ fn, args })
        if (options.consumeError) return { data: null, error: { code: 'XX000' } }
        return { data: options.consumeResult ?? 'linked', error: null }
      },
    } as unknown as AdminClient
    const env = {
      admin,
      anthropicKey: undefined,
      sendReply: async (_to: string, text: string) => {
        calls.sent.push(text)
      },
      logLabel: 'test',
    }
    return { env, calls }
  }

  const send = (env: ReturnType<typeof setup>['env'], body: string | null) =>
    processInboundMessage(env, { waId: WA, wamid: 'wamid.1', body })

  it('links the number with a valid code and confirms', async () => {
    const { env, calls } = setup({ consumeResult: 'linked' })
    await send(env, `vincular ${CODE.toLowerCase()}`)
    expect(calls.rpc).toEqual([{ fn: 'consume_whatsapp_link_code', args: { p_code: CODE, p_wa_id: WA } }])
    expect(calls.sent).toEqual([REPLY_LINK_DONE])
    expect(calls.attemptInserts).toBe(0)
  })

  it.each(['expired', 'already used', 'unknown'])(
    'answers the same generic message for a %s code and counts a failed attempt',
    async () => {
      // The database returns 'invalid' for all three: nothing leaks about which codes exist.
      const { env, calls } = setup({ consumeResult: 'invalid' })
      await send(env, `VINCULAR ${CODE}`)
      expect(calls.sent).toEqual([REPLY_LINK_INVALID])
      expect(calls.attemptInserts).toBe(1)
    },
  )

  it('rejects a malformed code without calling the database consume and counts the attempt', async () => {
    const { env, calls } = setup()
    await send(env, 'vincular 123')
    expect(calls.rpc).toHaveLength(0)
    expect(calls.sent).toEqual([REPLY_LINK_INVALID])
    expect(calls.attemptInserts).toBe(1)
  })

  it('stops checking codes after too many failed attempts', async () => {
    const { env, calls } = setup({ failedAttempts: LINK_MAX_FAILED_ATTEMPTS })
    await send(env, `VINCULAR ${CODE}`)
    expect(calls.rpc).toHaveLength(0)
    expect(calls.sent).toEqual([REPLY_LINK_RATE_LIMITED])
  })

  it('still checks the code one attempt below the limit', async () => {
    const { env, calls } = setup({ failedAttempts: LINK_MAX_FAILED_ATTEMPTS - 1, consumeResult: 'linked' })
    await send(env, `VINCULAR ${CODE}`)
    expect(calls.sent).toEqual([REPLY_LINK_DONE])
  })

  it('does not re-link a number that is already linked (no consume, no AI)', async () => {
    const { env, calls } = setup({ linkedUserId: 'user-1' })
    await send(env, `VINCULAR ${CODE}`)
    expect(calls.rpc).toHaveLength(0)
    expect(calls.sent).toEqual([REPLY_LINK_ALREADY_LINKED])
  })

  it('reports the already-linked reply when the database refuses (number taken / user already linked)', async () => {
    for (const consumeResult of ['wa_taken', 'user_linked']) {
      const { env, calls } = setup({ consumeResult })
      await send(env, `VINCULAR ${CODE}`)
      expect(calls.sent).toEqual([REPLY_LINK_ALREADY_LINKED])
      expect(calls.attemptInserts).toBe(0)
    }
  })

  it('fails with a retry message when the consume RPC errors', async () => {
    const { env, calls } = setup({ consumeError: true })
    await send(env, `VINCULAR ${CODE}`)
    expect(calls.sent).toEqual([REPLY_LINK_FAILED])
  })

  it('keeps answering "not linked" (with the how-to) to any other message from an unlinked number', async () => {
    const { env, calls } = setup()
    await send(env, 'almuerzo 2500')
    expect(calls.sent).toEqual([REPLY_NOT_LINKED])
    expect(calls.rpc).toHaveLength(0)
  })
})

describe('processInboundMessage: currency conversion', () => {
  const CONVERT_WA = '5491155556666'
  const fxRates = {
    reference: { rates: { USD: 0.001, BRL: 0.005 }, updatedAt: '2026-12-23T00:00:01.000Z' },
    card: { sell: 1500, updatedAt: new Date().toISOString() },
  }

  function setup(options: { linked?: boolean; anthropicKey?: string | undefined; rates?: typeof fxRates | null } = {}) {
    const calls = { rpc: [] as string[], tables: [] as string[], sent: [] as string[], rateFetches: 0 }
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
      rpc: async (fn: string) => {
        calls.rpc.push(fn)
        return { data: true, error: null }
      },
    } as unknown as AdminClient
    const env = {
      admin,
      anthropicKey: 'anthropicKey' in options ? options.anthropicKey : 'key',
      fx: {
        getRates: async () => {
          calls.rateFetches += 1
          if (options.rates === null) throw new Error('down')
          return options.rates ?? fxRates
        },
      },
      sendReply: async (_to: string, text: string) => {
        calls.sent.push(text)
      },
      logLabel: 'test',
    }
    return { env, calls }
  }

  const send = (env: ReturnType<typeof setup>['env'], body: string) =>
    processInboundMessage(env, { waId: CONVERT_WA, wamid: 'wamid.1', body })

  it('answers a conversion with no quota, no Plus check and no expense log', async () => {
    const { env, calls } = setup()
    await send(env, 'cuánto son 20 dólares en pesos')
    expect(calls.sent).toEqual([
      '20 dólares ≈ $30.000 (al dólar tarjeta de hoy: $1.500). Es una estimación, no incluye impuestos.',
    ])
    expect(calls.rpc).toEqual([])
    expect(calls.tables).toEqual(['whatsapp_links'])
  })

  it('answers even without an Anthropic key (it is deterministic)', async () => {
    const { env, calls } = setup({ anthropicKey: undefined })
    await send(env, 'voy a gastar 10 reales en una comida, cuántos pesos serían?')
    expect(calls.sent).toHaveLength(1)
    expect(calls.sent[0]).toContain('10 reales ≈ $3.000')
  })

  it('still asks unlinked senders to link first, without fetching rates', async () => {
    const { env, calls } = setup({ linked: false })
    await send(env, 'cuánto son 20 dólares en pesos')
    expect(calls.sent).toEqual([REPLY_NOT_LINKED])
    expect(calls.rateFetches).toBe(0)
  })

  it('answers honestly when the rates are down', async () => {
    const { env, calls } = setup({ rates: null })
    await send(env, 'cuánto son 20 dólares en pesos')
    expect(calls.sent).toEqual([
      'No pude traer la cotización ahora, probá de nuevo en un rato. No te quiero dar un número inventado.',
    ])
  })

  it('ask-backs do not fetch rates', async () => {
    const { env, calls } = setup()
    await send(env, 'cuánto son dólares en pesos')
    expect(calls.sent).toEqual(['¿De cuánto es? Mandame algo como «cuánto son 20 dólares en pesos».'])
    expect(calls.rateFetches).toBe(0)
  })

  it('answers the reverse direction', async () => {
    const { env, calls } = setup()
    await send(env, 'cuántos reales son 10000 pesos')
    expect(calls.sent).toEqual(['$10.000 ≈ 33,33 reales al dólar tarjeta. Es una estimación, no incluye impuestos.'])
  })
})

describe('processInboundMessage: assign an existing expense to a trip', () => {
  const WA = '5491155557777'
  function setup(plus: boolean) {
    const calls = { rpc: [] as string[], sent: [] as string[], assign: 0 }
    const admin = {
      from(table: string) {
        if (table !== 'whatsapp_links') throw new Error(`unexpected table ${table}`)
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: 'u1' }, error: null }) }) }) }
      },
      rpc: async (fn: string) => {
        calls.rpc.push(fn)
        return { data: plus, error: null }
      },
    } as unknown as AdminClient
    const env = {
      admin,
      anthropicKey: 'key',
      assign: {
        scoped: {
          admin: { auth: { admin: { getUserById: async () => (calls.assign++, { data: null, error: { code: 'x' } }) } } },
        } as never,
        sendButtons: async () => true,
      },
      sendReply: async (_to: string, text: string) => {
        calls.sent.push(text)
      },
      logLabel: 'test',
    }
    return { env, calls }
  }
  const text = 'categorizá el gasto de Starbucks como viaje Brasil'

  it('free users are turned away before any user session is opened, with no AI quota', async () => {
    const { env, calls } = setup(false)
    await processInboundMessage(env, { waId: WA, wamid: 'wamid.1', body: text })
    expect(calls.sent).toEqual(['Reclasificar gastos por WhatsApp es una función de Moni Plus.'])
    expect(calls.rpc).toEqual(['is_plus_user'])
    expect(calls.assign).toBe(0)
  })

  it('Plus users reach the flow (a session is requested) and never consume AI quota', async () => {
    const { env, calls } = setup(true)
    await processInboundMessage(env, { waId: WA, wamid: 'wamid.1', body: text })
    expect(calls.rpc).toEqual(['is_plus_user'])
    expect(calls.assign).toBe(1)
  })
})
