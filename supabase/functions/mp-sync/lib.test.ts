/* eslint-disable @typescript-eslint/no-non-null-assertion -- test fixtures index known-present mock calls */
import { describe, expect, it, vi } from 'vitest'
import {
  MpApiError,
  MpAuthError,
  MpInvalidGrantError,
  MpRateLimitError,
  MpServerError,
} from '../_shared/mpApi.ts'
import { rawPayment } from './fixtures.ts'
import {
  emptyStats,
  filterPayments,
  matchFundsToSpends,
  MAX_DROPPED_PER_CALL,
  runSyncBatch,
  runUserSync,
  SyncStageError,
  verifyCronSecret,
  type DroppedPayment,
  type RpcPayment,
  type SkippedFund,
  type SyncConnection,
  type SyncDeps,
} from './lib.ts'
import { normalizePayment, type MpPayment } from './mpFields.ts'

const NOW = new Date('2026-11-12T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

const conn = (over: Partial<SyncConnection> = {}): SyncConnection => ({
  userId: 'u1',
  mpUserId: '111',
  status: 'active',
  accessTokenEnc: 'enc-at',
  refreshTokenEnc: 'enc-rt',
  expiresAt: new Date(NOW.getTime() + 60 * DAY).toISOString(),
  cursorAt: '2026-11-10T12:00:00.000Z',
  importSince: '2026-11-01T00:00:00.000Z',
  ...over,
})

const pm = (over: Record<string, unknown> = {}): MpPayment => normalizePayment(rawPayment(over))!

function page(results: unknown[], total: number) {
  return { results, paging: { total } }
}

function makeDeps(over: Partial<SyncDeps> = {}) {
  const deps = {
    mp: {
      get: vi.fn(async (): Promise<unknown> => page([], 0)),
      refreshToken: vi.fn(async () => ({
        accessToken: 'AT-new',
        refreshToken: 'RT-new',
        expiresInSeconds: 15552000,
        mpUserId: '111',
      })),
    },
    now: () => NOW,
    sleep: vi.fn(async () => {}),
    random: () => 0,
    decrypt: vi.fn(async (_c: string, text: string) => text.replace('enc-', '')),
    encrypt: vi.fn(async (_c: string, text: string) => `enc-${text}`),
    persistTokens: vi.fn(async () => {}),
    findSeenIds: vi.fn(async () => new Set<string>()),
    categorize: vi.fn(async () => new Map<string, string | null>()),
    importPayments: vi.fn(async () => ({ posted: 0, voided: 0, skipped: 0, needsReview: 0, failed: 0 })),
    recordSkippedFunds: vi.fn(async () => {}),
    ...over,
  } as SyncDeps & {
    mp: { get: ReturnType<typeof vi.fn>; refreshToken: ReturnType<typeof vi.fn> }
    sleep: ReturnType<typeof vi.fn>
    persistTokens: ReturnType<typeof vi.fn>
    importPayments: ReturnType<typeof vi.fn>
    categorize: ReturnType<typeof vi.fn>
    findSeenIds: ReturnType<typeof vi.fn>
    recordSkippedFunds: ReturnType<typeof vi.fn>
  }
  return deps
}

const run = (deps: SyncDeps, c = conn(), deadlineAt = NOW.getTime() + 100_000) =>
  runUserSync(deps, c, { deadlineAt })

describe('sync stats (counts only)', () => {
  it('counts fetched, kept and dropped reasons across a run', async () => {
    const results = [
      rawPayment(),
      rawPayment({ id: 2, payer: { id: 999 } }),
      rawPayment({ id: 3, collector: { id: 111 } }),
      rawPayment({ id: 4, currency_id: 'USD' }),
      rawPayment({ id: 5, status: 'pending' }),
      rawPayment({ id: 6, operation_type: 'account_fund' }),
      rawPayment({ id: 7, date_created: '2026-10-01T00:00:00.000Z' }),
      { id: 'bad' },
    ]
    const deps = makeDeps({ importPayments: vi.fn(async () => ({ posted: 1, voided: 0, skipped: 0, needsReview: 0, failed: 0 })) })
    deps.mp.get.mockResolvedValueOnce(page(results, results.length))
    const outcome = await run(deps)
    expect(outcome.stats).toEqual({
      fetched: 8,
      kept: 1,
      dropped: {
        not_payer: 1,
        collector_is_me: 1,
        not_ars: 1,
        status: 1,
        operation_type: 1,
        before_import_since: 1,
        other: 1,
      },
      held: 0,
    })
  })
})

describe('filterPayments (D10, R2.2)', () => {
  const ctx = { mpUserId: '111', importSince: null, seenIds: new Set<string>() }
  const ids = (list: MpPayment[]) => filterPayments(list, ctx).map((p) => p.paymentId)

  it('keeps an approved ARS payer-side regular payment', () => {
    expect(ids([pm()])).toEqual(['1001'])
  })
  it('drops other payers, inflows (collector = me), non-ARS and pending', () => {
    expect(ids([pm({ payer: { id: 999 } })])).toEqual([])
    expect(ids([pm({ collector: { id: 111 } })])).toEqual([])
    expect(ids([pm({ currency_id: 'USD' })])).toEqual([])
    expect(ids([pm({ status: 'pending' }), pm({ id: 2, status: 'in_process' })])).toEqual([])
  })
  it('keeps money_transfer, drops account_fund and unknown operation types', () => {
    expect(ids([pm({ operation_type: 'money_transfer' })])).toEqual(['1001'])
    expect(ids([pm({ operation_type: 'account_fund' })])).toEqual([])
  })
  it('recurring-only feed: approved recurring passes (subscription check), refunded recurring is dropped', () => {
    expect(ids([pm({ operation_type: 'recurring_payment' })])).toEqual(['1001'])
    expect(ids([pm({ operation_type: 'recurring_payment', status: 'refunded' })])).toEqual([])
  })
  it('passes void statuses only for payments already imported', () => {
    const refunded = pm({ status: 'refunded' })
    expect(ids([refunded])).toEqual([])
    expect(
      filterPayments([refunded], { ...ctx, seenIds: new Set(['1001']) }).map((p) => p.paymentId),
    ).toEqual(['1001'])
  })
  it('drops payments created before import_since and duplicates in the same list', () => {
    const since = new Date('2026-11-10T20:00:00.000Z')
    expect(filterPayments([pm()], { ...ctx, importSince: since })).toEqual([])
    expect(ids([pm(), pm()])).toEqual(['1001'])
  })
})

describe('filterPayments dropped diagnostic', () => {
  const base = { mpUserId: '111', importSince: null, seenIds: new Set<string>() }

  it('collects technical fields of diagnostic reasons without changing kept', () => {
    const list = [
      pm({ id: 1 }),
      pm({ id: 2, operation_type: 'account_fund' }),
      pm({ id: 3, status: 'pending' }),
      pm({ id: 4, payer: { id: 999 } }),
      pm({ id: 5, collector: { id: 111 } }),
      pm({ id: 6, currency_id: 'USD' }),
    ]
    const dropped: DroppedPayment[] = []
    const withDropped = filterPayments(list, { ...base, dropped })
    expect(withDropped.map((p) => p.paymentId)).toEqual(filterPayments(list, base).map((p) => p.paymentId))
    expect(dropped.map((d) => [d.paymentId, d.reason])).toEqual([
      ['2', 'operation_type'],
      ['3', 'status'],
      ['4', 'not_payer'],
      ['5', 'collector_is_me'],
    ])
    expect(dropped[0]).toMatchObject({ operationType: 'account_fund', payerIsMe: true, collectorIsMe: false, currency: 'ARS' })
  })

  it('skips before_import_since, not_ars and duplicates; stores no merchant or free text', () => {
    const dropped: DroppedPayment[] = []
    filterPayments([pm({ id: 1 }), pm({ id: 1 }), pm({ id: 2, currency_id: 'USD' })], {
      ...base,
      importSince: new Date('2026-11-10T20:00:00.000Z'),
      dropped,
    })
    expect(dropped).toEqual([])
    const d2: DroppedPayment[] = []
    filterPayments([pm({ operation_type: 'account_fund' })], { ...base, dropped: d2 })
    expect(Object.keys(d2[0]!).sort()).toEqual(
      ['amount', 'collectorIsMe', 'currency', 'dateCreated', 'operationType', 'payerIsMe', 'paymentId', 'poiType', 'reason', 'status'],
    )
  })

  it('keeps at most 50 per call', () => {
    const dropped: DroppedPayment[] = []
    filterPayments(
      Array.from({ length: 60 }, (_, i) => pm({ id: 100 + i, operation_type: 'account_fund' })),
      { ...base, dropped },
    )
    expect(dropped).toHaveLength(MAX_DROPPED_PER_CALL)
  })
})

describe('runUserSync dropped diagnostic wiring', () => {
  it('passes dropped rows to recordDropped and never fails the import when it throws', async () => {
    const recordDropped = vi.fn(async () => {
      throw new Error('boom')
    })
    const deps = makeDeps({ recordDropped })
    deps.mp.get.mockResolvedValueOnce(page([rawPayment({ id: 7, operation_type: 'account_fund' })], 1))
    const out = await run(deps)
    expect(recordDropped).toHaveBeenCalledTimes(1)
    expect(out.result).toBe('ok')
  })
})

describe('runUserSync window, pagination and cursor (D9, D11)', () => {
  it('queries from cursor - 2 days to now and advances the cursor to the run end on success', async () => {
    const deps = makeDeps()
    const out = await run(deps)
    const query = deps.mp.get.mock.calls[0]![2] as Record<string, string>
    expect(query.begin_date).toBe('2026-11-08T12:00:00.000Z')
    expect(query.end_date).toBe(NOW.toISOString())
    expect(out).toMatchObject({ result: 'ok', errorClass: null, cursor: NOW.toISOString() })
  })

  it('falls back to import_since when there is no cursor', async () => {
    const deps = makeDeps()
    await run(deps, conn({ cursorAt: null }))
    const query = deps.mp.get.mock.calls[0]![2] as Record<string, string>
    expect(query.begin_date).toBe('2026-10-30T00:00:00.000Z')
  })

  it('pages with offset until total is reached and imports each page once', async () => {
    const p1 = Array.from({ length: 50 }, (_, i) => rawPayment({ id: 1000 + i }))
    const p2 = Array.from({ length: 10 }, (_, i) => rawPayment({ id: 2000 + i }))
    const deps = makeDeps({
      mp: {
        get: vi.fn(async (_p: string, _t: string, q?: Record<string, string>) =>
          q?.offset === '0' ? page(p1, 60) : page(p2, 60),
        ),
        refreshToken: vi.fn(),
      } as never,
    })
    const out = await run(deps)
    expect(deps.mp.get).toHaveBeenCalledTimes(2)
    expect(deps.importPayments).toHaveBeenCalledTimes(2)
    expect(out.result).toBe('ok')
  })

  it('does not advance the cursor on a partial run (import failure counted)', async () => {
    const deps = makeDeps({
      mp: { get: vi.fn(async () => page([rawPayment()], 1)), refreshToken: vi.fn() } as never,
      importPayments: vi.fn(async () => ({ posted: 0, voided: 0, skipped: 0, needsReview: 0, failed: 1 })),
    })
    const out = await run(deps)
    expect(out).toMatchObject({ result: 'partial', errorClass: 'unexpected', cursor: null })
  })

  it('page cap hit -> halves the window until a smaller window completes; cursor = that end', async () => {
    const full = Array.from({ length: 50 }, (_, i) => rawPayment({ id: i + 1 }))
    const seenEnds: string[] = []
    const deps = makeDeps({
      mp: {
        get: vi.fn(async (_p: string, _t: string, q?: Record<string, string>) => {
          const end = q!.end_date!
          if (!seenEnds.includes(end)) seenEnds.push(end)
          // The full window never finishes (total is huge); the first halving does.
          return seenEnds.length < 2 ? page(full, 100_000) : page([], 0)
        }),
        refreshToken: vi.fn(),
      } as never,
    })
    const out = await run(deps, conn({ cursorAt: '2026-11-04T12:00:00.000Z' }))
    expect(seenEnds[0]).toBe(NOW.toISOString())
    const from = new Date('2026-11-02T12:00:00.000Z').getTime()
    expect(new Date(seenEnds[1]!).getTime()).toBe(from + (NOW.getTime() - from) / 2)
    expect(out.result).toBe('ok')
    expect(out.cursor).toBe(seenEnds[1])
    // 20 pages max per attempt
    expect(deps.mp.get.mock.calls.filter((c) => (c[2] as Record<string, string>).end_date === seenEnds[0])).toHaveLength(20)
  })

  it('error 1000 halves the window as well', async () => {
    const tooLarge = new MpApiError(400)
    tooLarge.mpCode = '1000'
    const get = vi.fn(async (_p: string, _t: string, q?: Record<string, string>) => {
      if (q!.end_date === NOW.toISOString()) throw tooLarge
      return page([], 0)
    })
    const deps = makeDeps({ mp: { get, refreshToken: vi.fn() } as never })
    const out = await run(deps, conn({ cursorAt: '2026-11-04T12:00:00.000Z' }))
    expect(out.result).toBe('ok')
    expect(out.cursor).toBe('2026-11-07T12:00:00.000Z')
  })

  it('a window of <= 4 days that stays too large drops the overlap so the cursor still moves forward', async () => {
    const tooLarge = new MpApiError(400)
    tooLarge.mpCode = '1000'
    const cursor = new Date('2026-11-10T12:00:00.000Z')
    const get = vi.fn(async (_p: string, _t: string, q?: Record<string, string>) => {
      const begin = new Date(q!.begin_date!).getTime()
      const end = new Date(q!.end_date!).getTime()
      // The overlap region alone is too dense: only windows that start at the cursor and span <= 1 day succeed.
      if (begin < cursor.getTime() || end - begin > DAY) throw tooLarge
      return page([], 0)
    })
    const deps = makeDeps({ mp: { get, refreshToken: vi.fn() } as never })
    const out = await run(deps, conn({ cursorAt: cursor.toISOString() }))
    expect(out.result).toBe('ok')
    expect(out.cursor).toBe('2026-11-11T12:00:00.000Z')
  })

  it('never returns a cursor behind the stored one', async () => {
    const tooLarge = new MpApiError(400)
    tooLarge.mpCode = '1000'
    const cursor = new Date('2026-11-10T12:00:00.000Z')
    const get = vi.fn(async (_p: string, _t: string, q?: Record<string, string>) => {
      if (new Date(q!.end_date!).getTime() > cursor.getTime() + 3 * 60 * 60 * 1000) throw tooLarge
      return page([], 0)
    })
    const deps = makeDeps({ mp: { get, refreshToken: vi.fn() } as never })
    const out = await run(deps, conn({ cursorAt: cursor.toISOString() }))
    expect(out.result).toBe('ok')
    expect(new Date(out.cursor!).getTime()).toBeGreaterThan(cursor.getTime())
  })

  it('a window that cannot shrink any further is a partial run', async () => {
    const tooLarge = new MpApiError(400)
    tooLarge.mpCode = '1000'
    const deps = makeDeps({ mp: { get: vi.fn(async () => { throw tooLarge }), refreshToken: vi.fn() } as never })
    const out = await run(deps)
    expect(out).toMatchObject({ result: 'partial', cursor: null })
  })

  it('stops with a partial result when the deadline passes', async () => {
    const deps = makeDeps()
    const out = await run(deps, conn(), NOW.getTime() - 1)
    expect(out).toMatchObject({ result: 'partial', cursor: null })
    expect(deps.mp.get).not.toHaveBeenCalled()
  })

  it('sends only the filtered payments to the import RPC with the chosen category', async () => {
    const deps = makeDeps({
      mp: {
        get: vi.fn(async () => page([rawPayment(), rawPayment({ id: 2, payer: { id: 9 } })], 2)),
        refreshToken: vi.fn(),
      } as never,
      categorize: vi.fn(async () => new Map([['1001', 'cat-1']])),
    })
    await run(deps)
    const rows = deps.importPayments.mock.calls[0]![0] as Record<string, unknown>[]
    expect(rows).toEqual([
      {
        payment_id: '1001',
        status: 'approved',
        operation_type: 'regular_payment',
        amount: 1500.5,
        date_approved: '2026-11-10T15:00:00.000-03:00',
        date_created: '2026-11-10T14:59:00.000-03:00',
        merchant: 'Cafe Martinez',
        category_id: 'cat-1',
      },
    ])
  })

  it('categorizes only NEW approved regular payments (not seen, not recurring)', async () => {
    const deps = makeDeps({
      mp: {
        get: vi.fn(async () =>
          page(
            [rawPayment({ id: 1 }), rawPayment({ id: 2 }), rawPayment({ id: 3, operation_type: 'recurring_payment' })],
            3,
          ),
        ),
        refreshToken: vi.fn(),
      } as never,
      findSeenIds: vi.fn(async () => new Set(['2'])),
    })
    await run(deps)
    const items = deps.categorize.mock.calls[0]![0] as { paymentId: string }[]
    expect(items.map((i) => i.paymentId)).toEqual(['1'])
  })

  it('never sends the free text of a money_transfer to the model (it may carry a name or a note)', async () => {
    const transfer = (id: number) => rawPayment({ id, operation_type: 'money_transfer', description: 'Para Juan Perez' })
    const deps = makeDeps({
      mp: { get: vi.fn(async () => page([rawPayment({ id: 1 }), transfer(2)], 2)), refreshToken: vi.fn() } as never,
      categorize: vi.fn(async () => new Map<string, string | null>([['1', 'cat-1'], ['2', 'cat-leak']])),
    })
    await run(deps)
    const items = deps.categorize.mock.calls[0]![0] as { paymentId: string; merchant: string }[]
    expect(items.map((i) => i.paymentId)).toEqual(['1'])
    expect(JSON.stringify(deps.categorize.mock.calls)).not.toContain('Juan')
    const rows = deps.importPayments.mock.calls[0]![0] as { payment_id: string; category_id?: string }[]
    // The transfer goes to the RPC without a model-chosen category (the RPC falls back).
    expect(rows.find((r) => r.payment_id === '2')!.category_id).toBeUndefined()
  })

  it('a page with only transfers makes no categorize call at all', async () => {
    const deps = makeDeps({
      mp: {
        get: vi.fn(async () => page([rawPayment({ id: 5, operation_type: 'money_transfer' })], 1)),
        refreshToken: vi.fn(),
      } as never,
    })
    await run(deps)
    expect(deps.categorize).not.toHaveBeenCalled()
    expect(deps.importPayments).toHaveBeenCalledTimes(1)
  })

  it('a categorizer crash never fails the import (fallback)', async () => {
    const deps = makeDeps({
      mp: { get: vi.fn(async () => page([rawPayment()], 1)), refreshToken: vi.fn() } as never,
      categorize: vi.fn(async () => {
        throw new Error('boom')
      }),
    })
    const out = await run(deps)
    expect(out.result).toBe('ok')
    expect((deps.importPayments.mock.calls[0]![0] as { category_id?: unknown }[])[0]!.category_id).toBeUndefined()
  })

  it('maps import RPC stage errors to their error class', async () => {
    const deps = makeDeps({
      mp: { get: vi.fn(async () => page([rawPayment()], 1)), refreshToken: vi.fn() } as never,
      importPayments: vi.fn(async () => {
        throw new SyncStageError('account_unavailable')
      }),
    })
    expect(await run(deps)).toMatchObject({ result: 'error', errorClass: 'account_unavailable', cursor: null })
  })
})

describe('runUserSync backoff and token handling (D12, D13)', () => {
  it('429: retries with 1s/2s/4s backoff then stops as rate_limited (partial)', async () => {
    const get = vi.fn(async () => {
      throw new MpRateLimitError(null)
    })
    const deps = makeDeps({ mp: { get, refreshToken: vi.fn() } as never })
    const out = await run(deps)
    expect(deps.sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000, 4000])
    expect(get).toHaveBeenCalledTimes(4)
    expect(out).toMatchObject({ result: 'partial', errorClass: 'rate_limited', cursor: null })
  })

  it('429 then success continues', async () => {
    let n = 0
    const get = vi.fn(async () => {
      if (n++ === 0) throw new MpRateLimitError(null)
      return page([], 0)
    })
    const out = await run(makeDeps({ mp: { get, refreshToken: vi.fn() } as never }))
    expect(out.result).toBe('ok')
  })

  it('5xx is transient: two retries then partial mp_unavailable', async () => {
    const get = vi.fn(async () => {
      throw new MpServerError(503)
    })
    const deps = makeDeps({ mp: { get, refreshToken: vi.fn() } as never })
    const out = await run(deps)
    expect(get).toHaveBeenCalledTimes(3)
    expect(out).toMatchObject({ result: 'partial', errorClass: 'mp_unavailable' })
  })

  it('error 2001 skips the run without retrying', async () => {
    const e = new MpApiError(400)
    e.mpCode = '2001'
    const get = vi.fn(async () => {
      throw e
    })
    const out = await run(makeDeps({ mp: { get, refreshToken: vi.fn() } as never }))
    expect(get).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ result: 'partial', errorClass: 'mp_unavailable' })
  })

  it('401 -> one refresh (rotated token persisted BEFORE use) -> retry succeeds', async () => {
    const order: string[] = []
    let n = 0
    const get = vi.fn(async (_p: string, token: string) => {
      order.push(`get:${token}`)
      if (n++ === 0) throw new MpAuthError()
      return page([], 0)
    })
    const deps = makeDeps({
      mp: {
        get,
        refreshToken: vi.fn(async (rt: string) => {
          order.push(`refresh:${rt}`)
          return { accessToken: 'AT-new', refreshToken: 'RT-new', expiresInSeconds: 100, mpUserId: '111' }
        }),
      } as never,
      persistTokens: vi.fn(async () => {
        order.push('persist')
      }),
    })
    const out = await run(deps)
    expect(order).toEqual(['get:at', 'refresh:rt', 'persist', 'get:AT-new'])
    expect(deps.persistTokens).toHaveBeenCalledWith({
      accessTokenEnc: 'enc-AT-new',
      refreshTokenEnc: 'enc-RT-new',
      expiresAt: new Date(NOW.getTime() + 100_000).toISOString(),
    })
    expect(out.result).toBe('ok')
  })

  it('401 again after the refresh -> token_invalid (needs_reconnect)', async () => {
    const get = vi.fn(async () => {
      throw new MpAuthError()
    })
    const deps = makeDeps({ mp: { get, refreshToken: deps0().mp.refreshToken } as never })
    const out = await run(deps)
    expect(get).toHaveBeenCalledTimes(2)
    expect(out).toMatchObject({ result: 'error', errorClass: 'token_invalid', cursor: null })
  })

  it('refreshes proactively when the token expires within 7 days', async () => {
    const deps = makeDeps()
    await run(deps, conn({ expiresAt: new Date(NOW.getTime() + 3 * DAY).toISOString() }))
    expect(deps.mp.refreshToken).toHaveBeenCalledWith('rt')
    expect(deps.mp.get.mock.calls[0]![1]).toBe('AT-new')
  })

  it('invalid_grant on refresh -> token_invalid and no API call', async () => {
    const deps = makeDeps({
      mp: {
        get: vi.fn(),
        refreshToken: vi.fn(async () => {
          throw new MpInvalidGrantError()
        }),
      } as never,
    })
    const out = await run(deps, conn({ expiresAt: new Date(NOW.getTime() + DAY).toISOString() }))
    expect(out).toMatchObject({ result: 'error', errorClass: 'token_invalid' })
    expect(deps.mp.get).not.toHaveBeenCalled()
  })

  it('if the rotated token cannot be persisted, the new access token is never used', async () => {
    const deps = makeDeps({
      persistTokens: vi.fn(async () => {
        throw new Error('db down')
      }),
    })
    const out = await run(deps, conn({ expiresAt: new Date(NOW.getTime() + DAY).toISOString() }))
    expect(out).toMatchObject({ result: 'error', errorClass: 'unexpected' })
    expect(deps.mp.get).not.toHaveBeenCalled()
  })

  it('a decrypt failure is a config error and never reaches MP', async () => {
    const deps = makeDeps({
      decrypt: vi.fn(async () => {
        throw new Error('bad key')
      }),
    })
    const out = await run(deps)
    expect(out).toMatchObject({ result: 'error', errorClass: 'config' })
    expect(deps.mp.get).not.toHaveBeenCalled()
  })

  it('logs nothing sensitive', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const get = vi.fn(async () => {
      throw new MpServerError(503)
    })
    await run(makeDeps({ mp: { get, refreshToken: vi.fn() } as never }))
    const logged = JSON.stringify(spy.mock.calls)
    expect(logged).not.toContain('enc-at')
    expect(logged).not.toContain('AT-new')
    spy.mockRestore()
  })
})


