import { z } from 'zod'
import { formatArs, toCents, type Cents } from '@/shared/lib/money'
import { addDays, type IsoDate } from '@/shared/lib/month'
import {
  monthlyEquivalentCents,
  monthlyEquivalentExact,
  stepDatesBetween,
  yearlyEquivalentCents,
} from '@/shared/lib/recurrence'
import type { AccountKind } from '@/shared/lib/database.types'

export type SubscriptionStatus = 'active' | 'paused' | 'cancelled'
export type SubscriptionPeriod = 'weekly' | 'monthly' | 'yearly'
/** Currency the service bills in. `amountCents` is always the ARS equivalent (the latest known one). */
export type SubscriptionCurrency = 'ARS' | 'USD'
/**
 * posted: the expense exists | not_charged: the person said it was not charged | linked: replaced by an
 * expense the person had typed | failed: could not be registered (account or category unavailable).
 */
export type ChargeStatus = 'posted' | 'not_charged' | 'linked' | 'failed'

export interface Subscription {
  id: string
  serviceId: string
  name: string
  plan: string | null
  /** Always ARS: for a dollar subscription, the equivalent at the latest rate it was charged or saved with. */
  amountCents: Cents
  currency: SubscriptionCurrency
  /** The real price in US$ (cents of a dollar); null for a peso subscription. */
  usdAmountCents: Cents | null
  period: SubscriptionPeriod
  nextChargeOn: IsoDate
  accountId: string
  accountName: string
  accountKind: AccountKind
  categoryId: string
  remind: boolean
  status: SubscriptionStatus
}

export interface PossibleDuplicate {
  id: string
  occurredOn: IsoDate
  note: string | null
  amountCents: Cents
}

export interface SubscriptionCharge {
  id: string
  subscriptionId: string
  dueOn: IsoDate
  /** Pesos actually registered. */
  amountCents: Cents
  /** US$ cents of a charge billed in dollars (null for a peso one) and the ARS-per-USD rate it was converted at. */
  originalUsdCents: Cents | null
  fxRate: number | null
  /** The rate of the charge day was not available: the latest earlier one was used (shown with "≈"). */
  fxEstimated: boolean
  status: ChargeStatus
  /** Voided from Actividad: shown as not charged. */
  voidedElsewhere: boolean
  failureReason: string | null
  /** The account went below zero because of this charge. */
  negativeBalance: boolean
  /** A card charge that took the debt above the card's credit limit. */
  overLimit: boolean
  balanceAfterCents: Cents | null
  possibleDuplicate: PossibleDuplicate | null
}

export interface SubscriptionOverview {
  today: IsoDate
  subscriptions: Subscription[]
  charges: SubscriptionCharge[]
}

const money = z.union([z.number(), z.string()]).transform((v) => toCents(v))

const rawSchema = z.object({
  today: z.string(),
  subscriptions: z.array(
    z.object({
      id: z.string(),
      service_id: z.string(),
      name: z.string(),
      plan: z.string().nullable(),
      amount: money,
      currency: z.enum(['ARS', 'USD']).nullish(),
      usd_amount: money.nullish(),
      period: z.enum(['weekly', 'monthly', 'yearly']),
      next_charge_on: z.string(),
      account_id: z.string(),
      account_name: z.string(),
      account_kind: z.enum(['cash', 'bank', 'wallet', 'credit_card']),
      category_id: z.string(),
      remind: z.boolean(),
      status: z.enum(['active', 'paused', 'cancelled']),
    }),
  ),
  charges: z.array(
    z.object({
      id: z.string(),
      subscription_id: z.string(),
      due_on: z.string(),
      amount: money,
      original_amount: money.nullish(),
      fx_rate: z.union([z.number(), z.string()]).nullish(),
      fx_estimated: z.boolean().nullish(),
      status: z.enum(['posted', 'not_charged', 'linked', 'failed']),
      voided_elsewhere: z.boolean().nullable(),
      failure_reason: z.string().nullable(),
      negative_balance: z.boolean(),
      over_limit: z.boolean().nullable(),
      balance_after: money.nullable(),
      possible_duplicate: z
        .object({
          id: z.string(),
          occurred_on: z.string(),
          note: z.string().nullable(),
          amount: money,
        })
        .nullable(),
    }),
  ),
})

