import { formatArs, type Cents } from '@/shared/lib/money'
import { addDays, type IsoDate } from '@/shared/lib/month'
import {
  chargeIncrease,
  chargesOf,
  formatUsdCents,
  isEffectiveCharge,
  type Subscription,
  type SubscriptionCharge,
} from './subscription'

/** What the person decided about one increase (no row means still open). Mirrors public.subscription_increase_notices. */
export type IncreaseNoticeStatus = 'open' | 'kept' | 'reminder_set'

export interface IncreaseNoticeRow {
  eventKey: string
  subscriptionId: string
  status: IncreaseNoticeStatus
  /** Only with `reminder_set`. */
  remindOn: IsoDate | null
}

/** A price increase backed by two real, effective charges of the SAME currency. */
export interface ConfirmedIncrease {
  /** Stable per subscription + the two charges: the same increase never re-opens, a new pair of charges is a new event. */
  eventKey: string
  subscription: Subscription
  before: SubscriptionCharge
  last: SubscriptionCharge
  /** Measured in dollars (the service raised its US$ price); otherwise in pesos. */
  usd: boolean
  fromCents: Cents
  toCents: Cents
  percent: number
  /** The subscription's real next charge date, ONLY when verified (active and still to come); otherwise null. */
  nextRenewalOn: IsoDate | null
}

/** Same format the server builds in private.subscription_increase_key. */
export function increaseEventKey(subscriptionId: string, beforeChargeId: string, lastChargeId: string): string {
  return `subinc:${subscriptionId}:${beforeChargeId}:${lastChargeId}`
}

/** An open suggestion is only worth showing while it is recent: a yearly charge that rose long ago is not news. */
export const INCREASE_NOTICE_WINDOW_DAYS = 60

/**
 * The real renewal date, or null. Verified means: the subscription is active, its next_charge_on comes from the server and it is
 * today or later (and after the last charge). A paused/cancelled subscription, or a date already gone, is not shown as a renewal.
 */
export function verifiedRenewal(
  subscription: Pick<Subscription, 'status' | 'nextChargeOn'>,
  lastChargeOn: IsoDate,
  today: IsoDate,
): IsoDate | null {
  if (subscription.status !== 'active') return null
  const next = subscription.nextChargeOn
  if (!next || next < today || next <= lastChargeOn) return null
  return next
}

/**
 * Confirmed increases: for each active subscription, the last two EFFECTIVE (posted, not voided) charges, compared in the currency
 * the service bills in (`chargeIncrease`: dollars with dollars, pesos with pesos; mixed currencies are never compared).
 */
export function detectConfirmedIncreases(
  subscriptions: readonly Subscription[],
  charges: readonly SubscriptionCharge[],
  today: IsoDate,
): ConfirmedIncrease[] {
  const out: ConfirmedIncrease[] = []
  for (const subscription of subscriptions) {
    if (subscription.status !== 'active') continue
    const history = chargesOf(charges, subscription.id)
      .filter(isEffectiveCharge)
      .sort((a, b) => b.dueOn.localeCompare(a.dueOn))
    const [last, before] = history
    if (!last || !before) continue
    const inc = chargeIncrease(before, last)
    if (!inc) continue
    out.push({
      eventKey: increaseEventKey(subscription.id, before.id, last.id),
      subscription,
      before,
      last,
      usd: inc.usd,
      fromCents: inc.fromCents,
      toCents: inc.toCents,
      percent: inc.percent,
      nextRenewalOn: verifiedRenewal(subscription, last.dueOn, today),
    })
  }
  return out.sort((a, b) => b.percent - a.percent)
}

const stateOf = (rows: readonly IncreaseNoticeRow[], eventKey: string): IncreaseNoticeRow | undefined =>
  rows.find((r) => r.eventKey === eventKey)

/** Increases nobody decided on yet (no row, or still 'open') and recent enough to show. 'kept' and 'reminder_set' never come back. */
export function openIncreases(
  increases: readonly ConfirmedIncrease[],
  rows: readonly IncreaseNoticeRow[],
  today: IsoDate,
): ConfirmedIncrease[] {
  const since = addDays(today, -INCREASE_NOTICE_WINDOW_DAYS)
  return increases.filter((i) => {
    const status = stateOf(rows, i.eventKey)?.status ?? 'open'
    return status === 'open' && i.last.dueOn >= since
  })
}

/** Reminders the person asked for whose day has arrived (today or earlier), while the notice is still a reminder. */
export function dueIncreaseReminders(
  increases: readonly ConfirmedIncrease[],
  rows: readonly IncreaseNoticeRow[],
  today: IsoDate,
): ConfirmedIncrease[] {
  return increases.filter((i) => {
    const row = stateOf(rows, i.eventKey)
    return row?.status === 'reminder_set' && row.remindOn !== null && row.remindOn <= today
  })
}

/** The day to ask the server to remind: the day before the renewal (or today when it renews today/tomorrow); null without a verified date. */
export function reminderDayFor(increase: Pick<ConfirmedIncrease, 'nextRenewalOn'>, today: IsoDate): IsoDate | null {
  const renewal = increase.nextRenewalOn
  if (!renewal) return null
  const day = addDays(renewal, -1)
  return day < today ? today : day
}

/** "$9.900" or "US$ 20", always in the currency the comparison was made in. */
export function formatIncreasePrice(cents: Cents, usd: boolean): string {
  return usd ? formatUsdCents(cents) : formatArs(cents)
}

/** The amount of one charge as the service billed it: dollars for a dollar charge, pesos otherwise. */
export function formatChargeAmount(charge: Pick<SubscriptionCharge, 'amountCents' | 'originalUsdCents'>): string {
  return charge.originalUsdCents !== null ? formatUsdCents(charge.originalUsdCents) : formatArs(charge.amountCents)
}

/** "Pasó de $9.900 a $12.500". */
export function increaseLine(increase: Pick<ConfirmedIncrease, 'fromCents' | 'toCents' | 'usd'>): string {
  return `Pasó de ${formatIncreasePrice(increase.fromCents, increase.usd)} a ${formatIncreasePrice(increase.toCents, increase.usd)}`
}
