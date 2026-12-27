import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { levelFor, WATCH_LIMIT } from '../_shared/assistantWatches.ts'
import {
  BODY_MAX,
  composeWatchMessage,
  daysLeftInMonth,
  decideWatch,
  formatMoney,
  GENERIC_BODY,
  isQuietHour,
  MAX_WATCH_PUSHES_PER_DAY,
  parseBatch,
  parseEvaluateJob,
  runEvaluation,
  tripPacing,
  verifyAnyWatchSecret,
  type EvaluateDeps,
  type WatchFacts,
  type WatchRow,
} from './lib.ts'

const W1 = '11111111-1111-4111-8111-111111111111'
const W2 = '22222222-2222-4222-8222-222222222222'
const U1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const U2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const T1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
/** 14:30 in Argentina (UTC-3). */
const NOW = '2026-12-26T17:30:00.000Z'

function facts(over: Partial<WatchFacts> = {}): WatchFacts {
  return {
    found: true,
    reason: null,
    target: 'trip',
    targetId: T1,
    name: 'Brasil',
    currency: 'ARS',
    spent: 0,
    amount: 1_200_000,
    period: null,
    alreadyPushedLevel: 0,
    completed: false,
    startsOn: null,
    endsOn: null,
    ...over,
  }
}

function row(over: Partial<WatchRow> = {}): WatchRow {
  return {
    id: W1,
    ownerId: U1,
    kind: 'trip_budget',
    lastState: { level: 0 },
    displayName: 'Jon Ríos',
    hideDetails: false,
    sentToday: 0,
    facts: facts(),
    ...over,
  }
}

describe('levelFor (mirror of private.assistant_watch_level)', () => {
  it('uses the budget semantics: 80 = spent >= 80%, 100 = strictly over', () => {
    expect(levelFor('trip_budget', 599_999, 1_200_000)).toBe(0)
    expect(levelFor('trip_budget', 600_000, 1_200_000)).toBe(50)
    expect(levelFor('trip_budget', 960_000, 1_200_000)).toBe(80)
    expect(levelFor('trip_budget', 1_200_000, 1_200_000)).toBe(80)
    expect(levelFor('trip_budget', 1_200_001, 1_200_000)).toBe(100)
    expect(levelFor('category_month_limit', 50_000, 100_000)).toBe(0)
    expect(levelFor('category_month_limit', 80_000, 100_000)).toBe(80)
    expect(levelFor('category_month_limit', 100_001, 100_000)).toBe(100)
  })
  it('a goal is reached at its target; no amount means no level', () => {
    expect(levelFor('goal_reached', 4_999, 5_000)).toBe(0)
    expect(levelFor('goal_reached', 5_000, 5_000)).toBe(100)
    expect(levelFor('trip_budget', 10, 0)).toBe(0)
    expect(levelFor('trip_budget', Number.NaN, 10)).toBe(0)
  })
  it('the SQL mirror uses the same constants', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20270111000000_assistant_watches.sql'), 'utf8')
    const level = /function private\.assistant_watch_level[\s\S]*?\$\$([\s\S]*?)\$\$/.exec(sql)?.[1] ?? ''
    expect(level).toContain('when p_spent > p_amount then 100')
    expect(level).toContain('p_spent * 100 >= p_amount * 80 then 80')
    expect(level).toContain("p_kind = 'trip_budget' and p_spent * 100 >= p_amount * 50 then 50")
    expect(level).toContain("p_kind = 'goal_reached' then case when p_spent >= p_amount then 100")
    expect(/function public\.assistant_watch_limit\(\)[\s\S]*?select\s+(\d+)/.exec(sql)?.[1]).toBe(String(WATCH_LIMIT))
  })
})