/** Validates and converts what public.get_subscription_overview returns (amounts become cents). */
export function parseSubscriptionOverview(raw: unknown): SubscriptionOverview {
  const data = rawSchema.parse(raw)
  return {
    today: data.today,
    subscriptions: data.subscriptions.map((s) => ({
      id: s.id,
      serviceId: s.service_id,
      name: s.name,
      plan: s.plan,
      amountCents: s.amount,
      currency: s.currency ?? 'ARS',
      usdAmountCents: s.currency === 'USD' ? (s.usd_amount ?? null) : null,
      period: s.period,
      nextChargeOn: s.next_charge_on,
      accountId: s.account_id,
      accountName: s.account_name,
      accountKind: s.account_kind,
      categoryId: s.category_id,
      remind: s.remind,
      status: s.status,
    })),
    charges: data.charges.map((c) => ({
      id: c.id,
      subscriptionId: c.subscription_id,
      dueOn: c.due_on,
      amountCents: c.amount,
      originalUsdCents: c.original_amount ?? null,
      fxRate: c.original_amount != null && c.fx_rate != null ? Number(c.fx_rate) : null,
      fxEstimated: c.fx_estimated ?? false,
      status: c.status,
      voidedElsewhere: c.voided_elsewhere ?? false,
      failureReason: c.failure_reason,
      negativeBalance: c.negative_balance,
      overLimit: c.over_limit ?? false,
      balanceAfterCents: c.balance_after,
      possibleDuplicate: c.possible_duplicate
        ? {
            id: c.possible_duplicate.id,
            occurredOn: c.possible_duplicate.occurred_on,
            note: c.possible_duplicate.note,
            amountCents: c.possible_duplicate.amount,
          }
        : null,
    })),
  }
}

const wholeFormat = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
const decimalFormat = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Whole numbers without decimals, anything else with exactly two. */
const formatPlain = (value: number) =>
  Math.round(value * 100) % 100 === 0 ? wholeFormat.format(value) : decimalFormat.format(value)

/** "US$ 20" or "US$ 20,50": the symbol says the currency, the number is never converted. */
export function formatUsdCents(cents: Cents): string {
  return `US$ ${formatPlain(cents / 100)}`
}

/** "$1.350" (up to two decimals): the ARS-per-USD rate. */
export function formatFxRate(rate: number): string {
  return `$${formatPlain(rate)}`
}

/** True when the subscription is billed in dollars and has its dollar amount. */
export function isUsdSubscription(s: Pick<Subscription, 'currency' | 'usdAmountCents'>): boolean {
  return s.currency === 'USD' && s.usdAmountCents !== null
}

/**
 * Price increase of a subscription between its last two effective charges, measured in the currency it bills
 * in: dollars for a USD subscription (so the dollar moving never counts as a rise), pesos otherwise. Two charges of
 * different currencies are not comparable (null).
 */
export function chargeIncrease(
  before: Pick<SubscriptionCharge, 'amountCents' | 'originalUsdCents'>,
  last: Pick<SubscriptionCharge, 'amountCents' | 'originalUsdCents'>,
): { percent: number; usd: boolean; fromCents: Cents; toCents: Cents } | null {
  const beforeUsd = before.originalUsdCents ?? null
  const lastUsd = last.originalUsdCents ?? null
  if ((beforeUsd === null) !== (lastUsd === null)) return null
  const usd = beforeUsd !== null && lastUsd !== null
  const from = usd ? beforeUsd : before.amountCents
  const to = usd ? lastUsd : last.amountCents
  if (from <= 0 || to <= from) return null
  return { percent: Math.round(((to - from) / from) * 100), usd, fromCents: from, toCents: to }
}

export function withStatus(
  subs: readonly Subscription[],
  status: SubscriptionStatus,
): Subscription[] {
  return subs.filter((s) => s.status === status)
}

/**
 * What each active subscription costs per month; a weekly one counts 52 / 12 charges, a yearly one a twelfth. Estimate in
 * ARS, rounded to whole pesos so the total never shows cents that nobody is charged.
 */
