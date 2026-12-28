import {
  addsToBalance,
  countsInStatistics,
  groupKindLabel,
  isConfirmable,
  isSavingsMove,
  movementBrand,
  savedCents,
  statisticsKind,
  isScheduled,
  signedAmount,
  transactionFormSchema,
  transferFormSchema,
} from './transaction'
import { makeTransaction } from './testing'

const ID_A = '11111111-1111-4111-8111-111111111111'
const ID_B = '22222222-2222-4222-8222-222222222222'

describe('transactionFormSchema', () => {
  const valid = {
    kind: 'expense',
    accountId: ID_A,
    categoryId: ID_B,
    amount: '1.234,50',
    occurredOn: '2026-10-10',
    note: '  Almuerzo ',
  }

  it('converts the amount to cents and trims the note', () => {
    const parsed = transactionFormSchema.parse(valid)
    expect(parsed.amount).toBe(123450)
    expect(parsed.note).toBe('Almuerzo')
  })

  it('turns an empty note into null', () => {
    expect(transactionFormSchema.parse({ ...valid, note: '' }).note).toBeNull()
    expect(transactionFormSchema.parse({ ...valid, note: undefined }).note).toBeNull()
  })

  it('rejects zero, malformed amounts, bad dates and long notes', () => {
    expect(transactionFormSchema.safeParse({ ...valid, amount: '0' }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...valid, amount: 'abc' }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...valid, occurredOn: '2026-02-30' }).success).toBe(
      false,
    )
    expect(transactionFormSchema.safeParse({ ...valid, note: 'x'.repeat(201) }).success).toBe(false)
  })

  it('does not allow reserved kinds from the form', () => {
    expect(transactionFormSchema.safeParse({ ...valid, kind: 'settlement_out' }).success).toBe(
      false,
    )
  })
})

describe('transferFormSchema', () => {
  it('requires different accounts', () => {
    const result = transferFormSchema.safeParse({
      fromAccountId: ID_A,
      toAccountId: ID_A,
      amount: '100',
      occurredOn: '2026-10-10',
    })
    expect(result.success).toBe(false)
  })
})

describe('signedAmount', () => {
  it('signs income and expense and ignores voided or reserved kinds', () => {
    expect(signedAmount(makeTransaction({ kind: 'income' }))).toBe(10000)
    expect(signedAmount(makeTransaction({ kind: 'expense' }))).toBe(-10000)
    expect(signedAmount(makeTransaction({ status: 'voided' }))).toBe(0)
    expect(signedAmount(makeTransaction({ kind: 'shared_payment' }))).toBe(0)
  })
})

describe('addsToBalance', () => {
  it('matches the database rule for what raises an account balance', () => {
    expect(addsToBalance('income')).toBe(true)
    expect(addsToBalance('settlement_in')).toBe(true)
    expect(addsToBalance('adjustment_in')).toBe(true)
    for (const kind of ['expense', 'shared_payment', 'settlement_out', 'adjustment_out']) {
      expect(addsToBalance(kind)).toBe(false)
    }
  })
})

describe('scheduled installments', () => {
  const plan = { installmentPlanId: 'plan', installmentNumber: 2, installmentsTotal: 6 }

  it('is scheduled by status only, never by date', () => {
    expect(isScheduled(makeTransaction({ ...plan, status: 'scheduled', occurredOn: '2999-01-01' }))).toBe(true)
    expect(isScheduled(makeTransaction({ ...plan, status: 'scheduled', occurredOn: '2020-01-01' }))).toBe(true)
    // The current installment is posted and dated in the future: a real, confirmed charge.
    expect(isScheduled(makeTransaction({ ...plan, status: 'posted', occurredOn: '2999-01-01' }))).toBe(false)
    expect(isScheduled(makeTransaction({ status: 'voided' }))).toBe(false)
  })

  it('a posted future installment counts as usual; a scheduled one never counts', () => {
    const posted = makeTransaction({ ...plan, status: 'posted', occurredOn: '2999-01-01', amountCents: 7_000 })
    const scheduled = makeTransaction({ ...plan, status: 'scheduled', amountCents: 7_000 })
    expect(countsInStatistics(posted)).toBe(true)
    expect(signedAmount(posted)).toBe(-7_000)
    expect(countsInStatistics(scheduled)).toBe(false)
    expect(signedAmount(scheduled)).toBe(0)
  })

  it('can be confirmed once its statement closing date has arrived', () => {
    const row = makeTransaction({ ...plan, status: 'scheduled', statementClosingOn: '2026-11-15', occurredOn: '2026-11-15' })
    expect(isConfirmable(row, '2026-11-14')).toBe(false)
    expect(isConfirmable(row, '2026-11-15')).toBe(true)
    expect(isConfirmable({ ...row, status: 'posted' }, '2026-12-01')).toBe(false)
  })
})

