import { describe, expect, it, vi } from 'vitest'
import type { UserScopedDeps } from './userScopedClient.ts'
import {
  assignButtonId,
  handleAssignButton,
  handleAssignText,
  isAssignButton,
  REPLY_ASSIGN_GONE,
  REPLY_ASSIGN_GROUP_APP,
  type AssignDb,
  type AssignDeps,
  type AssignQuery,
} from './whatsappAssign.ts'

const USER = '11111111-1111-1111-1111-111111111111'
const OTHER = '99999999-9999-9999-9999-999999999999'
const TX_A = 'aaaaaaaa-0000-0000-0000-000000000001'
const TX_B = 'aaaaaaaa-0000-0000-0000-000000000002'
const TX_OTHER = 'aaaaaaaa-0000-0000-0000-000000000003'
const TRIP = 'bbbbbbbb-0000-0000-0000-000000000001'
const GROUP = 'cccccccc-0000-0000-0000-000000000001'
const TODAY = '2026-12-26'

type Row = Record<string, unknown>
interface Call {
  table: string
  op: 'select' | 'update' | 'insert' | 'delete' | 'rpc'
  values?: Row
  filters: Array<[string, unknown]>
}

interface World {
  transactions: Row[]
  trips: Row[]
  groups: Row[]
}

function tx(id: string, note: string, amount: number, day: string, extra: Row = {}): Row {
  return { id, owner_id: USER, kind: 'expense', status: 'posted', note, amount, occurred_on: day, trip_id: null, ...extra }
}

function makeWorld(over: Partial<World> = {}): World {
  return {
    transactions: [
      tx(TX_A, 'Starbucks', 12000, '2026-12-20'),
      tx(TX_OTHER, 'Starbucks', 99000, '2026-12-25', { owner_id: OTHER }), // somebody else's: never visible
    ],
    trips: [{ id: TRIP, owner_id: USER, name: 'Brasil', archived_at: null }],
    groups: [],
    ...over,
  }
}

function makeEnv(world: World, options: { buttonsOk?: boolean; updateError?: boolean; scopedFails?: boolean } = {}) {
  const calls: Call[] = []
  const sent: string[] = []
  const buttons: Array<{ body: string; buttons: Array<{ id: string; title: string }> }> = []
  const sessions = { opened: 0, revoked: 0 }

  function builder(table: string): AssignQuery {
    const call: Call = { table, op: 'select', filters: [] }
    calls.push(call)
    const q: AssignQuery = {
      select: () => q,
      update: (values) => {
        call.op = 'update'
        call.values = values
        return q
      },
      eq: (c, v) => (call.filters.push([c, v]), q),
      is: (c, v) => (call.filters.push([c, v]), q),
      gte: () => q,
      order: () => q,
      limit: () => q,
      then: ((resolve: (v: { data: unknown; error: unknown }) => unknown) => {
        const rows = (world[table as keyof World] ?? []).filter((row) =>
          call.filters.every(([c, v]) => (v === null ? row[c] == null : row[c] === v)),
        )
        if (call.op === 'update') {
          if (options.updateError) return Promise.resolve({ data: null, error: { code: '42501' } }).then(resolve)
          for (const row of rows) Object.assign(row, call.values)
          return Promise.resolve({ data: rows.map((r) => ({ id: r.id })), error: null }).then(resolve)
        }
        return Promise.resolve({ data: rows, error: null }).then(resolve)
      }) as AssignQuery['then'],
    }
    return q
  }

  const db: AssignDb = {
    from: builder,
    rpc: (fn) => {
      calls.push({ table: fn, op: 'rpc', filters: [] })
      return Promise.resolve({ data: world.groups, error: null })
    },
  }
  const scoped: UserScopedDeps<AssignDb> = {
    admin: {
      auth: {
        admin: {
          getUserById: async () => ({
            data: options.scopedFails ? null : { user: { id: USER, email: 'a@example.com', email_confirmed_at: '2026-01-01' } },
            error: options.scopedFails ? { code: 'x' } : null,
          }),
          generateLink: async () => ({ data: { properties: { hashed_token: 'h' } }, error: null }),
          signOut: async () => {
            sessions.revoked += 1
            return { error: null }
          },
        },
      },
    },
    createAnonClient: () => ({
      auth: {
        verifyOtp: async () => {
          sessions.opened += 1
          return { data: { session: { access_token: 't', user: { id: USER } } }, error: null }
        },
      },
    }),
    createDataClient: () => db,
    log: () => {},
  }
  const deps: AssignDeps = {
    scoped,
    sendReply: async (text) => void sent.push(text),
    sendButtons: async (body, btns) => {
      buttons.push({ body, buttons: [...btns] })
      return options.buttonsOk !== false
    },
    logLabel: 'test',
    today: () => TODAY,
  }
  return { deps, calls, sent, buttons, sessions }
}