describe('decideWatch', () => {
  it('notifies once when a threshold is newly crossed', () => {
    expect(decideWatch(row({ facts: facts({ spent: 700_000 }) }))).toEqual({
      action: 'notify',
      threshold: 50,
      nextState: { level: 50 },
      status: 'active',
    })
    expect(decideWatch(row({ lastState: { level: 50 }, facts: facts({ spent: 700_000 }) }))).toEqual({ action: 'none' })
  })
  it('jumping several thresholds sends ONE message for the highest', () => {
    expect(decideWatch(row({ facts: facts({ spent: 1_000_000 }) }))).toMatchObject({ action: 'notify', threshold: 80 })
  })
  it('going over finishes a trip watch', () => {
    expect(decideWatch(row({ lastState: { level: 80 }, facts: facts({ spent: 1_300_000 }) }))).toEqual({
      action: 'notify',
      threshold: 100,
      nextState: { level: 100 },
      status: 'done',
    })
  })
  it('spending going down never re-notifies the same threshold', () => {
    expect(decideWatch(row({ lastState: { level: 80 }, facts: facts({ spent: 100 }) }))).toEqual({ action: 'none' })
  })
  it('a category limit starts over every month and stays active at 100', () => {
    const base = { kind: 'category_month_limit' as const }
    const cat = (over: Partial<WatchFacts>) => facts({ target: 'category', name: 'Comida', amount: 100_000, period: '2026-12', ...over })
    expect(decideWatch(row({ ...base, lastState: { level: 100, period: '2026-11' }, facts: cat({ spent: 10_000 }) }))).toEqual({
      action: 'update',
      nextState: { level: 0, period: '2026-12' },
      status: 'active',
    })
    expect(decideWatch(row({ ...base, lastState: { level: 100, period: '2026-11' }, facts: cat({ spent: 85_000 }) }))).toEqual({
      action: 'notify',
      threshold: 80,
      nextState: { level: 80, period: '2026-12' },
      status: 'active',
    })
    expect(decideWatch(row({ ...base, lastState: { level: 80, period: '2026-12' }, facts: cat({ spent: 120_000 }) }))).toMatchObject({
      action: 'notify',
      threshold: 100,
      status: 'active',
    })
  })
  it('does not repeat what the daily budget reminder already pushed', () => {
    const r = row({
      kind: 'category_month_limit',
      lastState: { level: 0, period: '2026-12' },
      facts: facts({ target: 'category', amount: 100_000, spent: 90_000, period: '2026-12', alreadyPushedLevel: 80 }),
    })
    expect(decideWatch(r)).toEqual({ action: 'update', nextState: { level: 80, period: '2026-12' }, status: 'active' })
  })
  it('a goal notifies when reached or marked completed, then is done', () => {
    const goal = (over: Partial<WatchFacts>) => row({ kind: 'goal_reached', facts: facts({ target: 'goal', amount: 5_000, ...over }) })
    expect(decideWatch(goal({ spent: 5_000 }))).toMatchObject({ action: 'notify', threshold: 100, status: 'done' })
    expect(decideWatch(goal({ spent: 10, completed: true }))).toMatchObject({ action: 'notify', threshold: 100 })
    expect(decideWatch(goal({ spent: 10 }))).toEqual({ action: 'none' })
  })
  it('a target that is gone ends the watch without a push', () => {
    expect(decideWatch(row({ facts: facts({ found: false, reason: 'missing' }) }))).toEqual({
      action: 'update',
      nextState: { level: 0, ended: 'missing' },
      status: 'done',
    })
  })
  it('a malformed stored level counts as 0', () => {
    expect(decideWatch(row({ lastState: { level: 'x' }, facts: facts({ spent: 700_000 }) }))).toMatchObject({ threshold: 50 })
  })
})

