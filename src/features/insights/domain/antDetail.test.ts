import type { AntGroup } from './ants'
import { antCost, antFrequency, antOccurrences, antTips, busiestDayLabel, type AntTip } from './antDetail'

const group = (over: Partial<AntGroup> = {}): AntGroup => ({
  categoryId: 'c1',
  categoryName: 'Comida',
  color: '#fff',
  icon: 'coffee',
  label: 'Cafecito',
  count: 4,
  totalCents: 12_000_00,
  averageCents: 3_000_00,
  yearlyProjectionCents: 144_000_00,
  ...over,
})
const tx = (id: string, occurredOn: string, over = {}) => ({
  id,
  kind: 'expense' as const,
  status: 'posted' as const,
  categoryId: 'c1',
  note: 'Cafecito',
  amountCents: 3_000_00,
  occurredOn,
  ...over,
})
const names = new Map([['c1', 'Comida']])
const flat = (tip: AntTip) => tip.parts.map((p) => (typeof p === 'string' ? p : `$${p.cents / 100}`)).join('')

describe('antOccurrences', () => {
  it('returns none when nothing matches', () => {
    expect(antOccurrences(group(), '2026-11-01', 5_000_00, [tx('a', '2026-11-03', { note: 'Otro' })], names)).toEqual([])
    expect(antOccurrences(group(), '2026-11-01', 5_000_00, [], names)).toEqual([])
  })

  it('returns one occurrence', () => {
    const result = antOccurrences(group(), '2026-11-01', 5_000_00, [tx('a', '2026-11-03')], names)
    expect(result).toEqual([{ id: 'a', date: '2026-11-03', amountCents: 3_000_00, note: 'Cafecito' }])
  })

  it('keeps only the group of the month, under the threshold and posted, newest first', () => {
    const result = antOccurrences(
      group(),
      '2026-11-01',
      5_000_00,
      [
        tx('a', '2026-11-03'),
        tx('b', '2026-11-20', { note: ' cafecito ' }),
        tx('c', '2026-10-30'),
        tx('d', '2026-11-10', { amountCents: 9_000_00 }),
        tx('e', '2026-11-11', { status: 'voided' }),
        tx('f', '2026-11-12', { kind: 'income' }),
      ],
      names,
    )
    expect(result.map((o) => o.id)).toEqual(['b', 'a'])
  })

  it('groups notes-less purchases under the category name', () => {
    const g = group({ label: 'Comida' })
    const result = antOccurrences(g, '2026-11-01', 5_000_00, [tx('a', '2026-11-03', { note: null })], names)
    expect(result).toHaveLength(1)
    expect(result[0]?.note).toBeNull()
  })
})

describe('antFrequency', () => {
  const days = (n: number) => Array.from({ length: n }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)

  it('says nothing without purchases', () => {
    expect(antFrequency([], 30)).toEqual({ perWeek: 0, label: '', busiestDay: null })
  })

  it('handles a single purchase', () => {
    expect(antFrequency(['2026-11-03'], 30)).toMatchObject({ label: 'una sola vez', busiestDay: null })
  })

  it('names the rhythm in plain language', () => {
    expect(antFrequency(days(28), 28).label).toBe('casi todos los días')
    expect(antFrequency(days(16), 28).label).toBe('unas 4 veces por semana')
    expect(antFrequency(days(4), 28).label).toBe('una vez por semana')
    expect(antFrequency(days(3), 30).label).toBe('unas 3 veces por mes')
  })

  it('finds a clear busiest weekday', () => {
    // 2026-11-02, 09 and 16 are Mondays; the other two fall on other days
    const f = antFrequency(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-04', '2026-11-13'], 28)
    expect(f.busiestDay).toBe(0)
    expect(busiestDayLabel(0)).toBe('Los lunes es cuando más se repite')
  })

  it('finds no clear day when purchases are spread out or tied', () => {
    expect(antFrequency(['2026-11-02', '2026-11-03', '2026-11-04'], 28).busiestDay).toBeNull()
    expect(antFrequency(['2026-11-02', '2026-11-09', '2026-11-03', '2026-11-10'], 28).busiestDay).toBeNull()
  })
})

describe('antCost', () => {
  it('projects the month and the year from the database projection', () => {
    expect(antCost(group())).toEqual({
      totalCents: 12_000_00,
      averageCents: 3_000_00,
      monthlyCents: 12_000_00,
      yearlyCents: 144_000_00,
    })
  })
})

describe('antTips', () => {
  it('suggests a weekly cap with the yearly saving when it is frequent', () => {
    const tips = antTips(group(), 5)
    expect(tips[0]?.id).toBe('cap')
    // cap = ceil(5 * 0.6) = 3 purchases of $3.000; saves 2/5 of $144.000
    expect(flat(tips[0] as AntTip)).toBe('Probá un tope semanal de $9000 (3 compras): ahorrarías $57600 al año.')
  })

  it('adds a bring-from-home idea for coffee and snacks', () => {
    expect(antTips(group({ label: 'Kiosco' }), 1).map((t) => t.id)).toContain('treat')
  })

  it('adds a cook-ahead idea for delivery', () => {
    expect(antTips(group({ label: 'Pedidos Ya', categoryName: 'Delivery' }), 1).map((t) => t.id)).toContain('delivery')
  })

  it('adds a ride idea for rides', () => {
    expect(antTips(group({ label: 'Uber', categoryName: 'Transporte' }), 1).map((t) => t.id)).toContain('ride')
  })

  it('falls back to a generic tip', () => {
    const tips = antTips(group({ label: 'Varios', categoryName: 'Otros' }), 1)
    expect(tips.map((t) => t.id)).toEqual(['skip-one'])
    expect(flat(tips[0] as AntTip)).toContain('$48000')
  })
})