// ---------------------------------------------------------------------------------------------------------
// Fund transfers (operation_fund, payer = collector = owner)

const FUND_AT = '2026-11-10T15:00:00.000Z'
const MIN = 60 * 1000
/** ISO time `offsetMin` minutes after the default fund time. */
const at = (offsetMin: number) => new Date(new Date(FUND_AT).getTime() + offsetMin * MIN).toISOString()
const fundRaw = (over: Record<string, unknown> = {}) =>
  rawPayment({
    id: 9001,
    operation_type: 'operation_fund',
    collector: { id: 111 },
    description: 'Juan Perez CBU 0000003100',
    transaction_amount: 25000,
    date_created: FUND_AT,
    date_approved: FUND_AT,
    ...over,
  })
/** A purchase by the owner `offsetMin` minutes after the default fund time. */
const spendAt = (id: number, offsetMin: number, over: Record<string, unknown> = {}) =>
  rawPayment({ id, transaction_amount: 25000, date_created: at(offsetMin), date_approved: at(offsetMin), ...over })
const allRows = (deps: ReturnType<typeof makeDeps>) =>
  deps.importPayments.mock.calls.flatMap(
    (c) => c[0] as { payment_id: string; operation_type: string; merchant: string; status: string }[],
  )
const importedIds = (deps: ReturnType<typeof makeDeps>) => allRows(deps).map((r) => r.payment_id)

