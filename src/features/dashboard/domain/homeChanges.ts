import type { Transaction } from '@/features/transactions/domain/transaction'

/** What the person has not seen yet on Inicio: only real movements, counted once. */
export type ChangeCandidate = Pick<
  Transaction,
  'id' | 'kind' | 'status' | 'voidedAt' | 'createdAt' | 'installmentPlanId'
>

/**
 * How many movements were created after `lastSeenIso`. Only posted expenses and incomes count (voided ones never do),
 * duplicates by id count once, and the installments of one purchase count as a single new movement. Without a previous
 * review (`null`) nothing is "new": the first visit just sets the starting point.
 */
export function countNewMovements(
  transactions: readonly ChangeCandidate[],
  lastSeenIso: string | null,
): number {
  if (!lastSeenIso) return 0
  const since = Date.parse(lastSeenIso)
  if (Number.isNaN(since)) return 0
  const seen = new Set<string>()
  for (const t of transactions) {
    if (t.status !== 'posted' || t.voidedAt !== null) continue
    if (t.kind !== 'expense' && t.kind !== 'income') continue
    const created = Date.parse(t.createdAt)
    if (Number.isNaN(created) || created <= since) continue
    seen.add(t.installmentPlanId ?? t.id)
  }
  return seen.size
}

/** "Se cargó 1 movimiento" / "Se cargaron 3 movimientos". */
export function changesLabel(count: number): string {
  return count === 1 ? 'Se cargó 1 movimiento' : `Se cargaron ${count} movimientos`
}

const KEY = (userId: string) => `moni.home.lastSeen.v1:${userId}`

/** The moment Inicio was last reviewed on this device, or null if never (or storage is not available). */
export function readLastSeen(userId: string, storage: Pick<Storage, 'getItem'> = window.localStorage): string | null {
  try {
    const raw = storage.getItem(KEY(userId))
    return raw && !Number.isNaN(Date.parse(raw)) ? raw : null
  } catch {
    return null
  }
}

export function writeLastSeen(
  userId: string,
  now: Date = new Date(),
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
  try {
    storage.setItem(KEY(userId), now.toISOString())
  } catch {
    // Private mode or full storage: it simply counts from the previous point next time.
  }
}