const writes = (calls: Call[]) => calls.filter((c) => c.op === 'update' || c.op === 'insert' || c.op === 'delete')

describe('single trip match', () => {
  it('links only that user\'s transaction (trip_id only), no insert, direct confirmation', async () => {
    const world = makeWorld()
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'moni categorizá el gasto de Starbucks como viaje Brasil')

    expect(env.sent).toEqual(['Listo, el gasto de Starbucks ($12.000) quedó en el viaje Brasil.'])
    const w = writes(env.calls)
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({ table: 'transactions', op: 'update', values: { trip_id: TRIP } })
    expect(w[0]?.filters).toEqual(
      expect.arrayContaining([['id', TX_A], ['owner_id', USER], ['kind', 'expense'], ['status', 'posted']]),
    )
    // The amount, account and the other user's row are untouched; nothing was added.
    expect(world.transactions).toHaveLength(2)
    expect(world.transactions[0]).toMatchObject({ amount: 12000, trip_id: TRIP })
    expect(world.transactions[1]).toMatchObject({ trip_id: null, amount: 99000 })
    expect(env.sessions).toEqual({ opened: 1, revoked: 1 })
  })

  it('matches accents and case, and partial names', async () => {
    const world = makeWorld({ trips: [{ id: TRIP, owner_id: USER, name: 'Perú 2027', archived_at: null }] })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como VIAJE peru')
    expect(env.sent[0]).toContain('quedó en el viaje Perú 2027')
  })

  it('every query is filtered by the caller (owner_id) and another user\'s trip is invisible', async () => {
    const world = makeWorld({ trips: [{ id: TRIP, owner_id: OTHER, name: 'Brasil', archived_at: null }] })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Brasil')
    expect(writes(env.calls)).toHaveLength(0)
    expect(env.sent[0]).toContain('No encontré un viaje ni un grupo')
    for (const c of env.calls.filter((x) => x.op === 'select' && x.table !== 'get_my_groups')) {
      expect(c.filters).toContainEqual(['owner_id', USER])
    }
  })

  it('does not rewrite an expense that is already in that trip', async () => {
    const world = makeWorld()
    world.transactions[0] = tx(TX_A, 'Starbucks', 12000, '2026-12-20', { trip_id: TRIP })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Brasil')
    expect(writes(env.calls)).toHaveLength(0)
    expect(env.sent[0]).toContain('ya estaba en el viaje Brasil')
  })

  it('reports a failed update honestly', async () => {
    const env = makeEnv(makeWorld(), { updateError: true })
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Brasil')
    expect(env.sent[0]).toContain('No cambié nada')
  })
})

describe('single group match', () => {
  it('writes nothing and points to the app (no pending-action kind exists for it)', async () => {
    const world = makeWorld({ trips: [], groups: [{ id: GROUP, name: 'Brasil' }] })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'pasá el gasto de starbucks al grupo Brasil')
    expect(writes(env.calls)).toHaveLength(0)
    expect(env.sent[0]).toContain('Encontré el grupo Brasil')
    expect(env.sent[0]).toContain(REPLY_ASSIGN_GROUP_APP)
  })
})

describe('trip AND group with the same name', () => {
  it('asks instead of guessing, with buttons that carry the expense and destination', async () => {
    const world = makeWorld({ groups: [{ id: GROUP, name: 'Brasil' }] })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como Brasil')
    expect(writes(env.calls)).toHaveLength(0)
    expect(env.sent).toEqual([])
    expect(env.buttons[0]?.body).toBe('¿El gasto de Starbucks ($12.000) va al viaje personal Brasil o al grupo Brasil?')
    expect(env.buttons[0]?.buttons.map((b) => b.id)).toEqual([
      assignButtonId(TX_A, 't', TRIP),
      assignButtonId(TX_A, 'g', GROUP),
    ])
  })

  it('falls back to a text question when buttons cannot be delivered', async () => {
    const env = makeEnv(makeWorld({ groups: [{ id: GROUP, name: 'Brasil' }] }), { buttonsOk: false })
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como Brasil')
    expect(env.sent[0]).toContain('¿Al viaje personal Brasil o al grupo Brasil?')
  })

  it('an explicit qualifier skips the question', async () => {
    const world = makeWorld({ groups: [{ id: GROUP, name: 'Brasil' }] })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Brasil')
    expect(env.sent[0]).toContain('quedó en el viaje Brasil')
    expect(env.buttons).toHaveLength(0)
  })
})