/** In-memory mp_imported_payments ids shared by several runs (posted by import, or recorded as skipped funds). */
function fakeStore(options: { failSkipRecord?: boolean } = {}) {
  const ids = new Set<string>()
  return {
    ids,
    deps: () =>
      makeDeps({
        findSeenIds: vi.fn(async (list: string[]) => new Set(list.filter((id) => ids.has(id)))),
        importPayments: vi.fn(async (rows: RpcPayment[]) => {
          for (const r of rows) if (r.status === 'approved') ids.add(r.payment_id)
          return { posted: rows.length, voided: 0, skipped: 0, needsReview: 0, failed: 0 }
        }),
        recordSkippedFunds: vi.fn(async (rows: SkippedFund[]) => {
          if (options.failSkipRecord) throw new Error('down')
          for (const r of rows) ids.add(r.payment_id)
        }),
      }),
  }
}

describe('filterPayments fund transfers', () => {
  const ctx = { mpUserId: '111', importSince: null, seenIds: new Set<string>() }
  const ids = (list: MpPayment[]) => filterPayments(list, ctx).map((p) => p.paymentId)

  it('keeps an approved ARS fund transfer (payer = collector = owner)', () => {
    expect(ids([pm(fundRaw())])).toEqual(['9001'])
  })
  it('still drops every other collector-is-me row as collector_is_me', () => {
    const dropped: DroppedPayment[] = []
    filterPayments(
      [
        pm({ id: 1, collector: { id: 111 } }),
        pm({ id: 2, collector: { id: 111 }, operation_type: 'money_transfer' }),
        pm({ id: 3, collector: { id: 111 }, operation_type: 'account_fund' }),
      ],
      { ...ctx, dropped },
    )
    expect(dropped.map((d) => [d.paymentId, d.reason])).toEqual([
      ['1', 'collector_is_me'],
      ['2', 'collector_is_me'],
      ['3', 'collector_is_me'],
    ])
    // An operation_fund paid by someone else is not the owner's fund.
    expect(ids([pm(fundRaw({ payer: { id: 999 } }))])).toEqual([])
  })
  it('drops non-ARS and non-approved funds, but passes a refund of an already imported fund (void)', () => {
    expect(ids([pm(fundRaw({ currency_id: 'USD' }))])).toEqual([])
    expect(ids([pm(fundRaw({ status: 'pending' }))])).toEqual([])
    expect(ids([pm(fundRaw({ status: 'refunded' }))])).toEqual([])
    expect(
      filterPayments([pm(fundRaw({ status: 'refunded' }))], { ...ctx, seenIds: new Set(['9001']) }).map((p) => p.paymentId),
    ).toEqual(['9001'])
  })
})

