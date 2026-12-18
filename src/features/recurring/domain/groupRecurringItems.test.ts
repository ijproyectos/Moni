import type { GroupRecurring, RecurringOccurrence } from '@/features/groups/domain/group'
import { buildGroupRecurringItems } from './groupRecurringItems'

const rec = (over: Partial<GroupRecurring> = {}): GroupRecurring => ({
  id: 'r1',
  name: 'Edesur',
  templateSlug: 'hogar',
  amountCents: 90_000_00,
  period: 'monthly',
  anchorOn: '2026-12-10',
  nextDueOn: '2026-12-10',
  paidBy: 'me',
  paidByName: 'Iara',
  splitMethod: 'equal',
  status: 'active',
  participants: [
    { userId: 'me', name: 'Iara', percent: null },
    { userId: 'b', name: 'Jonatan', percent: null },
    { userId: 'c', name: 'Cami', percent: null },
  ],
  ...over,
})
const occ = (over: Partial<RecurringOccurrence> = {}): RecurringOccurrence => ({
  id: 'o1',
  recurringId: 'r1',
  periodKey: '2026-12-01',
  dueOn: '2026-12-08',
  amountCents: 96_000_00,
  status: 'pending',
  expenseId: null,
  resolvedAt: null,
  ...over,
})
const src = (recurring: GroupRecurring[], occurrences: RecurringOccurrence[] = [], groupId = 'g1') => ({
  groupId,
  groupName: 'Depto',
  recurring,
  occurrences,
})

describe('buildGroupRecurringItems', () => {
  it('payer: sees the total, their equal share and the next due date', () => {
    const [item] = buildGroupRecurringItems('me', [src([rec()])])
    expect(item).toMatchObject({ iPay: true, totalCents: 90_000_00, shareCents: 30_000_00, dueOn: '2026-12-10', pendingOccurrenceId: null })
  })

  it('a pending period wins over the next due date, with its own amount', () => {
    const [item] = buildGroupRecurringItems('me', [src([rec()], [occ()])])
    expect(item).toMatchObject({ pendingOccurrenceId: 'o1', dueOn: '2026-12-08', totalCents: 96_000_00, shareCents: 32_000_00 })
  })

  it('participant who does not pay: their percent share and who pays', () => {
    const r = rec({
      paidBy: 'b',
      paidByName: 'Jonatan',
      splitMethod: 'percent',
      participants: [
        { userId: 'me', name: 'Iara', percent: 25 },
        { userId: 'b', name: 'Jonatan', percent: 75 },
      ],
    })
    const [item] = buildGroupRecurringItems('me', [src([r])])
    expect(item).toMatchObject({ iPay: false, paidByName: 'Jonatan', shareCents: 22_500_00 })
  })

  it('a payer who is not in the split has no share', () => {
    const r = rec({ participants: [{ userId: 'b', name: 'Jonatan', percent: null }] })
    const [item] = buildGroupRecurringItems('me', [src([r])])
    expect(item).toMatchObject({ iPay: true, shareCents: 0 })
  })

  it('leaves out paused items and items where I neither pay nor take part', () => {
    const paused = rec({ id: 'r2', status: 'paused' })
    const stranger = rec({ id: 'r3', paidBy: 'b', participants: [{ userId: 'b', name: 'J', percent: null }] })
    expect(buildGroupRecurringItems('me', [src([paused, stranger])])).toEqual([])
  })

  it('orders by due date and keeps items of different groups apart', () => {
    const items = buildGroupRecurringItems('me', [
      src([rec({ id: 'a', name: 'Alquiler', nextDueOn: '2026-12-20' })], [], 'g1'),
      src([rec({ id: 'a', name: 'Luz', nextDueOn: '2026-12-11' })], [], 'g2'),
    ])
    expect(items.map((i) => i.key)).toEqual(['g2:a', 'g1:a'])
  })
})
