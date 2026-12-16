import type { PendingDebt } from '@/features/debts/domain/debts'
import type { CenterItem, CenterKind } from '@/features/notifications/domain/centerItems'
import { increaseLine, type ConfirmedIncrease } from '@/features/subscriptions/domain/priceIncreaseNotice'
import { insightText } from '@/features/insights/domain/insightText'
import { visibleInsights, type Insight } from '@/features/insights/domain/insights'
import { formatMoney } from '@/shared/lib/money'
import { addDays, type IsoDate } from '@/shared/lib/month'
import type { DailyAllowance } from './dailyAllowance'
import type { DayStatus } from './monthPace'

export type HighlightKind =
  | Exclude<CenterKind, 'payment_charged'>
  | 'allowance'
  | 'card_due'
  | 'debt_owe'
  | 'debt_owed'
  | 'subscription_increase'
  | 'subscription_reminder'
  | Insight['kind']

export interface Highlight {
  key: string
  kind: HighlightKind
  title: string
  subtitle: string
  to: string
  /** The action in plain words ("Ver vencimiento"), shown next to the reason. */
  action?: string
  /** Overdue or due today: the card goes above the balance. Never true without a real date that says so. */
  urgent: boolean
}

/** A closed, unpaid card statement and when it is due (from the card overview). */
export interface CardDue {
  accountId: string
  name: string
  dueOn: IsoDate
}

export const MAX_HIGHLIGHTS = 5

/** Most urgent first. */
const URGENCY: readonly HighlightKind[] = [
  'card_due',
  'payment_due',
  'installments_due',
  'debt_owe',
  'debt_owed',
  'subscription_reminder',
  'subscription_increase',
  'price_increase',
  'subscription',
  'budget',
  'allowance',
  'unusual',
  'ant',
  'group',
]

const CENTER_SUBTITLE: Record<Exclude<CenterKind, 'payment_charged'>, string> = {
  payment_due: 'Pago próximo',
  installments_due: 'Confirmalas para que cuenten en tu mes',
  price_increase: 'Revisá si te conviene seguir con él',
  budget: 'Límite de la categoría',
  group: 'Aviso de tus grupos',
}

const CENTER_ACTION: Record<Exclude<CenterKind, 'payment_charged'>, string> = {
  payment_due: 'Ver pago',
  installments_due: 'Ver cuotas',
  price_increase: 'Ver suscripción',
  budget: 'Ver límite',
  group: 'Ver aviso',
}

const INSIGHT_ACTION: Record<Insight['kind'], string> = {
  ant: 'Ver hormigas',
  subscription: 'Ver suscripción',
  unusual: 'Ver detalle',
}

/** Cards due within this many days (or already overdue) are worth the person's attention. */
const CARD_DUE_WINDOW_DAYS = 3

const dayMonth = (iso: IsoDate) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

function cardDueHighlights(dues: readonly CardDue[], today: IsoDate): Highlight[] {
  const limit = addDays(today, CARD_DUE_WINDOW_DAYS)
  const tomorrow = addDays(today, 1)
  return [...dues]
    .filter((d) => d.dueOn <= limit)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))
    .map((d) => {
      const when =
        d.dueOn < today
          ? `venció el ${dayMonth(d.dueOn)}`
          : d.dueOn === today
            ? 'vence hoy'
            : d.dueOn === tomorrow
              ? 'vence mañana'
              : `vence el ${dayMonth(d.dueOn)}`
      return {
        key: `card_due:${d.accountId}:${d.dueOn}`,
        kind: 'card_due' as const,
        title: `Tu tarjeta ${d.name} ${when}`,
        subtitle: 'Resumen de tarjeta',
        to: '/cuentas?tab=tarjetas',
        action: 'Ver vencimiento',
        urgent: d.dueOn <= today,
      }
    })
}

/**
 * Debts between the person and the members of their groups, one row per group and direction so what they owe and what
 * others owe them never mix. A payment the person already reported as made is no longer something to do.
 */
function debtHighlights(debts: readonly PendingDebt[]): Highlight[] {
  const rows = new Map<string, { debt: PendingDebt; cents: number }>()
  for (const debt of debts) {
    if (debt.direction === 'owe' && debt.report) continue
    const key = `${debt.direction}:${debt.groupId}`
    const row = rows.get(key)
    if (row) row.cents += debt.amountCents
    else rows.set(key, { debt, cents: debt.amountCents })
  }
  return [...rows].map(([key, { debt, cents }]) => {
    const owed = debt.direction === 'owed'
    return {
      key: `debt:${key}`,
      kind: owed ? ('debt_owed' as const) : ('debt_owe' as const),
      // The amount is in the title (masked with the other amounts when hidden); the group is the muted subtitle.
      title: `${owed ? 'Te deben' : 'Tenés que pagar'} ${formatMoney(cents, 'ARS')}`,
      subtitle: debt.groupName,
      to: `/grupos/${debt.groupId}`,
      action: 'Ver reparto',
      urgent: false,
    }
  })
}

/**
 * A confirmed price increase nobody decided on: short title, ONE line saying why it matters, ONE action. The detail (the two charges,
 * the verified renewal, "Mantener" / "Recordarme antes de renovar") lives behind that action; opening it resolves nothing.
 */