describe('matchFundsToSpends', () => {
  it('is one-to-one, nearest first', () => {
    const used = new Set<string>()
    const f1 = pm(fundRaw({ id: 1, date_created: at(-10), date_approved: at(-10) }))
    const f2 = pm(fundRaw({ id: 2, date_created: at(-1), date_approved: at(-1) }))
    const s = pm(spendAt(10, 0))
    expect([...matchFundsToSpends([f1, f2], [s], used)]).toEqual(['2'])
    expect([...used]).toEqual(['10'])
    // The used spend cannot neutralize another fund later in the run.
    expect(matchFundsToSpends([f1], [s], used).size).toBe(0)
  })
})

describe('runUserSync fund transfers', () => {
  it('imports an accepted fund as a money_transfer with a fixed merchant and never categorizes it', async () => {
    const deps = makeDeps()
    deps.mp.get.mockResolvedValueOnce(page([fundRaw()], 1))
    const out = await run(deps)
    expect(out.result).toBe('ok')
    expect(allRows(deps)).toEqual([
      {
        payment_id: '9001',
        status: 'approved',
        operation_type: 'money_transfer',
        amount: 25000,
        date_approved: FUND_AT,
        date_created: FUND_AT,
        merchant: 'Transferencia enviada',
      },
    ])
    expect(deps.categorize).not.toHaveBeenCalled()
    expect(deps.recordSkippedFunds).not.toHaveBeenCalled()
  })

  it('never sends fund rows or fund text to the categorizer next to a purchase', async () => {
    const deps = makeDeps()
    deps.mp.get.mockResolvedValueOnce(page([rawPayment({ id: 1 }), fundRaw()], 2))
    await run(deps)
    const items = deps.categorize.mock.calls.flatMap((c) => c[0] as { paymentId: string }[])
    expect(items.map((i) => i.paymentId)).toEqual(['1'])
    expect(JSON.stringify(deps.categorize.mock.calls)).not.toContain('Juan')
    expect(JSON.stringify(deps.importPayments.mock.calls)).not.toContain('Juan')
  })

  it.each([
    ['15 minutes after', 15],
    ['3 minutes after', 3],
    ['at the same time as', 0],
    ['2 minutes before', -2],
  ])('skips and records a fund when a same-amount spend is %s it', async (_l, offset) => {
    const recordDropped = vi.fn<(rows: DroppedPayment[]) => Promise<void>>(async () => {})
    const deps = makeDeps({ recordDropped })
    deps.mp.get.mockResolvedValueOnce(page([fundRaw(), spendAt(1, offset)], 2))
    const out = await run(deps)
    expect(out.result).toBe('ok')
    expect(importedIds(deps)).toEqual(['1'])
    expect(deps.recordSkippedFunds).toHaveBeenCalledWith([
      { payment_id: '9001', status: 'approved', amount: 25000, date_approved: FUND_AT, date_created: FUND_AT },
    ])
    const dropped = recordDropped.mock.calls.flatMap((c) => c[0])
    expect(dropped).toEqual([
      expect.objectContaining({ paymentId: '9001', reason: 'other', operationType: 'operation_fund', collectorIsMe: true }),
    ])
    expect(out.stats).toMatchObject({ fetched: 2, kept: 1, held: 0 })
    expect(out.stats.dropped.other).toBe(1)
  })

  it('skips the fund in both page orders, across pages of the same window', async () => {
    for (const order of ['fund-first', 'spend-first'] as const) {
      const fill = Array.from({ length: 49 }, (_, i) => rawPayment({ id: 5000 + i, transaction_amount: 10 }))
      const fund = fundRaw()
      const spend = spendAt(1, 10)
      const p1 = order === 'fund-first' ? [fund, ...fill] : [spend, ...fill]
      const p2 = order === 'fund-first' ? [spend] : [fund]
      const deps = makeDeps({
        mp: {
          get: vi.fn(async (_p: string, _t: string, q?: Record<string, string>) =>
            q?.offset === '0' ? page(p1, 51) : page(p2, 51),
          ),
          refreshToken: vi.fn(),
        } as never,
      })
      const out = await run(deps)
      expect(out.result).toBe('ok')
      expect(importedIds(deps)).toContain('1')
      expect(importedIds(deps)).not.toContain('9001')
      expect(deps.recordSkippedFunds).toHaveBeenCalledTimes(1)
    }
  })

  it('a money_transfer or a recurring_payment by the owner also counts as a spend', async () => {
    for (const operation_type of ['money_transfer', 'recurring_payment']) {
      const deps = makeDeps()
      deps.mp.get.mockResolvedValueOnce(page([spendAt(2, 5, { operation_type }), fundRaw()], 2))
      await run(deps)
      expect(importedIds(deps)).not.toContain('9001')
      expect(deps.recordSkippedFunds).toHaveBeenCalledTimes(1)
    }
  })

  it('keeps the fund when the spend is 16+ minutes later, >2 minutes earlier, another amount or not approved', async () => {
    for (const spend of [
      spendAt(1, 16),
      spendAt(1, -3),
      spendAt(1, -15),
      spendAt(1, 5, { transaction_amount: 25000.01 }),
      spendAt(1, 5, { status: 'pending' }),
    ]) {
      const deps = makeDeps()
      deps.mp.get.mockResolvedValueOnce(page([fundRaw(), spend], 2))
      await run(deps)
      expect(importedIds(deps)).toContain('9001')
      expect(deps.recordSkippedFunds).not.toHaveBeenCalled()
    }
  })

  it('one spend neutralizes only one fund (the nearest); the other fund is imported', async () => {
    const deps = makeDeps()
    deps.mp.get.mockResolvedValueOnce(
      page([fundRaw({ id: 1, date_created: at(-10), date_approved: at(-10) }), fundRaw({ id: 2 }), spendAt(3, 1)], 3),
    )
    await run(deps)
    expect(deps.recordSkippedFunds).toHaveBeenCalledWith([expect.objectContaining({ payment_id: '2' })])
    expect(importedIds(deps)).toEqual(expect.arrayContaining(['1', '3']))
    expect(importedIds(deps)).not.toContain('2')
  })

  it('run 1 records the skip; run 2 sees the fund without its spend and does NOT import it', async () => {
    const store = fakeStore()
    const d1 = store.deps()
    d1.mp.get.mockResolvedValueOnce(page([fundRaw(), spendAt(1, 5)], 2))
    expect((await run(d1)).result).toBe('ok')
    expect(store.ids).toEqual(new Set(['1', '9001']))
    expect(importedIds(d1)).toEqual(['1'])

    const recordDropped = vi.fn(async () => {})
    const d2 = store.deps()
    d2.recordDropped = recordDropped
    d2.mp.get.mockResolvedValueOnce(page([fundRaw()], 1))
    expect((await run(d2)).result).toBe('ok')
    // Replayed to the RPC like any seen row (the RPC skips it), never judged or reported again.
    expect(allRows(d2)).toEqual([expect.objectContaining({ payment_id: '9001', operation_type: 'money_transfer' })])
    expect(d2.recordSkippedFunds).not.toHaveBeenCalled()
    expect(recordDropped).not.toHaveBeenCalled()
  })

  it('a seen fund keeps its spend: the spend does not also neutralize a new fund', async () => {
    const store = fakeStore()
    store.ids.add('9001')
    const deps = store.deps()
    deps.mp.get.mockResolvedValueOnce(
      page([fundRaw(), fundRaw({ id: 9002, date_created: at(-5), date_approved: at(-5) }), spendAt(1, 1)], 3),
    )
    await run(deps)
    expect(deps.recordSkippedFunds).not.toHaveBeenCalled()
    expect(importedIds(deps)).toContain('9002')
  })

  it('if the skip cannot be recorded, the fund is not imported and the run is not complete', async () => {
    const store = fakeStore({ failSkipRecord: true })
    const deps = store.deps()
    deps.mp.get.mockResolvedValueOnce(page([fundRaw(), spendAt(1, 5)], 2))
    const out = await run(deps)
    expect(out).toMatchObject({ result: 'partial', errorClass: 'unexpected', cursor: null })
    expect(importedIds(deps)).toEqual(['1'])
    expect(store.ids.has('9001')).toBe(false)
  })

  it('a refunded fund that was already imported is sent to the RPC as a void', async () => {
    const store = fakeStore()
    store.ids.add('9001')
    const deps = store.deps()
    deps.mp.get.mockResolvedValueOnce(page([fundRaw({ status: 'refunded' })], 1))
    await run(deps)
    expect(allRows(deps)).toEqual([
      expect.objectContaining({ payment_id: '9001', status: 'refunded', operation_type: 'money_transfer' }),
    ])
  })

  it('holds a fund within 15 minutes of the window end for the next run (counted as held)', async () => {
    const recent = new Date(NOW.getTime() - 5 * MIN).toISOString()
    const deps = makeDeps()
    deps.mp.get.mockResolvedValueOnce(page([fundRaw({ date_created: recent, date_approved: recent })], 1))
    const out = await run(deps)
    expect(out.result).toBe('ok')
    expect(deps.importPayments).not.toHaveBeenCalled()
    expect(out.stats).toMatchObject({ fetched: 1, kept: 0, held: 1 })
  })

  it('a failed fund import makes the run partial (the cursor stays)', async () => {
    const deps = makeDeps({
      importPayments: vi.fn(async () => ({ posted: 0, voided: 0, skipped: 0, needsReview: 0, failed: 1 })),
    })
    deps.mp.get.mockResolvedValueOnce(page([fundRaw()], 1))
    const out = await run(deps)
    expect(out).toMatchObject({ result: 'partial', errorClass: 'unexpected', cursor: null })
  })
})