describe('tripPacing and the trip messages with days left', () => {
  const base = { kind: 'trip_budget' as const, firstName: 'Jon', hideDetails: false, nowIso: NOW }
  // NOW is 2026-12-26 in Argentina.
  const dated = { startsOn: '2026-12-20', endsOn: '2027-01-04' }
  it('counts today as a day left and splits what is left per day', () => {
    expect(tripPacing({ ...dated, spent: 1_000_000, amount: 1_200_000 }, NOW)).toEqual({ daysLeft: 10, perDay: 20_000 })
    expect(tripPacing({ ...dated, spent: 1_300_000, amount: 1_200_000 }, NOW)).toEqual({ daysLeft: 10, perDay: null })
    expect(tripPacing({ startsOn: '2026-12-20', endsOn: '2026-12-26', spent: 0, amount: 100 }, NOW)).toEqual({ daysLeft: 1, perDay: 100 })
  })
  it('says nothing without dates, before the trip starts or after it ended', () => {
    expect(tripPacing({ startsOn: null, endsOn: null, spent: 1, amount: 2 }, NOW)).toBeNull()
    expect(tripPacing({ startsOn: '2026-12-27', endsOn: '2027-01-04', spent: 1, amount: 2 }, NOW)).toBeNull()
    expect(tripPacing({ startsOn: '2026-12-01', endsOn: '2026-12-25', spent: 1, amount: 2 }, NOW)).toBeNull()
  })
  it('uses the Argentina date, not the UTC one (23:30 in Argentina is already the next day in UTC)', () => {
    expect(tripPacing({ startsOn: '2026-12-20', endsOn: '2026-12-26', spent: 0, amount: 100 }, '2026-12-27T02:30:00.000Z')).toEqual({ daysLeft: 1, perDay: 100 })
  })
  it('80% adds the days left and the daily allowance', () => {
    const m = composeWatchMessage({ ...base, threshold: 80, facts: facts({ ...dated, spent: 1_000_000 }) })
    expect(m.body).toBe(
      'Jon, ya usaste el 83% del presupuesto de «Brasil»: $1.000.000 de $1.200.000 (dato de las 14:30). Te quedan $200.000 y faltan 10 días: unos $20.000 por día.',
    )
    expect(Array.from(m.body).length).toBeLessThanOrEqual(BODY_MAX)
  })
  it('50% on the last day says so and the group trip works the same', () => {
    const m = composeWatchMessage({ ...base, threshold: 50, facts: facts({ target: 'group', startsOn: '2026-12-20', endsOn: '2026-12-26', spent: 700_000 }) })
    expect(m.body).toContain('Te quedan $500.000 y hoy es el último día: unos $500.000 por día.')
  })
  it('over the budget only tells the days left (no daily allowance)', () => {
    const m = composeWatchMessage({ ...base, threshold: 100, facts: facts({ ...dated, spent: 1_250_000 }) })
    expect(m.body).toContain('$50.000 de más (dato de las 14:30). Faltan 10 días; si el plan cambió, podés subir el presupuesto.')
    expect(m.body).not.toContain('por día')
  })
  it('a USD trip keeps its currency in the allowance', () => {
    const m = composeWatchMessage({ ...base, threshold: 80, facts: facts({ ...dated, currency: 'USD', amount: 2_000, spent: 1_700 }) })
    expect(m.body).toContain('Te quedan US$300 y faltan 10 días: unos US$30 por día.')
  })
  it('no dates: the message is exactly the old one; hide_details still hides everything', () => {
    expect(composeWatchMessage({ ...base, threshold: 80, facts: facts({ spent: 1_000_000 }) }).body).toContain('conviene frenar los gastos grandes')
    const hidden = composeWatchMessage({ ...base, hideDetails: true, threshold: 80, facts: facts({ ...dated, spent: 1_000_000 }) })
    expect(hidden.body).toBe(GENERIC_BODY)
  })
  it('parseBatch reads the dates of the facts and ignores malformed ones', () => {
    const raw = (facts: Record<string, unknown>) => [{ id: W1, owner_id: U1, kind: 'trip_budget', last_state: {}, facts: { found: true, target: 'trip', ...facts } }]
    expect(parseBatch(raw({ starts_on: '2026-12-20', ends_on: '2027-01-04' }))[0]?.facts).toMatchObject({ startsOn: '2026-12-20', endsOn: '2027-01-04' })
    expect(parseBatch(raw({ starts_on: 'mañana', ends_on: 5 }))[0]?.facts).toMatchObject({ startsOn: null, endsOn: null })
  })
  it('the migration adds the dates by wrapping the original facts function and has rollback notes', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20270113000000_watch_facts_trip_dates.sql'), 'utf8')
    expect(sql).toContain('rename to assistant_watch_facts_base')
    expect(sql).toContain("'starts_on', v_starts, 'ends_on', v_ends")
    expect(sql).toContain('Rollback notes')
    expect(sql).toMatch(/revoke all on function private\.assistant_watch_facts\(uuid, text, jsonb, date\) from public, anon, authenticated/)
  })
})

