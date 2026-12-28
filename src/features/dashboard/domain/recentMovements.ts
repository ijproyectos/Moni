import type { Category } from '@/features/categories/domain/category'
import type { Transaction } from '@/features/transactions/domain/transaction'
import type { IsoDate } from '@/shared/lib/month'
import type { RecentMovement } from './monthSummary'

/**
 * The newest executed movements across the whole history (not one month), shaped like the month summary's `recent`
 * so Inicio renders both the same way. Scheduled installments (status 'scheduled') are never posted, so they stay out: they have not happened yet.
 */
export function buildRecentMovements(input: {
  transactions: readonly Transaction[]
  categoriesById: ReadonlyMap<string, Category>
  accountNamesById: ReadonlyMap<string, string>
  groupNamesById?: ReadonlyMap<string, string>
  limit: number
}): RecentMovement[] {
  const { transactions, categoriesById, accountNamesById, groupNamesById, limit } = input
  return transactions
    .filter((tx) => tx.status === 'posted')
    .sort(
      (a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAt.localeCompare(a.createdAt),
    )
    .slice(0, limit)
    .map((tx) => {
      const category = tx.categoryId ? categoriesById.get(tx.categoryId) : undefined
      return {
        id: tx.id,
        kind: tx.kind,
        amountCents: tx.amountCents,
        occurredOn: tx.occurredOn,
        note: tx.note,
        accountId: tx.accountId,
        accountName: tx.accountId ? (accountNamesById.get(tx.accountId) ?? 'Cuenta') : 'Ahorros',
        categoryName: category?.name ?? null,
        categoryColor: category?.color ?? null,
        categoryIcon: category?.icon ?? null,
        groupName: tx.groupId ? (groupNamesById?.get(tx.groupId) ?? 'Grupo') : null,
      }
    })
}

export interface MovementDayGroup {
  date: IsoDate
  movements: RecentMovement[]
}

/** Splits movements (already newest first) into one group per day, keeping their order. */
export function groupMovementsByDay(movements: readonly RecentMovement[]): MovementDayGroup[] {
  const groups: MovementDayGroup[] = []
  for (const movement of movements) {
    const last = groups[groups.length - 1]
    if (last && last.date === movement.occurredOn) last.movements.push(movement)
    else groups.push({ date: movement.occurredOn, movements: [movement] })
  }
  return groups
}

/**
 * What was spent on a day, for the day header: plain expenses PLUS the group expenses the person paid (`shared_payment`,
 * "Gasto grupal"). Income, savings moves, debt settlements, opening balances and adjustments are not spending, and
 * scheduled rows never reach the list (they are not posted).
 */
export function daySpentCents(
  movements: readonly Pick<RecentMovement, 'kind' | 'amountCents'>[],
): number {
  return movements
    .filter((m) => m.kind === 'expense' || m.kind === 'shared_payment')
    .reduce((sum, m) => sum + m.amountCents, 0)
}
