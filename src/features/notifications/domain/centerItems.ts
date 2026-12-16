import { noticeText, type Notice } from '@/features/debts/domain/debts'
import type { BudgetStatus } from '@/features/budgets/domain/budget'
import {
  detectConfirmedIncreases,
  formatIncreasePrice,
  type IncreaseNoticeRow,
} from '@/features/subscriptions/domain/priceIncreaseNotice'
import {
  chargesOf,
  isEffectiveCharge,
  type Subscription,
  type SubscriptionCharge,
} from '@/features/subscriptions/domain/subscription'
import { formatArs, type Cents } from '@/shared/lib/money'
import { addDays, type IsoDate } from '@/shared/lib/month'

export type CenterKind =
  | 'group'
  | 'payment_due'
  | 'payment_charged'
  | 'price_increase'
  | 'budget'
  | 'installments_due'

export interface CenterItem {
  /** Stable key: the same event never shows twice, and it is what "read" is remembered by. */
  key: string
  kind: CenterKind
  text: string
  /** Where tapping it goes. */
  to: string
  /** Sort key (ISO date or timestamp), newest first. */
  at: string
  /** Group notices keep their read state in the database; the rest are remembered on this device. */
  source: 'notice' | 'derived'
  /** Only for notices: already read in the database. */
  readInDb?: boolean
  /** Only for notices: what kind of group notice it is. */
  noticeKind?: string
  /** False when only the day is known (events calculated from live data): no hour is shown. */
  hasTime: boolean
}

const DUE_WINDOW_DAYS = 3
/** Notices are kept for a week: an older price change is not shown. */
const PRICE_WINDOW_DAYS = 7

/**
 * The general notices of Moni Plus, built ONLY from real data: the notices of groups, the subscription charges that are about to
 * happen, a subscription whose charge went up (its last two registered charges), and categories that are close to or over their
 * monthly limit, and card installments whose statement closed and wait for the person's confirmation. Nothing is invented:
 * without data the list is empty.
 */
