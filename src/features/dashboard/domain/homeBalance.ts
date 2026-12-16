import { availableBalance, cardDebt, cardDebtOf, isCreditCard, type Account } from '@/features/accounts/domain/account'
import type { Cents } from '@/shared/lib/money'

export interface HomeBalance {
  /** The real sum of the payment methods (same calculation as always). */
  totalCents: Cents
  methodCount: number
  /** Money in the non-card payment methods (same sum as `totalCents`). Optional: only with the card breakdown. */
  availableCents?: Cents
  /** What is owed on the active credit cards, as a positive magnitude. */
  cardDebtCents?: Cents
  /** Where most of the money is: the payment method and its share (0-100) of the money you have. Null without money. */
  top?: { name: string; percent: number } | null
  /** Every active non-card account that makes up the available figure, so the person can see why the number is what it is. */
  accountLines?: readonly BalanceLine[]
  /** Active credit cards that carry debt. */
  cardLines?: readonly BalanceLine[]
  /**
   * What the person owes in groups ("te debo", from the pending debts). Null when that source could not be loaded; absent
   * when the caller does not provide it. Never mixed with what others owe the person.
   */
  groupDebtCents?: Cents | null
}

export interface BalanceLine {
  id: string
  name: string
  /** Account balance for `accountLines` (can be negative); the owed magnitude for `cardLines`. */
  cents: Cents
}

/** The accounts behind the figure: the same filter as `availableBalance` and `cardDebt`, so the lines always add up. */
export function balanceLines(accounts: readonly Account[]): { accountLines: BalanceLine[]; cardLines: BalanceLine[] } {
  const active = accounts.filter((a) => a.archivedAt === null)
  return {
    accountLines: active.filter((a) => !isCreditCard(a)).map((a) => ({ id: a.id, name: a.name, cents: a.balanceCents })),
    cardLines: active
      .filter((a) => isCreditCard(a) && cardDebtOf(a) > 0)
      .map((a) => ({ id: a.id, name: a.name, cents: cardDebtOf(a) })),
  }
}

/** "Deudas pendientes": card debt plus what the person owes in groups (when that source is available). */
export function pendingDebtsCents(balance: Pick<HomeBalance, 'cardDebtCents' | 'groupDebtCents'>): Cents {
  return (balance.cardDebtCents ?? 0) + (balance.groupDebtCents ?? 0)
}

/** "2 medios · el 97% está en Galicia": the real distribution of the money. */
export function distributionLabel({ methodCount, top }: HomeBalance): string {
  const medios = `${methodCount} ${methodCount === 1 ? 'medio' : 'medios'}`
  return top ? `${medios} · el ${top.percent}% está en ${top.name}` : medios
}

/**
 * Splits the balance into what you have in non-card methods and what you owe on credit cards. Balances are summed as stored
 * (no currency conversion), exactly like `totalCents`.
 */
export function balanceBreakdown(accounts: readonly Account[]): { availableCents: Cents; cardDebtCents: Cents } {
  return { availableCents: availableBalance(accounts), cardDebtCents: cardDebt(accounts) }
}

/** The two-segment split, only when there is card debt and a non-negative available amount to compare it with. */
export function breakdownShares(
  balance: Pick<HomeBalance, 'availableCents' | 'cardDebtCents'>,
): { availableCents: Cents; cardDebtCents: Cents; availablePercent: number } | null {
  const { availableCents, cardDebtCents } = balance
  if (availableCents === undefined || cardDebtCents === undefined) return null
  if (cardDebtCents <= 0 || availableCents < 0) return null
  const percent = Math.round((availableCents / (availableCents + cardDebtCents)) * 100)
  return { availableCents, cardDebtCents, availablePercent: percent }
}