describe('no destination match', () => {
  it('says so and lists the available trips and groups', async () => {
    const world = makeWorld({ groups: [{ id: GROUP, name: 'Familia' }] })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Japón')
    expect(writes(env.calls)).toHaveLength(0)
    expect(env.sent[0]).toBe('No encontré un viaje ni un grupo que se llame «japon». Tus viajes: Brasil. Tus grupos: Familia.')
  })

  it('says it when there is no expense with that name', async () => {
    const env = makeEnv(makeWorld())
    await handleAssignText(env.deps, USER, 'categorizá el gasto de netflix como viaje Brasil')
    expect(env.sent[0]).toContain('No encontré un gasto de «netflix»')
  })

  it('several trips match: asks for a more specific name', async () => {
    const world = makeWorld({
      trips: [
        { id: TRIP, owner_id: USER, name: 'Brasil 2026', archived_at: null },
        { id: 't2', owner_id: USER, name: 'Brasil 2027', archived_at: null },
      ],
    })
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje brasil')
    expect(writes(env.calls)).toHaveLength(0)
    expect(env.sent[0]).toContain('viaje Brasil 2026, viaje Brasil 2027')
  })
})

describe('several expenses', () => {
  it('picks the clearly most recent one', async () => {
    const world = makeWorld()
    world.transactions.push(tx(TX_B, 'Starbucks', 8000, '2026-12-24'))
    world.transactions.sort((a, b) => String(b.occurred_on).localeCompare(String(a.occurred_on)))
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Brasil')
    expect(writes(env.calls)[0]?.filters).toContainEqual(['id', TX_B])
    expect(env.sent[0]).toBe('Listo, el gasto de Starbucks ($8.000) quedó en el viaje Brasil.')
  })

  it('same latest day: asks which one (merchant, amount, date) and writes nothing', async () => {
    const world = makeWorld()
    world.transactions[0] = tx(TX_A, 'Starbucks', 12000, '2026-12-24')
    world.transactions.push(tx(TX_B, 'Starbucks', 8000, '2026-12-24'))
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Brasil')
    expect(writes(env.calls)).toHaveLength(0)
    expect(env.buttons[0]?.body).toContain('Starbucks, $12.000, 24/12')
    expect(env.buttons[0]?.body).toContain('Starbucks, $8.000, 24/12')
    expect(env.buttons[0]?.buttons.map((b) => b.id)).toEqual([
      assignButtonId(TX_A, 't', TRIP),
      assignButtonId(TX_B, 't', TRIP),
    ])
  })

  it('an amount in the sentence tells them apart', async () => {
    const world = makeWorld()
    world.transactions[0] = tx(TX_A, 'Starbucks', 12000, '2026-12-24')
    world.transactions.push(tx(TX_B, 'Starbucks', 8000, '2026-12-24'))
    const env = makeEnv(world)
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks de $8.000 como viaje Brasil')
    expect(writes(env.calls)[0]?.filters).toContainEqual(['id', TX_B])
  })
})

describe('buttons', () => {
  it('recognizes only its own ids', () => {
    expect(isAssignButton(assignButtonId(TX_A, 't', TRIP))).toBe(true)
    expect(isAssignButton('undo:abc')).toBe(false)
    expect(isAssignButton('rec:ok:99999999-9999-9999-9999-999999999999')).toBe(false)
  })

  it('the trip button links that expense for that user only', async () => {
    const world = makeWorld()
    const env = makeEnv(world)
    await handleAssignButton(env.deps, USER, assignButtonId(TX_A, 't', TRIP))
    expect(env.sent[0]).toBe('Listo, el gasto de Starbucks ($12.000) quedó en el viaje Brasil.')
    expect(writes(env.calls)).toHaveLength(1)
    expect(world.transactions).toHaveLength(2)
  })

  it('cannot touch another user\'s transaction even with its id', async () => {
    const world = makeWorld()
    const env = makeEnv(world)
    await handleAssignButton(env.deps, USER, assignButtonId(TX_OTHER, 't', TRIP))
    expect(env.sent).toEqual([REPLY_ASSIGN_GONE])
    expect(writes(env.calls)).toHaveLength(0)
    expect(world.transactions[1]).toMatchObject({ trip_id: null })
  })

  it('the group button writes nothing and answers honestly', async () => {
    const env = makeEnv(makeWorld({ groups: [{ id: GROUP, name: 'Brasil' }] }))
    await handleAssignButton(env.deps, USER, assignButtonId(TX_A, 'g', GROUP))
    expect(env.sent).toEqual([REPLY_ASSIGN_GROUP_APP])
    expect(env.calls).toHaveLength(0)
  })
})

describe('failures', () => {
  it('a session failure answers without writing and never throws', async () => {
    const env = makeEnv(makeWorld(), { scopedFails: true })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await handleAssignText(env.deps, USER, 'categorizá el gasto de starbucks como viaje Brasil')
    expect(env.sent[0]).toContain('No cambié nada')
    expect(env.calls).toHaveLength(0)
  })
})
