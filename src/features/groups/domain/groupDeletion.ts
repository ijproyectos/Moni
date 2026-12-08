import type { Person } from './ledger'
import { personName } from './ledger'
import { debtPhrase } from './phrases'
import type { Transfer } from './split'

/** "Juan te debe $5.000", "Le debés $3.000 a Ana", "Ana le debe $1.000 a Juan": what is still pending in a group, one line each. */
export function pendingDebtLines(
  people: readonly Person[],
  transfers: readonly Transfer[],
  meId: string,
  format: (cents: number) => string,
): string[] {
  return transfers
    .filter((t) => t.amountCents > 0)
    .map((t) =>
      debtPhrase(
        { id: t.fromUserId, name: personName(people, t.fromUserId) },
        { id: t.toUserId, name: personName(people, t.toUserId) },
        meId,
        format(t.amountCents),
      ),
    )
}

/** The server refused because there are debts the person did not confirm (e.g. they appeared after the screen loaded). */
export function isOpenBalancesError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { message } = error as { message?: unknown }
  return typeof message === 'string' && message.includes('group_has_open_balances')
}
