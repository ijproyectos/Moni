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
})