export function monthlyEstimateCents(subs: readonly Subscription[]): Cents {
  const total = withStatus(subs, 'active').reduce(
    (sum, s) => sum + monthlyEquivalentExact(s.amountCents, s.period),
    0,
  )
  return Math.round(total / 100) * 100
}

/** One subscription's own cost per month (weekly x 52 / 12, yearly / 12): what "gasto hormiga" compares against. */
export function monthlyAmountCents(s: Pick<Subscription, 'amountCents' | 'period'>): Cents {
  return monthlyEquivalentCents(s.amountCents, s.period)
}

/** "por semana" / "por mes" / "por año": the rhythm a price is quoted in. */
export function periodRhythm(period: SubscriptionPeriod): string {
  return period === 'weekly' ? 'por semana' : period === 'yearly' ? 'por año' : 'por mes'
}

/** Active subscriptions small enough, per month, to be the kind of charge people forget they're paying. */
export function antSubscriptions(subs: readonly Subscription[], thresholdCents: Cents): Subscription[] {
  return withStatus(subs, 'active').filter((s) => monthlyAmountCents(s) <= thresholdCents)
}

/** Per year: 52 weekly charges, twelve monthly ones, or the yearly one. Estimate, in ARS. */
export function yearlyEstimateCents(subs: readonly Subscription[]): Cents {
  return withStatus(subs, 'active').reduce((sum, s) => sum + yearlyEquivalentCents(s.amountCents, s.period), 0)
}

export interface UpcomingChargeDate {
  subscription: Subscription
  date: IsoDate
}

/**
 * The charge dates of the active subscriptions up to `through`: one per subscription (its next date, whatever the horizon)
 * and, for a weekly one, every weekly date from there through `through` (a month holds 4 or 5).
 */
export function upcomingChargeDates(subs: readonly Subscription[], through: IsoDate): UpcomingChargeDate[] {
  return upcomingCharges(subs).flatMap((subscription) => {
    if (subscription.period !== 'weekly' || subscription.nextChargeOn >= through) {
      return [{ subscription, date: subscription.nextChargeOn }]
    }
    return stepDatesBetween(subscription.nextChargeOn, 'weekly', subscription.nextChargeOn, through).map((date) => ({
      subscription,
      date,
    }))
  })
}

/** Active subscriptions by next charge date (earliest first), then by name. */
export function upcomingCharges(subs: readonly Subscription[]): Subscription[] {
  return withStatus(subs, 'active').sort(
    (a, b) => a.nextChargeOn.localeCompare(b.nextChargeOn) || a.name.localeCompare(b.name),
  )
}

export interface Reminder {
  subscriptionId: string
  text: string
}

/** "Mañana se cobra Netflix: $18.000 de Galicia". */
export function reminderText(
  sub: Pick<Subscription, 'name' | 'amountCents' | 'accountName'>,
): string {
  return `Mañana se cobra ${sub.name}: ${formatArs(sub.amountCents)} de ${sub.accountName}`
}

/** Active subscriptions with reminders on that charge tomorrow (today is the server's Argentina date). */
export function remindersFor(subs: readonly Subscription[], today: IsoDate): Reminder[] {
  const tomorrow = addDays(today, 1)
  return upcomingCharges(subs)
    .filter((s) => s.remind && s.nextChargeOn === tomorrow)
    .map((s) => ({ subscriptionId: s.id, text: reminderText(s) }))
}

/** Charges of one subscription, newest first (the overview already comes sorted). */
export function chargesOf(charges: readonly SubscriptionCharge[], subscriptionId: string) {
  return charges.filter((c) => c.subscriptionId === subscriptionId)
}

/** A charge that counts as money spent: registered and not voided or replaced. */
export function isEffectiveCharge(charge: SubscriptionCharge): boolean {
  return charge.status === 'posted' && !charge.voidedElsewhere
}

/** Charges that need the person's attention (warnings first in the history). */
export function needsAttention(charge: SubscriptionCharge): boolean {
  return (
    (isEffectiveCharge(charge) &&
      (charge.negativeBalance || charge.overLimit || charge.possibleDuplicate !== null)) ||
    charge.status === 'failed'
  )
}