function deps0() {
  return makeDeps()
}

describe('runSyncBatch (D18, R4.1)', () => {
  const outcome = { result: 'ok', errorClass: null, cursor: NOW.toISOString(), stats: emptyStats() } as const
  it('skips non-active connections, finishes the rest and isolates a crash', async () => {
    const finish = vi.fn(async () => {})
    const runOne = vi.fn(async (c: SyncConnection) => {
      if (c.userId === 'boom') throw new Error('x')
      return outcome
    })
    const summary = await runSyncBatch(
      { run: runOne, finish, nowMs: () => NOW.getTime() },
      [
        conn({ userId: 'ok' }),
        conn({ userId: 'lapsed', status: 'plus_lapsed' }),
        conn({ userId: 'recon', status: 'needs_reconnect' }),
        conn({ userId: 'boom' }),
      ],
      NOW.getTime() + 1000,
    )
    expect(runOne).toHaveBeenCalledTimes(2)
    expect(finish).toHaveBeenCalledWith('ok', outcome)
    expect(finish).toHaveBeenCalledWith('boom', {
      result: 'error',
      errorClass: 'unexpected',
      cursor: null,
      stats: emptyStats(),
    })
    expect(summary).toEqual({ processed: 2, skipped: 2, deferred: 0 })
  })

  it('defers connections that are claimed after the deadline', async () => {
    const runOne = vi.fn(async () => outcome)
    const summary = await runSyncBatch(
      { run: runOne, finish: vi.fn(), nowMs: () => NOW.getTime() + 5000 },
      [conn()],
      NOW.getTime(),
    )
    expect(runOne).not.toHaveBeenCalled()
    expect(summary.deferred).toBe(1)
  })
})

describe('verifyCronSecret', () => {
  it('accepts only the exact secret and rejects empty/missing', async () => {
    expect(await verifyCronSecret('s3cret-value', 's3cret-value')).toBe(true)
    expect(await verifyCronSecret('s3cret-valuX', 's3cret-value')).toBe(false)
    expect(await verifyCronSecret(null, 's3cret-value')).toBe(false)
    expect(await verifyCronSecret('', '')).toBe(false)
    expect(await verifyCronSecret('x', undefined)).toBe(false)
  })
})