export function buildCenterItems(input: {
  today: IsoDate
  notices: readonly Notice[]
  subscriptions: readonly Subscription[]
  charges: readonly SubscriptionCharge[]
  budgets: readonly BudgetStatus[]
  /** What the person decided about each price increase. A kept or reminded increase is not announced again; a reminder whose day
   *  arrived shows as its own item. Absent (table not deployed) keeps the plain behavior. */
  increaseNotices?: readonly IncreaseNoticeRow[]
  /** Installments (all cards) whose statement closed and are not confirmed yet; absent or 0 means none. */
  installmentsToConfirm?: { count: number; totalCents: Cents }
  /** What the person chose to see; everything shows until they turn it off. `installmentsDue` shows unless set to false. */
  show?: { paymentsDue: boolean; priceChanges: boolean; budgets: boolean; installmentsDue?: boolean }
}): CenterItem[] {
  const { today, notices, subscriptions, charges, budgets } = input
  const show = input.show ?? { paymentsDue: true, priceChanges: true, budgets: true }
  const items: CenterItem[] = []

  for (const n of notices) {
    items.push({
      key: `notice:${n.id}`,
      kind: 'group',
      text: noticeText(n),
      to: `/grupos/avisos?aviso=${n.id}`,
      at: n.createdAt,
      source: 'notice',
      readInDb: n.readAt !== null,
      noticeKind: n.kind,
      hasTime: true,
    })
  }

  const limit = addDays(today, DUE_WINDOW_DAYS)
  for (const s of subscriptions) {
    if (s.status !== 'active') continue
    if (show.paymentsDue && s.nextChargeOn >= today && s.nextChargeOn <= limit) {
      items.push({
        key: `due:${s.id}:${s.nextChargeOn}`,
        kind: 'payment_due',
        text: `${s.name}: se cobra ${formatArs(s.amountCents)} el ${s.nextChargeOn.slice(8, 10)}/${s.nextChargeOn.slice(5, 7)}.`,
        to: `/recurrentes?suscripcion=${s.id}`,
        at: `${s.nextChargeOn}T00:00:00Z`,
        source: 'derived',
        hasTime: false,
      })
    }
    // Moni registered the expense on its date (it only records it: the service charges on its own side).
    for (const c of chargesOf(charges, s.id)) {
      if (!show.paymentsDue || !isEffectiveCharge(c) || c.dueOn > today || c.dueOn < addDays(today, -3)) continue
      items.push({
        key: `charged:${c.id}`,
        kind: 'payment_charged',
        text: `${s.name} registrado: ${formatArs(c.amountCents)} el ${c.dueOn.slice(8, 10)}/${c.dueOn.slice(5, 7)}.`,
        to: `/recurrentes?suscripcion=${s.id}`,
        at: `${c.dueOn}T12:00:00Z`,
        source: 'derived',
        hasTime: false,
      })
    }
  }

  // Price increases: the last two effective charges, compared in the SAME currency (dollars with dollars, pesos with pesos).
  const decided = new Map((input.increaseNotices ?? []).map((n) => [n.eventKey, n]))
  for (const inc of detectConfirmedIncreases(subscriptions, charges, today)) {
    const row = decided.get(inc.eventKey)
    const name = inc.subscription.name
    const price = `${formatIncreasePrice(inc.fromCents, inc.usd)} a ${formatIncreasePrice(inc.toCents, inc.usd)}`
    const to = `/recurrentes?suscripcion=${inc.subscription.id}`
    if (row?.status === 'reminder_set') {
      if (show.priceChanges && row.remindOn !== null && row.remindOn <= today) {
        const renewal = inc.nextRenewalOn
        items.push({
          key: `price-reminder:${inc.eventKey}`,
          kind: 'price_increase',
          text: `Recordatorio: ${name} subió de ${price}${renewal ? ` y se renueva el ${renewal.slice(8, 10)}/${renewal.slice(5, 7)}` : ''}.`,
          to,
          at: `${row.remindOn}T00:00:00Z`,
          source: 'derived',
          hasTime: false,
        })
      }
      continue
    }
    if (row?.status === 'kept') continue
    if (show.priceChanges && inc.last.dueOn >= addDays(today, -PRICE_WINDOW_DAYS)) {
      items.push({
        key: `price:${inc.subscription.id}:${inc.last.dueOn}`,
        kind: 'price_increase',
        text: `${name} subió de ${price}.`,
        to,
        at: `${inc.last.dueOn}T00:00:00Z`,
        source: 'derived',
        hasTime: false,
      })
    }
  }

  const month = today.slice(0, 7)
  for (const b of budgets) {
    if (!show.budgets || b.state === 'ok') continue
    items.push({
      key: `budget:${b.categoryId}:${month}:${b.state}`,
      kind: 'budget',
      text:
        b.state === 'over'
          ? `Superaste el límite de ${b.name} de este mes.`
          : `Estás cerca del límite de ${b.name} de este mes (${Math.round(b.percent)} %).`,
      to: '/categorias',
      at: `${today}T00:00:00Z`,
      source: 'derived',
      hasTime: false,
    })
  }

  const toConfirm = input.installmentsToConfirm
  if ((show.installmentsDue ?? true) && toConfirm && toConfirm.count > 0) {
    items.push({
      // The key identifies the STATE (how many and how much). Confirming one of two, or another one becoming due, gives a new
      // key, so a previously read notice of the same count never hides a different situation.
      key: `installments_due:${toConfirm.count}:${toConfirm.totalCents}`,
      kind: 'installments_due',
      text:
        toConfirm.count === 1
          ? 'Tenés 1 cuota para confirmar.'
          : `Tenés ${toConfirm.count} cuotas para confirmar.`,
      to: '/cuentas?tab=cuotas',
      at: `${today}T00:00:00Z`,
      source: 'derived',
      hasTime: false,
    })
  }

  return items.sort((a, b) => b.at.localeCompare(a.at))
}

/** Unread = notices not read in the database + derived events not marked as read on this device. */
export function unreadCount(items: readonly CenterItem[], readKeys: ReadonlySet<string>): number {
  return items.filter((i) => (i.source === 'notice' ? !i.readInDb : !readKeys.has(i.key))).length
}