describe('composeWatchMessage', () => {
  const base = { kind: 'trip_budget' as const, firstName: 'Jon', hideDetails: false, nowIso: NOW }
  it('trip 80%: name first, exact figures, the time of the data and one next step', () => {
    const m = composeWatchMessage({ ...base, threshold: 80, facts: facts({ spent: 1_000_000 }) })
    expect(m.title).toBe('✈️ Viaje: 83% del presupuesto')
    expect(m.body).toBe(
      'Jon, ya usaste el 83% del presupuesto de «Brasil»: $1.000.000 de $1.200.000 (dato de las 14:30). Te quedan $200.000; conviene frenar los gastos grandes que no sean imprescindibles.',
    )
    expect(m.url).toBe(`/viajes/${T1}`)
  })
  it('trip over budget says by how much; a group trip links to the group', () => {
    const m = composeWatchMessage({ ...base, threshold: 100, facts: facts({ target: 'group', spent: 1_250_000 }) })
    expect(m.body).toContain('te pasaste del presupuesto de «Brasil»: llevás $1.250.000 de $1.200.000, $50.000 de más')
    expect(m.url).toBe(`/grupos/${T1}`)
  })
  it('trip 50% and a USD trip', () => {
    const m = composeWatchMessage({ ...base, threshold: 50, facts: facts({ currency: 'USD', amount: 2_000, spent: 1_000 }) })
    expect(m.body).toContain('ya usaste el 50% del presupuesto de «Brasil»: US$1.000 de US$2.000')
    expect(m.body).toContain('Te quedan US$1.000')
  })
  it('category 80% tells what is left for the rest of the month', () => {
    const m = composeWatchMessage({
      ...base,
      kind: 'category_month_limit',
      threshold: 80,
      facts: facts({ target: 'category', name: 'Comida', amount: 100_000, spent: 84_000, period: '2026-12' }),
    })
    expect(m.title).toBe('Comida: 84% del límite')
    expect(m.body).toBe(
      'Jon, ya usaste el 84% de tu límite de «Comida» de diciembre: $84.000 de $100.000 (dato de las 14:30). Te quedan $16.000 para los 6 días que faltan del mes.',
    )
    expect(m.url).toBe('/presupuesto')
  })
  it('category over the limit is calm, not alarming', () => {
    const m = composeWatchMessage({
      ...base,
      kind: 'category_month_limit',
      threshold: 100,
      facts: facts({ target: 'category', name: 'Comida', amount: 100_000, spent: 105_000, period: '2026-12' }),
    })
    expect(m.body).toContain('te pasaste de tu límite de «Comida» de diciembre: llevás $105.000 de $100.000, $5.000 de más')
    expect(m.body).toContain('Si fue algo puntual, tranqui')
  })
  it('goal reached celebrates and links to the goal', () => {
    const m = composeWatchMessage({ ...base, kind: 'goal_reached', threshold: 100, facts: facts({ target: 'goal', name: 'Auto', amount: 5_000_000, spent: 5_000_000 }) })
    expect(m.title).toBe('🎉 ¡Meta cumplida!')
    expect(m.body.startsWith('Jon, llegaste a tu meta «Auto»: juntaste $5.000.000 de $5.000.000')).toBe(true)
    expect(m.url).toBe(`/metas/${T1}`)
  })
  it('without a name the sentence starts with a capital letter', () => {
    const m = composeWatchMessage({ ...base, firstName: null, threshold: 50, facts: facts({ spent: 600_000 }) })
    expect(m.body.startsWith('Ya usaste el 50%')).toBe(true)
  })
  it('hide_details says nothing about money, the target or the person', () => {
    const m = composeWatchMessage({ ...base, hideDetails: true, threshold: 100, facts: facts({ spent: 1_300_000 }) })
    expect(m.body).toBe(GENERIC_BODY)
    expect(m.body).not.toMatch(/\$|Brasil|Jon/)
    expect(m.title).not.toMatch(/Brasil/)
  })
  it('stays within the push caps even with a long name', () => {
    const m = composeWatchMessage({ ...base, threshold: 100, facts: facts({ name: 'x'.repeat(40), spent: 123_456_789_012, amount: 100_000_000_000 }) })
    expect(Array.from(m.body).length).toBeLessThanOrEqual(BODY_MAX)
  })
})

