import { buildPlanViews, scheduledCentsUntil } from './plans'

const plan = {
  id: 'p1',
  accountId: 'card',
  description: 'Celular',
  totalCents: 360_000_00,
  count: 12,
  firstNumber: 1,
}
const rows = (from: number, to: number, closing: (n: number) => string) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    transactionId: `t${from + i}`,
    planId: 'p1',
    number: from + i,
    amountCents: 30_000_00,
    closingOn: closing(from + i),
    status: 'posted' as const,
  }))
const monthly = (n: number) => `2026-${String(n).padStart(2, '0')}-15`
const dueDays = new Map([['card', 25]])

describe('buildPlanViews', () => {
  it('counts closed statements as paid and the rest as remaining', () => {
    // Installments 1..12 close on the 15th of Jan..Dec 2026; today is 20 Jun: 1-6 are behind.
    const [view] = buildPlanViews({
      plans: [plan],
      installments: rows(1, 12, monthly),
      dueDayByAccount: dueDays,
      today: '2026-06-20',
    })
    expect(view).toMatchObject({
      paid: 6,
      installmentCents: 30_000_00,
      remainingCents: 180_000_00,
      endsOn: '2026-12-25',
    })
  })

  it('adds the installments before "voy en la N" to the paid ones', () => {
    // Loaded on installment 4: rows 4..12 exist, none closed yet → 3 already behind.
    const [view] = buildPlanViews({
      plans: [{ ...plan, firstNumber: 4 }],
      installments: rows(4, 12, (n) =>
        `2026-${String(n + 3).padStart(2, '0')}-15`
          .replace('2026-13', '2027-01')
          .replace('2026-14', '2027-02')
          .replace('2026-15', '2027-03'),
      ),
      dueDayByAccount: dueDays,
      today: '2026-06-01',
    })
    expect(view?.paid).toBe(3)
    expect(view?.remainingCents).toBe(9 * 30_000_00)
  })

  it('a plan with every statement closed has nothing remaining', () => {
    const [view] = buildPlanViews({
      plans: [plan],
      installments: rows(1, 12, monthly),
      dueDayByAccount: dueDays,
      today: '2027-02-01',
    })
    expect(view).toMatchObject({ paid: 12, remainingCents: 0 })
  })

  it('sorts by the month each plan ends and skips plans without installments', () => {
    const second = { ...plan, id: 'p2', description: 'Zapatillas', count: 3 }
    const views = buildPlanViews({
      plans: [plan, second, { ...plan, id: 'p3' }],
      installments: [
        ...rows(1, 12, monthly),
        ...rows(1, 3, monthly).map((r) => ({ ...r, planId: 'p2' })),
      ],
      dueDayByAccount: dueDays,
      today: '2026-01-01',
    })
    expect(views.map((v) => v.description)).toEqual(['Zapatillas', 'Celular'])
  })
})

describe('buildPlanViews with scheduled installments', () => {
  // Installment 1 (current, posted) closes 15 Jun; 2..12 are scheduled on the 15th of the following months.
  const current = rows(1, 1, monthly).map((r) => ({ ...r, closingOn: '2026-06-15' }))
  const scheduled = rows(2, 12, monthly).map((r) => ({ ...r, status: 'scheduled' as const }))
  const build = (today: string, extra = [] as typeof scheduled) =>
    buildPlanViews({
      plans: [{ ...plan, firstNumber: 1 }],
      installments: [...current, ...scheduled.filter((r) => r.number >= 2), ...extra],
      dueDayByAccount: dueDays,
      today,
    })[0]

  it('keeps the posted current installment ahead and every scheduled one still to come', () => {
    // Rows: 1 posted (15 Jun), 2..12 scheduled at monthly(2..12): Feb..Dec; today 10 Jun → 2..5 closed (due), 6 closes 15 Jun.
    const view = build('2026-06-10')
    expect(view).toMatchObject({
      confirmedCount: 1,
      paid: 0,
      remainingCents: 12 * 30_000_00,
      endsOn: '2026-12-25',
    })
    expect(view?.dueCount).toBe(4)
    expect(view?.scheduledCount).toBe(7)
    expect(view?.scheduledCents).toBe(11 * 30_000_00)
    expect(view?.nextDue).toMatchObject({ transactionId: 't2', number: 2 })
  })

  it('does not count an unconfirmed installment as paid even after its statement closed', () => {
    const view = build('2026-07-01')
    expect(view?.paid).toBe(1) // only the confirmed installment 1 (closed 15 Jun)
    expect(view?.dueCount).toBe(5)
    expect(view?.remainingCents).toBe(11 * 30_000_00)
    expect(view?.installmentCents).toBe(30_000_00)
  })

  it('has nothing due before any scheduled statement closes', () => {
    const view = buildPlanViews({
      plans: [plan],
      installments: [
        ...rows(1, 1, monthly),
        ...rows(2, 3, monthly).map((r) => ({ ...r, status: 'scheduled' as const })),
      ],
      dueDayByAccount: dueDays,
      today: '2026-01-10',
    })[0]
    expect(view).toMatchObject({ dueCount: 0, scheduledCount: 2, nextDue: null, dueCents: 0 })
  })

  it('a corrected confirmed amount is what the plan keeps (voided rows never arrive)', () => {
    const view = buildPlanViews({
      plans: [plan],
      installments: rows(1, 1, monthly).map((r) => ({ ...r, amountCents: 31_000_00 })),
      dueDayByAccount: dueDays,
      today: '2026-01-10',
    })[0]
    expect(view?.installmentCents).toBe(31_000_00)
  })
})

describe('scheduledCentsUntil', () => {
  it('sums only scheduled rows closing on or before the limit', () => {
    const list = [
      { status: 'posted' as const, amountCents: 100, closingOn: '2026-06-15' },
      { status: 'scheduled' as const, amountCents: 200, closingOn: '2026-06-15' },
      { status: 'scheduled' as const, amountCents: 300, closingOn: '2026-05-15' },
      { status: 'scheduled' as const, amountCents: 400, closingOn: '2026-07-15' },
    ]
    expect(scheduledCentsUntil(list, '2026-06-30')).toBe(500)
  })
})