function increaseHighlights(open: readonly ConfirmedIncrease[], reminders: readonly ConfirmedIncrease[]): Highlight[] {
  const to = (i: ConfirmedIncrease) => `/recurrentes?suscripcion=${i.subscription.id}`
  return [
    ...reminders.map((i) => ({
      key: `increase-reminder:${i.eventKey}`,
      kind: 'subscription_reminder' as const,
      title: `Revisá ${i.subscription.name} antes de renovar`,
      subtitle: i.nextRenewalOn
        ? `${increaseLine(i)}. Se renueva el ${dayMonth(i.nextRenewalOn)}`
        : increaseLine(i),
      to: to(i),
      action: 'Ver los cobros',
      urgent: false,
    })),
    ...open.map((i) => ({
      key: `increase:${i.eventKey}`,
      kind: 'subscription_increase' as const,
      title: 'Subió una suscripción',
      subtitle: `${i.subscription.name}: ${increaseLine(i).replace(/^Pasó/, 'pasó')}`,
      to: to(i),
      action: 'Ver los cobros',
      urgent: false,
    })),
  ]
}

const INSIGHT_TO: Record<Insight['kind'], string> = {
  ant: '/hormigas',
  subscription: '/recurrentes',
  unusual: '/este-mes',
}

function allowanceHighlight(
  allowance: DailyAllowance,
  status: DayStatus | null,
  today: string,
): Highlight | null {
  if (allowance.kind !== 'ok' || (status !== 'te-pasaste' && status !== 'ajustado')) return null
  return {
    key: `allowance:${today}:${status}`,
    kind: 'allowance',
    title:
      status === 'te-pasaste'
        ? 'Ya gastaste lo previsto para este mes'
        : 'Tu margen diario está ajustado',
    subtitle: 'Mirá cómo viene tu mes',
    to: '/este-mes',
    action: 'Ver mi mes',
    urgent: false,
  }
}

/**
 * What matters today, merged from real data only: the unread center notices (payments, price rises, limits, groups),
 * the insights Moni detected (not dismissed) and a risk alert from the daily allowance. Ranked by urgency, capped.
 */
export function buildTodayHighlights(input: {
  today: string
  /** Notice-center items the person has not read yet. */
  centerItems: readonly CenterItem[]
  insights: readonly Insight[]
  dismissed: ReadonlySet<string>
  allowance: DailyAllowance
  status: DayStatus | null
  /** Pending group debts. Leave empty (or out) when the source failed to load: nothing is claimed from missing data. */
  debts?: readonly PendingDebt[]
  /** Unpaid closed card statements. Same rule: only what was really loaded. */
  cardDues?: readonly CardDue[]
  /** Confirmed price increases (same currency) not decided yet, and reminders whose day arrived. Leave out when the saved
   *  decisions could not be read: the plain price-rise rows stay as they were. */
  increases?: { open: readonly ConfirmedIncrease[]; reminders: readonly ConfirmedIncrease[] }
  limit?: number
}): Highlight[] {
  const out: Highlight[] = [...cardDueHighlights(input.cardDues ?? [], input.today)]
  // With the saved decisions the increase has its own card (and a kept one stays gone), so the plain row is not repeated.
  const hasPriceRise = input.increases !== undefined || input.centerItems.some((i) => i.kind === 'price_increase')

  for (const item of input.centerItems) {
    if (item.kind === 'payment_charged') continue
    if (item.kind === 'price_increase' && input.increases !== undefined) continue
    out.push({
      key: item.key,
      kind: item.kind,
      title: item.text,
      subtitle: CENTER_SUBTITLE[item.kind],
      to: item.to,
      action: CENTER_ACTION[item.kind],
      // Subscription charges carry their date in `at`: due today (or before) is urgent.
      urgent: item.kind === 'payment_due' && item.at.slice(0, 10) <= input.today,
    })
  }
  out.push(...debtHighlights(input.debts ?? []))
  if (input.increases) out.push(...increaseHighlights(input.increases.open, input.increases.reminders))
  for (const insight of visibleInsights(input.insights, input.dismissed)) {
    // The notice center already tells about the same price rise.
    if (insight.kind === 'subscription' && hasPriceRise) continue
    out.push({
      key: insight.key,
      kind: insight.kind,
      ...insightText(insight),
      to: INSIGHT_TO[insight.kind],
      action: INSIGHT_ACTION[insight.kind],
      urgent: false,
    })
  }
  const risk = allowanceHighlight(input.allowance, input.status, input.today)
  if (risk) out.push(risk)

  // Overdue or due today first, then by kind. Array.sort is stable: inside a kind the incoming order holds.
  return out
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind))
    .slice(0, input.limit ?? MAX_HIGHLIGHTS)
}

/** True when something is overdue or due today: the attention card then goes above the balance. */
export function hasUrgentHighlight(highlights: readonly Highlight[]): boolean {
  return highlights.some((h) => h.urgent)
}

const DUE_KINDS: ReadonlySet<HighlightKind> = new Set(['card_due', 'payment_due', 'installments_due'])

/** "high" (amber dot) for what is overdue, due today or about to be due; "normal" (green dot) for everything else. */
export function highlightPriority(highlight: Pick<Highlight, 'urgent' | 'kind'>): 'high' | 'normal' {
  return highlight.urgent || DUE_KINDS.has(highlight.kind) ? 'high' : 'normal'
}
