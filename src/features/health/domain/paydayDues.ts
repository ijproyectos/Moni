import { dueFor } from '@/features/cards/domain/cardCalendar'
import type { CardOverview } from '@/features/cards/domain/overview'
import {
  pendingBills,
  splitPendingBills,
  upcomingDues,
  type FixedExpenseOverview,
} from '@/features/fixedExpenses/domain/fixedExpense'
import { upcomingChargeDates, type SubscriptionOverview } from '@/features/subscriptions/domain/subscription'
import { addDays } from '@/shared/lib/month'
import type { PaydayDue } from './paydayOutlook'

// The obligations the app already knows about, as a flat list for "¿Llegás al próximo cobro?". It adds nothing of its own:
// it only reads what the app's own domain helpers already expose, the same way the home "Hoy podés gastar" does
// (useDailyAllowance):
//  - fixed bills waiting for a decision (pendingBills + splitPendingBills: paused expenses left out) and the next due date of
//    each active fixed expense that has not become a bill yet (upcomingExpenses);
//  - the next charge of each active subscription (upcomingCharges);
//  - closed, unpaid card statements (CardOverview statements with status "billed": amount still owed and due date).
// Paid, skipped, paused, cancelled and removed items never show up here. Whether an item reaches the person's cash is
// decided by the account it is charged to: only the cash, bank and wallet accounts the balance is built from count.
// Installments are not listed on their own: they are charged to a card, so they weigh in the card statement. A statement
// still open has an amount that keeps growing, so it is listed but marked as not counted (never guessed).
// Installments whose statement closed but that the person has not confirmed yet are NOT part of any statement (they are
// scheduled, not posted): they get their own line, labelled and not counted, because their amount can still change when
// they are confirmed.

/** How far ahead the dates of a weekly item are listed (a payday is never further than a month away). */
const WEEKLY_HORIZON_DAYS = 62

export interface PaydayDuesSources {
  fixed: FixedExpenseOverview | null | undefined
  subscriptions: SubscriptionOverview | null | undefined
  cards: readonly (CardOverview | null | undefined)[]
  /** Ids of the accounts the balance is built from. */
  cashAccountIds: ReadonlySet<string>
}

export function buildPaydayDues(src: PaydayDuesSources): PaydayDue[] {
  const out: PaydayDue[] = []
  if (src.fixed) {
    for (const bill of splitPendingBills(pendingBills(src.fixed)).active) {
      out.push({
        name: bill.expense.name,
        dueOn: bill.date,
        amountCents: bill.occurrence.expectedCents,
        source: 'fijo',
        cashFunded: src.cashAccountIds.has(bill.expense.accountId),
      })
    }
    // A weekly expense can fall due several times before payday: its dates are listed up to the horizon (the ones after
    // payday are ignored by the outlook).
    for (const { expense, date } of upcomingDues(src.fixed.expenses, addDays(src.fixed.today, WEEKLY_HORIZON_DAYS))) {
      out.push({
        name: expense.name,
        dueOn: date,
        amountCents: expense.amountCents,
        source: 'fijo',
        cashFunded: src.cashAccountIds.has(expense.accountId),
      })
    }
  }
  if (src.subscriptions) {
    const horizon = addDays(src.subscriptions.today, WEEKLY_HORIZON_DAYS)
    for (const { subscription: sub, date } of upcomingChargeDates(src.subscriptions.subscriptions, horizon)) {
      out.push({
        name: sub.name,
        dueOn: date,
        amountCents: sub.amountCents,
        source: 'suscripcion',
        cashFunded: src.cashAccountIds.has(sub.accountId),
      })
    }
  }
  for (const card of src.cards) {
    for (const statement of card?.statements ?? []) {
      if (statement.remainingCents <= 0) continue
      if (statement.status === 'billed') {
        out.push({
          name: 'Resumen de tarjeta',
          dueOn: statement.dueOn,
          amountCents: statement.remainingCents,
          source: 'tarjeta',
          cashFunded: true,
        })
      } else if (statement.status === 'open') {
        out.push({
          name: 'Resumen de tarjeta (abierto)',
          dueOn: statement.dueOn,
          amountCents: statement.remainingCents,
          source: 'tarjeta',
          cashFunded: false,
        })
      }
    }
    const unconfirmed = card?.scheduledDueTotalCents ?? 0
    if (unconfirmed > 0) {
      const firstClosing = (card?.scheduledByStatement ?? []).filter((s) => s.due).map((s) => s.closingOn).sort()[0]
      out.push({
        name: 'Cuotas por confirmar (todavía no están en el resumen)',
        dueOn: firstClosing && card?.dueDay ? dueFor(firstClosing, card.dueDay) : null,
        amountCents: unconfirmed,
        source: 'tarjeta',
        cashFunded: false,
      })
    }
  }
  return out
}
