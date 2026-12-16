import {
  changesLabel,
  countNewMovements,
  readLastSeen,
  writeLastSeen,
  type ChangeCandidate,
} from './homeChanges'

const tx = (over: Partial<ChangeCandidate> & { id: string }): ChangeCandidate => ({
  kind: 'expense',
  status: 'posted',
  voidedAt: null,
  createdAt: '2026-12-16T12:00:00Z',
  installmentPlanId: null,
  ...over,
})
const SINCE = '2026-12-16T10:00:00Z'

describe('countNewMovements', () => {
  it('counts what was created after the last review', () => {
    const list = [tx({ id: 'a' }), tx({ id: 'b' }), tx({ id: 'c', kind: 'income' }), tx({ id: 'old', createdAt: '2026-12-15T09:00:00Z' })]
    expect(countNewMovements(list, SINCE)).toBe(3)
  })

  it('is zero when nothing is new, or when there was no previous review', () => {
    expect(countNewMovements([tx({ id: 'old', createdAt: '2026-12-01T00:00:00Z' })], SINCE)).toBe(0)
    expect(countNewMovements([tx({ id: 'a' })], null)).toBe(0)
    expect(countNewMovements([tx({ id: 'a' })], 'not a date')).toBe(0)
  })

  it('ignores voided and non-posted movements and other kinds', () => {
    const list = [
      tx({ id: 'v1', status: 'voided' }),
      tx({ id: 'v2', voidedAt: '2026-12-16T11:00:00Z' }),
      tx({ id: 'k', kind: 'settlement_in' as ChangeCandidate['kind'] }),
      tx({ id: 'ok' }),
    ]
    expect(countNewMovements(list, SINCE)).toBe(1)
  })

  it('counts duplicates once, and a purchase in cuotas as one movement', () => {
    const list = [
      tx({ id: 'a' }),
      tx({ id: 'a' }),
      tx({ id: 'i1', installmentPlanId: 'p' }),
      tx({ id: 'i2', installmentPlanId: 'p' }),
      tx({ id: 'i3', installmentPlanId: 'p' }),
    ]
    expect(countNewMovements(list, SINCE)).toBe(2)
  })
})

describe('changesLabel', () => {
  it('uses the singular for one', () => {
    expect(changesLabel(1)).toBe('Se cargó 1 movimiento')
    expect(changesLabel(3)).toBe('Se cargaron 3 movimientos')
  })
})

describe('last seen storage', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips per user under the versioned key', () => {
    expect(readLastSeen('u1')).toBeNull()
    writeLastSeen('u1', new Date('2026-12-16T10:00:00Z'))
    expect(localStorage.getItem('moni.home.lastSeen.v1:u1')).toBe('2026-12-16T10:00:00.000Z')
    expect(readLastSeen('u1')).toBe('2026-12-16T10:00:00.000Z')
    expect(readLastSeen('u2')).toBeNull()
  })

  it('does not break when storage throws', () => {
    const boom = () => {
      throw new Error('denied')
    }
    expect(readLastSeen('u1', { getItem: boom })).toBeNull()
    expect(() => writeLastSeen('u1', new Date(), { setItem: boom })).not.toThrow()
  })
})
