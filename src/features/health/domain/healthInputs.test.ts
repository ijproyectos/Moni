import { buildHealthInputs, budgetCompliance, cushionMonths, type HealthSources } from './healthInputs'

const base: HealthSources = {
  months: ['2026-09-01', '2026-10-01', '2026-11-01'],
  summaries: [
    { incomeCents: 1_000_00, expenseCents: 900_00 },
    { incomeCents: 1_200_00, expenseCents: 1_000_00 },
    { incomeCents: 0, expenseCents: 300_00 },
  ],
  installments: [
    { status: 'posted', amountCents: 100_00, closingOn: '2026-10-23' },
    { status: 'posted', amountCents: 40_00, closingOn: '2027-03-23' },
  ],
  fixedPayments: [
    { status: 'posted', amountCents: 200_00, paidOn: '2026-10-10', voidedElsewhere: false },
    { status: 'posted', amountCents: 999_00, paidOn: '2026-10-11', voidedElsewhere: true },
  ],
  subscriptionCharges: [{ status: 'posted', amountCents: 20_00, dueOn: '2026-10-05', voidedElsewhere: false }],
  hasFixedOrSubscriptions: true,
  budgets: [undefined, [{ state: 'ok' }, { state: 'over' }, { state: 'warning' }, { state: 'ok' }] as never, []],
}

describe('buildHealthInputs', () => {
  it('maps each month to its factors', () => {
    const [sep, oct, nov] = buildHealthInputs(base)
    expect(sep).toMatchObject({ incomeCents: 1_000_00, installmentsCents: 0, fixedCents: 0, budgetCompliance: null })
    expect(oct).toMatchObject({
      incomeCents: 1_200_00,
      expenseCents: 1_000_00,
      installmentsCents: 100_00,
      fixedCents: 220_00,
      budgetCompliance: 0.75,
    })
    expect(nov?.budgetCompliance).toBeNull()
  })

  it('counts scheduled installments in the month their statement closes (commitment), and ignores other months', () => {
    const [sep, oct, nov] = buildHealthInputs({
      ...base,
      installments: [
        { status: 'posted', amountCents: 100_00, closingOn: '2026-10-23' },
        { status: 'scheduled', amountCents: 100_00, closingOn: '2026-11-23' },
        { status: 'scheduled', amountCents: 100_00, closingOn: '2026-12-23' },
        { status: 'scheduled', amountCents: 30_00, closingOn: '2026-10-23' },
      ],
    })
    expect(sep?.installmentsCents).toBe(0)
    expect(oct?.installmentsCents).toBe(130_00)
    expect(nov?.installmentsCents).toBe(100_00)
  })

  it('is null when no installment falls inside the window', () => {
    const [sep] = buildHealthInputs({
      ...base,
      installments: [{ status: 'scheduled', amountCents: 100_00, closingOn: '2027-06-23' }],
    })
    expect(sep?.installmentsCents).toBeNull()
  })

  it('uses the expected income for the current month (average of the previous ones)', () => {
    const nov = buildHealthInputs(base)[2]
    expect(nov?.incomeCents).toBe(1_100_00)
  })

  it('leaves out factors the person does not have', () => {
    const [sep] = buildHealthInputs({
      ...base,
      installments: [],
      hasFixedOrSubscriptions: false,
    })
    expect(sep?.installmentsCents).toBeNull()
    expect(sep?.fixedCents).toBeNull()
  })

  it('skips months that have not loaded and has no income when there is none anywhere', () => {
    const r = buildHealthInputs({
      ...base,
      summaries: [undefined, { incomeCents: 0, expenseCents: 5 }, { incomeCents: 0, expenseCents: 5 }],
    })
    expect(r.map((m) => m.month)).toEqual(['2026-10-01', '2026-11-01'])
    expect(r[0]?.incomeCents).toBeNull()
    expect(r[1]?.incomeCents).toBeNull()
  })
})

describe('budgetCompliance', () => {
  it('is the share of budgets not exceeded', () => {
    expect(budgetCompliance([{ state: 'ok' }, { state: 'over' }])).toBe(0.5)
    expect(budgetCompliance([])).toBeNull()
    expect(budgetCompliance(undefined)).toBeNull()
  })
})

describe('cushion in buildHealthInputs', () => {
  it('is null for everyone when there are no savings records (existing behavior)', () => {
    expect(buildHealthInputs(base).map((m) => m.cushionMonths)).toEqual([null, null, null])
    expect(buildHealthInputs({ ...base, savingsBalanceCents: null }).map((m) => m.cushionMonths)).toEqual([null, null, null])
  })

  it('only the current month gets it: balance / average expense of months with expenses; past months stay null', () => {
    // expenses 900, 1000, 300 -> average 733.33; balance 1100 -> 1.5 months
    const inputs = buildHealthInputs({ ...base, savingsBalanceCents: 1_100_00 })
    expect(inputs[0]?.cushionMonths).toBeNull()
    expect(inputs[1]?.cushionMonths).toBeNull()
    expect(inputs[2]?.cushionMonths).toBeCloseTo(1_100 / ((900 + 1000 + 300) / 3), 10)
  })

  it('a recorded zero balance is 0 months, not null', () => {
    expect(cushionMonths(0, base.summaries)).toBe(0)
  })

  it('ignores months without expenses or not loaded in the average, and is null without any expense', () => {
    expect(
      cushionMonths(600_00, [undefined, { incomeCents: 1, expenseCents: 0 }, { incomeCents: 1, expenseCents: 300_00 }]),
    ).toBe(2)
    expect(cushionMonths(600_00, [{ incomeCents: 1, expenseCents: 0 }, undefined])).toBeNull()
  })

  it('never goes below 0 months when withdrawals exceed deposits', () => {
    expect(cushionMonths(-50_00, [{ incomeCents: 1, expenseCents: 100_00 }])).toBe(0)
  })
})

describe('savings do not lower the margin', () => {
  it('maps consumption (expense minus savings_out) to the month input', () => {
    const inputs = buildHealthInputs({
      ...base,
      summaries: [undefined, { incomeCents: 1_200_00, expenseCents: 1_000_00, savingsOutCents: 400_00 }, undefined],
    })
    expect(inputs[0]?.expenseCents).toBe(600_00)
  })

  it('treats a missing savingsOutCents as 0', () => {
    const inputs = buildHealthInputs({ ...base, summaries: [{ incomeCents: 1, expenseCents: 700_00 }, undefined, undefined] })
    expect(inputs[0]?.expenseCents).toBe(700_00)
  })

  it('the cushion averages consumption, not gross expense', () => {
    const months = [
      { incomeCents: 1, expenseCents: 500_00, savingsOutCents: 200_00 },
      { incomeCents: 1, expenseCents: 400_00, savingsOutCents: 100_00 },
    ]
    expect(cushionMonths(600_00, months)).toBeCloseTo(600 / 300, 10)
    // A month that only saved has no consumption and is left out of the average.
    expect(cushionMonths(600_00, [{ incomeCents: 1, expenseCents: 100_00, savingsOutCents: 100_00 }, ...months.slice(0, 1)])).toBeCloseTo(2, 10)
  })
})
