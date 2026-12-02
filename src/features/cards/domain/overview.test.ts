import { parseCardOverview, splitStatements, type Statement } from './overview'

const rawStatement = (closingOn: string | null) => ({
  closing_on: closingOn,
  due_on: null,
  charged: 100,
  paid: 0,
  remaining: 100,
  phase: 'open',
  status: 'open',
})

const raw = (closingDay: number | null, closings: (string | null)[]) => ({
  account_id: 'c1',
  configured: closingDay !== null,
  credit_limit: null,
  closing_day: closingDay,
  due_day: null,
  billed: 0,
  open: 0,
  future: 0,
  debt_total: 0,
  in_favor: 0,
  available: null,
  next_closing_on: null,
  next_due_on: null,
  statements: closings.map(rawStatement),
})

describe('parseCardOverview: isStatement', () => {
  it('is false for every bucket of a card without closing day', () => {
    const overview = parseCardOverview(raw(null, ['2026-11-03', '2026-11-08', null]))
    expect(overview?.statements.map((s) => s.isStatement)).toEqual([false, false, false])
  })

  it('is true for dated buckets of a card with closing day, false for the opening debt', () => {
    const overview = parseCardOverview(raw(15, [null, '2026-11-15']))
    expect(overview?.statements.map((s) => s.isStatement)).toEqual([false, true])
  })
})

describe('parseCardOverview: scheduled installments', () => {
  it('defaults every scheduled field to zero on an older function version without them', () => {
    const overview = parseCardOverview(raw(15, ['2026-11-15']))
    expect(overview).toMatchObject({
      scheduledTotalCents: 0,
      scheduledDueTotalCents: 0,
      scheduledDueCount: 0,
      scheduledByStatement: [],
    })
  })

  it('reads the scheduled totals and the amount per statement as cents', () => {
    const overview = parseCardOverview({
      ...raw(15, ['2026-11-15']),
      debt_total: 100,
      available: 700,
      credit_limit: 1000,
      scheduled_total: 200.5,
      scheduled_due_total: 50,
      scheduled_due_count: 1,
      scheduled_by_statement: [
        { closing_on: '2026-11-15', amount: 50, count: 1, due: true },
        { closing_on: '2026-12-15', amount: 150.5, count: 3, due: false },
      ],
    })
    expect(overview).toMatchObject({
      debtTotalCents: 10_000,
      availableCents: 70_000,
      scheduledTotalCents: 20_050,
      scheduledDueTotalCents: 5_000,
      scheduledDueCount: 1,
    })
    expect(overview?.scheduledByStatement).toEqual([
      { closingOn: '2026-11-15', amountCents: 5_000, count: 1, due: true },
      { closingOn: '2026-12-15', amountCents: 15_050, count: 3, due: false },
    ])
  })
})

describe('splitStatements', () => {
  const base: Statement = {
    closingOn: '2026-11-03',
    dueOn: null,
    isStatement: false,
    chargedCents: 20_000_00,
    paidCents: 0,
    remainingCents: 20_000_00,
    status: 'open',
  }

  it('groups the per-day buckets of a card without closing day into one sum', () => {
    const result = splitStatements([
      base,
      { ...base, closingOn: '2026-11-08', chargedCents: 15_000_00 },
    ])
    expect(result.statements).toEqual([])
    expect(result.unstatemented).toEqual({
      totalCents: 35_000_00,
      dates: ['2026-11-03', '2026-11-08'],
    })
  })

  it('keeps real statements and the opening debt, and returns no group when there is nothing loose', () => {
    const opening = { ...base, closingOn: null }
    const real = { ...base, closingOn: '2026-11-15', isStatement: true }
    const result = splitStatements([opening, real])
    expect(result.statements).toEqual([opening, real])
    expect(result.unstatemented).toBeNull()
  })
})
