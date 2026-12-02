import { buildPlanViews } from '@/features/cards/domain/plans'
import { summarizeInstallmentDebt } from './installmentDebt'

describe('summarizeInstallmentDebt', () => {
  it('adds what is left and takes the latest end month', () => {
    expect(
      summarizeInstallmentDebt([
        { remainingCents: 100_00, endsOn: '2027-02-10' },
        { remainingCents: 250_00, endsOn: '2027-06-10' },
        { remainingCents: 0, endsOn: '2028-01-10' },
      ]),
    ).toEqual({ remainingCents: 350_00, plans: 2, endsInMonth: '2027-06-01' })
  })

  it('is null when there are no installments left', () => {
    expect(summarizeInstallmentDebt([])).toBeNull()
    expect(summarizeInstallmentDebt([{ remainingCents: 0, endsOn: '2027-01-10' }])).toBeNull()
  })

  it('includes the scheduled installments in what is owed and in the end month', () => {
    const views = buildPlanViews({
      plans: [
        { id: 'p', accountId: 'c', description: 'Heladera', totalCents: 300_00, count: 3, firstNumber: 1 },
      ],
      installments: [
        { transactionId: 't1', planId: 'p', number: 1, amountCents: 100_00, closingOn: '2026-11-15', status: 'posted' },
        { transactionId: 't2', planId: 'p', number: 2, amountCents: 100_00, closingOn: '2026-12-15', status: 'scheduled' },
        { transactionId: 't3', planId: 'p', number: 3, amountCents: 100_00, closingOn: '2027-01-15', status: 'scheduled' },
      ],
      dueDayByAccount: new Map([['c', 25]]),
      today: '2026-11-20',
    })
    // Installment 1 is behind (closed 15 Nov); 2 and 3 are not confirmed yet but are still owed.
    expect(summarizeInstallmentDebt(views)).toEqual({
      remainingCents: 200_00,
      plans: 1,
      endsInMonth: '2027-01-01',
    })
  })
})
