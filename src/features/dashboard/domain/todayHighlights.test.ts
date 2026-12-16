import type { CenterItem } from '@/features/notifications/domain/centerItems'
import type { Insight } from '@/features/insights/domain/insights'
import type { DailyAllowance } from './dailyAllowance'
import type { PendingDebt } from '@/features/debts/domain/debts'
import { buildTodayHighlights, hasUrgentHighlight } from './todayHighlights'

const item = (kind: CenterItem['kind'], key: string, text = key): CenterItem => ({
  key,
  kind,
  text,
  to: `/to/${key}`,
  at: '2026-12-16T00:00:00Z',
  source: 'derived',
  hasTime: false,
})
const unusual: Insight = {
  kind: 'unusual',
  key: 'unusual:2026-12:c',
  categoryName: 'Ropa',
  color: '#000',
  currentCents: 5_000_000,
  averageCents: 2_000_000,
  percent: 150,
}
const ant: Insight = {
  kind: 'ant',
  key: 'ant:2026-12',
  labels: ['Café'],
  yearlyCents: 1_200_000,
  weeklyCents: 20_000,
  count: 3,
}
const sub: Insight = {
  kind: 'subscription',
  key: 'sub:1:x',
  name: 'Netflix',
  percent: 10,
  fromCents: 100_000,
  toCents: 110_000,
  period: 'monthly',
}
const none: DailyAllowance = { kind: 'sin-datos' }
const over: DailyAllowance = {
  kind: 'ok',
  today: '2026-12-16',
  dayOfMonth: 16,
  daysInMonth: 31,
  daysLeft: 16,
  expectedIncomeCents: 1,
  committedCents: 0,
  spendBudgetCents: 1,
  spentCents: 2,
  remainingCents: -1,
  dailyCents: 0,
  overCents: 1,
}
const base = {
  today: '2026-12-16',
  centerItems: [],
  insights: [],
  dismissed: new Set<string>(),
  allowance: none,
  status: null,
}

describe('buildTodayHighlights', () => {
  it('is empty without data', () => {
    expect(buildTodayHighlights(base)).toEqual([])
  })

  it('ranks by urgency across sources', () => {
    const out = buildTodayHighlights({
      ...base,
      centerItems: [
        item('group', 'g'),
        item('budget', 'b'),
        item('price_increase', 'p'),
        item('payment_due', 'd'),
      ],
      insights: [ant, unusual],
      allowance: over,
      status: 'te-pasaste',
    })
    expect(out.map((h) => h.kind)).toEqual(
      ['payment_due', 'price_increase', 'budget', 'allowance', 'unusual', 'ant', 'group'].slice(
        0,
        5,
      ),
    )
  })

  it('skips already charged payments and respects dismissed insights', () => {
    const out = buildTodayHighlights({
      ...base,
      centerItems: [item('payment_charged', 'c')],
      insights: [ant, unusual],
      dismissed: new Set([ant.key]),
    })
    expect(out.map((h) => h.key)).toEqual([unusual.key])
    expect(out[0]).toMatchObject({ to: '/este-mes', title: 'Ropa: $50.000 este mes' })
  })

  it('does not repeat a price rise the notice center already reports', () => {
    const out = buildTodayHighlights({
      ...base,
      centerItems: [item('price_increase', 'p')],
      insights: [sub],
    })
    expect(out.map((h) => h.key)).toEqual(['p'])
    expect(buildTodayHighlights({ ...base, insights: [sub] })[0]).toMatchObject({
      kind: 'subscription',
      title: 'Netflix subió 10%',
    })
  })

  it('adds the allowance alert only when tight or over', () => {
    expect(buildTodayHighlights({ ...base, allowance: over, status: 'vas-bien' })).toEqual([])
    expect(buildTodayHighlights({ ...base, allowance: over, status: 'ajustado' })[0]?.kind).toBe(
      'allowance',
    )
  })

  it('caps the list', () => {
    const many = Array.from({ length: 8 }, (_, i) => item('group', `g${i}`))
    expect(buildTodayHighlights({ ...base, centerItems: many })).toHaveLength(5)
    expect(buildTodayHighlights({ ...base, centerItems: many, limit: 2 })).toHaveLength(2)
  })
})