describe('helpers', () => {
  it('quiet hours are 22:00 to 08:00 Argentina', () => {
    expect([21, 8, 12].map(isQuietHour)).toEqual([false, false, false])
    expect([22, 23, 0, 7].map(isQuietHour)).toEqual([true, true, true, true])
  })
  it('money and days left', () => {
    expect(formatMoney(1234567.6, 'ARS')).toBe('$1.234.568')
    expect(formatMoney(999, 'USD')).toBe('US$999')
    expect(daysLeftInMonth('2026-12-31T20:00:00.000Z')).toBe(1)
    // 01:00 UTC on Jan 1 is still Dec 31 in Argentina.
    expect(daysLeftInMonth('2027-01-01T01:00:00.000Z')).toBe(1)
  })
  it('parses the job body strictly', () => {
    expect(parseEvaluateJob({ job: 'evaluate_watches' })).toEqual({ ok: true })
    expect(parseEvaluateJob({ job: 'evaluate_watches', x: 1 })).toMatchObject({ ok: false })
    expect(parseEvaluateJob({ job: 'other' })).toMatchObject({ ok: false })
    expect(parseEvaluateJob(null)).toMatchObject({ ok: false })
  })
  it('checks the secret against any configured one; missing never matches', async () => {
    expect(await verifyAnyWatchSecret('s3cret', [undefined, 's3cret'])).toBe(true)
    expect(await verifyAnyWatchSecret('nope', ['s3cret'])).toBe(false)
    expect(await verifyAnyWatchSecret(null, ['s3cret'])).toBe(false)
    expect(await verifyAnyWatchSecret('', [''])).toBe(false)
  })
  it('drops malformed batch rows', () => {
    const good = { id: W1, owner_id: U1, kind: 'trip_budget', last_state: {}, facts: { found: true, spent: '10.50', amount: 20 } }
    const rows = parseBatch([good, { ...good, id: 'x' }, { ...good, kind: 'weather' }, { ...good, last_state: [] }, 'junk'])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.facts.spent).toBe(10.5)
    expect(parseBatch(null)).toEqual([])
  })
})

