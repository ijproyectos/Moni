import { computeSplit } from '@/features/groups/domain/split'
import type { GroupRecurring, RecurringOccurrence } from '@/features/groups/domain/group'
import type { Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'

/** What the hub needs of one group: its name and what the server returned for its recurring expenses. */
export interface GroupRecurringSource {
  groupId: string
  groupName: string
  recurring: readonly GroupRecurring[]
  occurrences: readonly RecurringOccurrence[]
}

/** A recurring expense of one of my groups, seen from my side. The group item stays the single source of truth. */
export interface GroupRecurringItem {
  key: string
  groupId: string
  groupName: string
  recurringId: string
  name: string
  period: GroupRecurring['period']
  /** The pending period's due date when one waits to be registered, else the next one. */
  dueOn: IsoDate
  /** Total of the item (this period's amount when pending). */
  totalCents: Cents
  /** My part of the total; 0 when I pay but am not one of the people it is split between. */
  shareCents: Cents
  iPay: boolean
  paidByName: string
  /** The period waiting for confirmation, if any. */
  pendingOccurrenceId: string | null
}

function myShare(r: GroupRecurring, totalCents: Cents, meId: string): Cents {
  if (!r.participants.some((p) => p.userId === meId)) return 0
  try {
    const shares = computeSplit({
      method: r.splitMethod,
      totalCents,
      payerId: r.paidBy,
      participantIds: r.participants.map((p) => p.userId),
      percents: r.splitMethod === 'percent' ? r.participants.map((p) => p.percent ?? 0) : undefined,
    })
    return shares.find((s) => s.userId === meId)?.shareCents ?? 0
  } catch {
    // An odd definition must not break the list: fall back to an even cut.
    return Math.floor(totalCents / Math.max(1, r.participants.length))
  }
}

/**
 * The active recurring expenses of my groups where I pay or take part, soonest first. Groups I do not belong to never
 * reach this function (they come from my own group list), and paused ones are left out.
 */
export function buildGroupRecurringItems(meId: string, sources: readonly GroupRecurringSource[]): GroupRecurringItem[] {
  const items: GroupRecurringItem[] = []
  for (const source of sources) {
    for (const r of source.recurring) {
      if (r.status !== 'active') continue
      const iPay = r.paidBy === meId
      const takesPart = r.participants.some((p) => p.userId === meId)
      if (!iPay && !takesPart) continue
      const pending = source.occurrences
        .filter((o) => o.recurringId === r.id && o.status === 'pending')
        .sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0]
      const totalCents = pending ? pending.amountCents : r.amountCents
      items.push({
        key: `${source.groupId}:${r.id}`,
        groupId: source.groupId,
        groupName: source.groupName,
        recurringId: r.id,
        name: r.name,
        period: r.period,
        dueOn: pending ? pending.dueOn : r.nextDueOn,
        totalCents,
        shareCents: myShare(r, totalCents, meId),
        iPay,
        paidByName: r.paidByName,
        pendingOccurrenceId: pending?.id ?? null,
      })
    }
  }
  return items.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name))
}