const debt = (over: Partial<PendingDebt>): PendingDebt => ({
  key: 'k',
  groupId: 'g1',
  groupName: 'Depto',
  direction: 'owed',
  otherUserId: 'u2',
  otherName: 'Ana',
  otherIsGuest: false,
  amountCents: 10_000,
  report: null,
  ...over,
})

describe('buildTodayHighlights: cards and group debts', () => {
  it('a card due today or overdue is urgent and ranks first', () => {
    const out = buildTodayHighlights({
      ...base,
      centerItems: [item('payment_due', 'd')],
      cardDues: [
        { accountId: 'c2', name: 'Master', dueOn: '2026-12-16' },
        { accountId: 'c1', name: 'Visa', dueOn: '2026-12-14' },
      ],
    })
    expect(out.map((h) => h.title)).toEqual([
      'Tu tarjeta Visa venció el 14/12',
      'Tu tarjeta Master vence hoy',
      'd',
    ])
    expect(out[0]).toMatchObject({ to: '/cuentas?tab=tarjetas', action: 'Ver vencimiento', urgent: true })
    expect(hasUrgentHighlight(out)).toBe(true)
  })

  it('a card due tomorrow is not urgent; one far away is not listed', () => {
    const out = buildTodayHighlights({
      ...base,
      cardDues: [
        { accountId: 'c1', name: 'Visa', dueOn: '2026-12-17' },
        { accountId: 'c2', name: 'Master', dueOn: '2026-12-25' },
      ],
    })
    expect(out.map((h) => h.title)).toEqual(['Tu tarjeta Visa vence mañana'])
    expect(hasUrgentHighlight(out)).toBe(false)
  })

  it('a subscription charge due today is urgent, one due later is not', () => {
    const today = { ...item('payment_due', 'a'), at: '2026-12-16T00:00:00Z' }
    const later = { ...item('payment_due', 'b'), at: '2026-12-18T00:00:00Z' }
    expect(hasUrgentHighlight(buildTodayHighlights({ ...base, centerItems: [today] }))).toBe(true)
    expect(hasUrgentHighlight(buildTodayHighlights({ ...base, centerItems: [later] }))).toBe(false)
  })

  it('keeps what they owe you apart from what you owe, each linking to its group', () => {
    const out = buildTodayHighlights({
      ...base,
      debts: [
        debt({ key: '1', direction: 'owed', groupId: 'g1', groupName: 'Depto' }),
        debt({ key: '2', direction: 'owed', groupId: 'g1', groupName: 'Depto', otherUserId: 'u3' }),
        debt({ key: '3', direction: 'owe', groupId: 'g2', groupName: 'Viaje' }),
      ],
    })
    // The amount is in the title (summed per group and direction), the group is the subtitle.
    expect(out.map((h) => [h.kind, h.title, h.subtitle, h.to, h.action])).toEqual([
      ['debt_owe', 'Tenés que pagar $100', 'Viaje', '/grupos/g2', 'Ver reparto'],
      ['debt_owed', 'Te deben $200', 'Depto', '/grupos/g1', 'Ver reparto'],
    ])
    expect(hasUrgentHighlight(out)).toBe(false)
  })

  it('does not ask you to pay what you already reported as paid', () => {
    const report = { id: 'r' } as PendingDebt['report']
    expect(buildTodayHighlights({ ...base, debts: [debt({ direction: 'owe', report })] })).toEqual([])
    expect(buildTodayHighlights({ ...base, debts: [debt({ direction: 'owed', report })] })).toHaveLength(1)
  })

  it('with no data from those sources it adds nothing (neither "all clear" nor invented items)', () => {
    expect(buildTodayHighlights({ ...base, debts: undefined, cardDues: undefined })).toEqual([])
    expect(hasUrgentHighlight([])).toBe(false)
  })

  it('an urgent item survives the cap', () => {
    const many = Array.from({ length: 8 }, (_, i) => item('group', `g${i}`))
    const out = buildTodayHighlights({
      ...base,
      centerItems: many,
      cardDues: [{ accountId: 'c1', name: 'Visa', dueOn: '2026-12-16' }],
      limit: 2,
    })
    expect(out[0]?.kind).toBe('card_due')
  })
})
