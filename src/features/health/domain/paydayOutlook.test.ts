import { paydayOutlook, PAYDAY_MAX_AGE_DAYS, type PaydayDue, type PaydayOutlookInput } from './paydayOutlook'

const incomes = [
  { occurredOn: '2026-09-25', amountCents: 500_000_00 },
  { occurredOn: '2026-10-25', amountCents: 500_000_00 },
]
const base: PaydayOutlookInput = {
  today: '2026-11-15',
  incomes,
  // 220.000 spent from Oct 25 to Nov 15 (22 days) = 10.000 per day
  expenses: [{ id: 't1', occurredOn: '2026-11-02', amountCents: 220_000_00 }],
  balanceCents: 150_000_00,
  dues: [],
  scheduledPaid: [],
}

describe('paydayOutlook', () => {
  it('reaches payday with a cushion when the balance covers the current pace', () => {
    const out = paydayOutlook(base)
    expect(out).toMatchObject({
      kind: 'ok',
      reaches: true,
      severity: 'none',
      nextPaydayOn: '2026-11-25',
      daysLeft: 10,
      monthsObserved: 2,
      dailyPaceCents: 10_000_00,
      shortfallCents: 0,
      // 150.000 - 10.000 x 11 days
      cushionCents: 40_000_00,
      byObligations: false,
      // 150.000 / 11 days
      dailyBudgetCents: 13_636_36,
    })
  })

  it('reports the shortfall when the pace outlasts the balance', () => {
    const out = paydayOutlook({ ...base, balanceCents: 90_000_00 })
    expect(out).toMatchObject({ kind: 'ok', reaches: false, shortfallCents: 20_000_00, cushionCents: 0 })
  })

  it('never shows a negative budget per day when the balance is negative', () => {
    const out = paydayOutlook({ ...base, balanceCents: -5_000_00 })
    expect(out).toMatchObject({ kind: 'ok', reaches: false, severity: 'risk', dailyBudgetCents: 0 })
  })

  it('has no payday without income', () => {
    expect(paydayOutlook({ ...base, incomes: [] })).toEqual({ kind: 'sin-ingresos' })
  })

  it('does not project a payday from stale income', () => {
    const old = [{ occurredOn: '2026-05-25', amountCents: 500_000_00 }]
    expect(PAYDAY_MAX_AGE_DAYS).toBe(62)
    expect(paydayOutlook({ ...base, incomes: old })).toEqual({ kind: 'sin-cobro-reciente', lastPaydayOn: '2026-05-25' })
  })

  it('says it is payday today instead of a zero-day estimate', () => {
    expect(paydayOutlook({ ...base, today: '2026-11-25', incomes })).toMatchObject({
      kind: 'cobras-hoy',
    })
  })

  it('looks at next month when the salary already arrived today', () => {
    const out = paydayOutlook({
      ...base,
      today: '2026-11-25',
      incomes: [...incomes, { occurredOn: '2026-11-25', amountCents: 500_000_00 }],
      expenses: [],
    })
    expect(out).toMatchObject({ kind: 'sin-gastos', nextPaydayOn: '2026-12-25', daysLeft: 30 })
  })

  it('asks for accounts when there is no balance to measure against', () => {
    expect(paydayOutlook({ ...base, balanceCents: null })).toMatchObject({
      kind: 'sin-saldo',
      nextPaydayOn: '2026-11-25',
      daysLeft: 10,
    })
  })

  it('does not invent a pace when no expense was recorded since the last payday', () => {
    const out = paydayOutlook({ ...base, expenses: [{ id: 't9', occurredOn: '2026-10-01', amountCents: 9_000_00 }] })
    expect(out.kind).toBe('sin-gastos')
    expect(out).not.toHaveProperty('shortfallCents')
  })

  it('flags a single month of history', () => {
    const out = paydayOutlook({ ...base, incomes: incomes.slice(1) })
    expect(out).toMatchObject({ kind: 'ok', monthsObserved: 1 })
  })

  describe('obligations due before payday', () => {
    const due = (over: Partial<PaydayDue> = {}): PaydayDue => ({
      name: 'Alquiler',
      dueOn: '2026-11-16',
      amountCents: 500_000_00,
      source: 'fijo',
      cashFunded: true,
      ...over,
    })
    // Low pace: 11.000 over 22 days = 500 per day.
    const lowPace = { ...base, balanceCents: 800_000_00, expenses: [{ id: 'a', occurredOn: '2026-11-02', amountCents: 11_000_00 }] }

    it('does not say "comfortable" when the rent leaves a thin balance: the per-day budget uses what is really available', () => {
      const without = paydayOutlook(lowPace)
      const withRent = paydayOutlook({ ...lowPace, dues: [due()] })
      expect(without).toMatchObject({ kind: 'ok', reaches: true, dailyBudgetCents: 72_727_27 })
      expect(withRent).toMatchObject({
        kind: 'ok',
        reaches: true,
        // (800.000 - 500.000) / 11 days
        dailyBudgetCents: 27_272_73,
        breakdown: { balanceCents: 800_000_00, duesCents: 500_000_00, duesCount: 1, availableCents: 300_000_00 },
      })
    })

    it('turns it into a shortfall when the rent plus the pace do not fit', () => {
      const out = paydayOutlook({
        ...base,
        balanceCents: 800_000_00,
        expenses: [{ id: 'a', occurredOn: '2026-11-02', amountCents: 660_000_00 }], // 30.000 per day
        dues: [due()],
      })
      // available 300.000, pace 30.000 x 11 days = 330.000
      expect(out).toMatchObject({ kind: 'ok', reaches: false, byObligations: false, shortfallCents: 30_000_00 })
    })

    it('is a shortfall of exactly the difference when obligations alone exceed the balance, whatever the pace', () => {
      const out = paydayOutlook({ ...lowPace, balanceCents: 300_000_00, dues: [due()] })
      expect(out).toMatchObject({
        kind: 'ok',
        reaches: false,
        byObligations: true,
        shortfallCents: 200_000_00,
        dailyBudgetCents: 0,
        breakdown: { availableCents: -200_000_00 },
      })
    })

    it('also applies when no daily expense was recorded', () => {
      const out = paydayOutlook({ ...base, expenses: [], balanceCents: 300_000_00, dues: [due()] })
      expect(out).toMatchObject({ kind: 'ok', byObligations: true, shortfallCents: 200_000_00 })
    })

    it('counts the day of the payday and today, and overdue unpaid obligations', () => {
      const out = paydayOutlook({
        ...lowPace,
        dues: [
          due({ name: 'Hoy', dueOn: '2026-11-15', amountCents: 1_000_00 }),
          due({ name: 'El día del cobro', dueOn: '2026-11-25', amountCents: 2_000_00 }),
          due({ name: 'Vencido', dueOn: '2026-11-01', amountCents: 4_000_00 }),
        ],
      })
      expect(out).toMatchObject({ kind: 'ok', breakdown: { duesCents: 7_000_00, duesCount: 3 } })
    })

    it('does not subtract what is due after payday', () => {
      const out = paydayOutlook({ ...lowPace, dues: [due({ dueOn: '2026-11-26' })] })
      expect(out).toMatchObject({ kind: 'ok', breakdown: { duesCents: 0, duesCount: 0, availableCents: 800_000_00 } })
    })

    it('does not subtract what is charged to a card or other accounts, and says it left them out', () => {
      const out = paydayOutlook({ ...lowPace, dues: [due({ cashFunded: false }), due({ name: 'Sin fecha', dueOn: null })] })
      expect(out).toMatchObject({
        kind: 'ok',
        breakdown: { duesCents: 0, duesCount: 0, notCountedCount: 2, availableCents: 800_000_00 },
      })
    })

    it('lists the biggest obligations first', () => {
      const out = paydayOutlook({
        ...lowPace,
        dues: [due({ name: 'A', amountCents: 1_00 }), due({ name: 'B', amountCents: 9_00 }), due({ name: 'C', amountCents: 5_00 }), due({ name: 'D', amountCents: 3_00 })],
      })
      expect(out.kind === 'ok' && out.breakdown.topDues.map((d) => d.name)).toEqual(['B', 'C', 'D'])
    })

    it('keeps a fixed bill already paid in the window out of the pace (linked movement)', () => {
      // 220.000 spent, of which 120.000 is the rent paid on Nov 2: the daily pace is 100.000 / 22 days.
      const input = {
        ...base,
        expenses: [
          { id: 'rent', occurredOn: '2026-11-02', amountCents: 120_000_00 },
          { id: 'food', occurredOn: '2026-11-05', amountCents: 100_000_00 },
        ],
      }
      const naive = paydayOutlook(input)
      const out = paydayOutlook({ ...input, scheduledPaid: [{ transactionId: 'rent', occurredOn: '2026-11-02', amountCents: 120_000_00 }] })
      expect(naive).toMatchObject({ dailyPaceCents: 10_000_00 })
      expect(out).toMatchObject({ kind: 'ok', dailyPaceCents: 4_545_45 })
    })

    it('keeps a paid subscription charge out of the pace by amount when it is not linked to its movement', () => {
      const out = paydayOutlook({
        ...base,
        expenses: [{ id: 'x', occurredOn: '2026-11-02', amountCents: 220_000_00 }],
        scheduledPaid: [
          { transactionId: null, occurredOn: '2026-11-03', amountCents: 120_000_00 },
          // outside the window: ignored
          { transactionId: null, occurredOn: '2026-09-03', amountCents: 50_000_00 },
        ],
      })
      expect(out).toMatchObject({ kind: 'ok', dailyPaceCents: 4_545_45 })
    })

    it('does not invent a pace when everything spent was a scheduled payment', () => {
      const out = paydayOutlook({
        ...base,
        scheduledPaid: [{ transactionId: 't1', occurredOn: '2026-11-02', amountCents: 220_000_00 }],
      })
      expect(out.kind).toBe('sin-gastos')
    })
  })
})