describe('runEvaluation', () => {
  function batchRow(id: string, owner: string, spent: number, over: Record<string, unknown> = {}) {
    return {
      id,
      owner_id: owner,
      kind: 'trip_budget',
      last_state: { level: 0 },
      display_name: 'jon',
      hide_details: false,
      sent_today: 0,
      facts: { found: true, target: 'trip', target_id: T1, name: 'Brasil', currency: 'ARS', spent, amount: 1_000 },
      ...over,
    }
  }
  function deps(pages: unknown[][], over: Partial<EvaluateDeps> = {}) {
    const queue = [...pages]
    const d = {
      nowIso: NOW,
      loadBatch: vi.fn(async () => queue.shift() ?? []),
      record: vi.fn(async () => true),
      sendPush: vi.fn(async () => true),
      timeLeftMs: () => 60_000,
      ...over,
    }
    return d
  }

  it('does nothing in quiet hours', async () => {
    const d = deps([[batchRow(W1, U1, 900)]], { nowIso: '2026-12-26T02:00:00.000Z' })
    expect(await runEvaluation(d)).toMatchObject({ skipped: 'quiet_hours', checked: 0 })
    expect(d.loadBatch).not.toHaveBeenCalled()
  })

  it('claims the watch (compare-and-set) BEFORE sending, and sends the composed message', async () => {
    const order: string[] = []
    const d = deps([[batchRow(W1, U1, 900)]], {
      record: vi.fn(async () => {
        order.push('record')
        return true
      }),
      sendPush: vi.fn(async () => {
        order.push('send')
        return true
      }),
    })
    const summary = await runEvaluation(d)
    expect(order).toEqual(['record', 'send'])
    expect(d.record).toHaveBeenCalledWith({ watchId: W1, prevState: { level: 0 }, nextState: { level: 80 }, status: 'active', threshold: 80 })
    expect(d.sendPush).toHaveBeenCalledWith(U1, expect.objectContaining({ body: expect.stringMatching(/^Jon, ya usaste el 90%/) }))
    expect(summary).toMatchObject({ checked: 1, notified: 1, delivered: 1 })
  })

  it('never sends when another run already claimed it', async () => {
    const d = deps([[batchRow(W1, U1, 900)]], { record: vi.fn(async () => false) })
    expect(await runEvaluation(d)).toMatchObject({ notified: 0, conflicts: 1 })
    expect(d.sendPush).not.toHaveBeenCalled()
  })

  it(`caps at ${MAX_WATCH_PUSHES_PER_DAY} pushes per person per day, counting what was sent earlier today`, async () => {
    const ids = ['31111111-1111-4111-8111-111111111111', '32111111-1111-4111-8111-111111111111', '33111111-1111-4111-8111-111111111111']
    const sendPush = vi.fn<(owner: string) => Promise<boolean>>(async () => true)
    const d = deps([[...ids.map((id) => batchRow(id, U1, 900, { sent_today: 1 })), batchRow(W2, U2, 900)]], { sendPush })
    const summary = await runEvaluation(d)
    expect(summary).toMatchObject({ notified: 3, rateLimited: 1 })
    expect(sendPush.mock.calls.filter((c) => c[0] === U1)).toHaveLength(2)
    expect(sendPush.mock.calls.filter((c) => c[0] === U2)).toHaveLength(1)
  })

  it('only touches last_checked_at when nothing changed, and records a finished target without a push', async () => {
    const d = deps([[batchRow(W1, U1, 100), batchRow(W2, U1, 0, { facts: { found: false, reason: 'missing' } })]])
    const summary = await runEvaluation(d)
    expect(d.sendPush).not.toHaveBeenCalled()
    expect(d.record).toHaveBeenNthCalledWith(1, { watchId: W1, prevState: { level: 0 }, nextState: { level: 0 }, status: 'active', threshold: null })
    expect(d.record).toHaveBeenNthCalledWith(2, expect.objectContaining({ watchId: W2, status: 'done', threshold: null }))
    expect(summary).toMatchObject({ checked: 2, updated: 1 })
  })

  it('pages by the last id and stops on a short page', async () => {
    const full = Array.from({ length: 200 }, (_, i) => batchRow(`${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`, U1, 0))
    const d = deps([full, [batchRow(W2, U2, 0)]])
    await runEvaluation(d)
    expect(d.loadBatch).toHaveBeenCalledTimes(2)
    expect(d.loadBatch).toHaveBeenNthCalledWith(1, null, 200)
    expect(d.loadBatch).toHaveBeenNthCalledWith(2, '00000199-1111-4111-8111-111111111111', 200)
  })

  it('a database failure stops the run without throwing', async () => {
    const d = deps([], { loadBatch: vi.fn(async () => Promise.reject(new Error('db'))) })
    expect(await runEvaluation(d)).toMatchObject({ failed: 1, checked: 0 })
    const r = deps([[batchRow(W1, U1, 900), batchRow(W2, U2, 900)]], {
      record: vi.fn().mockRejectedValueOnce(new Error('db')).mockResolvedValue(true),
    })
    expect(await runEvaluation(r)).toMatchObject({ failed: 1, notified: 1 })
  })
})