describe('savings movements', () => {
  const out = makeTransaction({ kind: 'savings_out', amountCents: 5000 })
  const back = makeTransaction({ kind: 'savings_in', amountCents: 3000 })

  it('savings_in adds to the balance, savings_out takes from it', () => {
    expect(addsToBalance('savings_in')).toBe(true)
    expect(addsToBalance('savings_out')).toBe(false)
  })

  it('knows its kinds and labels them', () => {
    expect(isSavingsMove('savings_out')).toBe(true)
    expect(isSavingsMove('savings_in')).toBe(true)
    expect(isSavingsMove('expense')).toBe(false)
    expect(groupKindLabel('savings_out')).toBe('Ahorro')
    expect(groupKindLabel('savings_in')).toBe('Retiro de ahorro')
  })

  it('savedCents adds only posted savings_out, apart from spending', () => {
    expect(savedCents([out, back, { ...out, status: 'voided' }, makeTransaction({ kind: 'expense', amountCents: 900 })])).toBe(5000)
    expect(savedCents([])).toBe(0)
  })

  it('never counts as statistics: saving is not spending and a withdrawal is not income', () => {
    expect(countsInStatistics(out)).toBe(false)
    expect(countsInStatistics(back)).toBe(false)
    expect(statisticsKind(out)).toBeNull()
    expect(statisticsKind(back)).toBeNull()
    expect(statisticsKind({ ...out, status: 'voided' })).toBeNull()
    expect(signedAmount(out)).toBe(0)
    expect(signedAmount(back)).toBe(0)
  })
})

describe('movementBrand', () => {
  it('recognizes brands only on expenses and incomes', () => {
    expect(movementBrand('expense', 'UBER *TRIP')).toBe('uber')
    expect(movementBrand('income', 'Airbnb')).toBe('airbnb')
    expect(movementBrand('adjustment_in', 'Uber')).toBeNull()
    expect(movementBrand('savings_out', 'Netflix')).toBeNull()
    expect(movementBrand('group_expense', 'Uber')).toBeNull()
    expect(movementBrand('expense', null)).toBeNull()
  })
})

describe('transactionFormSchema: original in dollars', () => {
  const base = {
    kind: 'expense',
    accountId: ID_A,
    categoryId: ID_B,
    amount: '20',
    occurredOn: '2026-10-10',
  }
  const usd = { ...base, currency: 'USD', fxRate: 1350, originalAmountCents: 2000 }

  it('accepts pesos with no original, and USD with all of it', () => {
    expect(transactionFormSchema.safeParse(base).success).toBe(true)
    expect(transactionFormSchema.safeParse(usd).success).toBe(true)
  })

  it('rejects partial combinations', () => {
    expect(transactionFormSchema.safeParse({ ...base, currency: 'USD' }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...base, currency: 'USD', fxRate: 1350 }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...base, currency: 'USD', originalAmountCents: 2000 }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...base, fxRate: 1350, originalAmountCents: 2000 }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...base, currency: 'ARS', fxRate: 1350 }).success).toBe(false)
  })

  it('rejects a rate that is not positive and an original that is not a positive integer', () => {
    expect(transactionFormSchema.safeParse({ ...usd, fxRate: 0 }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...usd, fxRate: -5 }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...usd, originalAmountCents: 0 }).success).toBe(false)
    expect(transactionFormSchema.safeParse({ ...usd, originalAmountCents: 10.5 }).success).toBe(false)
  })
})
