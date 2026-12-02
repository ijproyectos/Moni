import type { BudgetStatus } from '@/features/budgets/domain/budget'
import type { SavingsGoal } from '@/features/goals/domain/savings'
import {
  chargesOf,
  isEffectiveCharge,
  type Subscription,
  type SubscriptionCharge,
} from '@/features/subscriptions/domain/subscription'
import { addDays, type IsoDate } from '@/shared/lib/month'
import type { ChatMessage } from './chat'

export const MAX_CONTEXTUAL_SUGGESTIONS = 4
/** A budget at or above this share of its limit is worth asking about (same threshold as the budget "warning" state). */
const BUDGET_ALERT_PERCENT = 80
const PRICE_WINDOW_DAYS = 14

export type AssistantTopic = 'budgets' | 'debts' | 'savings' | 'subscriptions' | 'spending'

const TOPIC_PATTERNS: readonly [AssistantTopic, RegExp][] = [
  ['budgets', /presupuest|l[ií]mite/i],
  ['debts', /cuota|deuda|debo|tarjeta/i],
  ['savings', /ahorr|meta|colch[oó]n/i],
  ['subscriptions', /suscrip|netflix|spotify/i],
  ['spending', /gast|compr/i],
]

/** The topic a text is about (first match wins), or null. Pure keyword matching: it only picks follow-up chips. */
export function detectTopic(text: string): AssistantTopic | null {
  for (const [topic, pattern] of TOPIC_PATTERNS) if (pattern.test(text)) return topic
  return null
}

/** What the person's data says right now; `undefined` means "not loaded or unavailable" and never produces a chip. */
export interface SuggestionSignals {
  today: IsoDate
  budgets?: readonly BudgetStatus[]
  /** Installments whose statement closed and wait for the person's confirmation. */
  installmentsToConfirm?: number
  /** Installments scheduled and not confirmed yet (committed money). */
  installmentsScheduled?: number
  subscriptions?: readonly Subscription[]
  charges?: readonly SubscriptionCharge[]
  goals?: readonly SavingsGoal[]
}

/** The subscription whose last two registered charges went up, recently; null when there is none. */
export function priceIncreaseOf(
  subscriptions: readonly Subscription[],
  charges: readonly SubscriptionCharge[],
  today: IsoDate,
): string | null {
  for (const s of subscriptions) {
    if (s.status !== 'active') continue
    const [last, before] = chargesOf(charges, s.id)
      .filter(isEffectiveCharge)
      .sort((a, b) => b.dueOn.localeCompare(a.dueOn))
    if (last && before && last.amountCents > before.amountCents && last.dueOn >= addDays(today, -PRICE_WINDOW_DAYS)) {
      return s.name
    }
  }
  return null
}

function followUps(topic: AssistantTopic, s: SuggestionSignals): string[] {
  const activeSubs = s.subscriptions?.filter((x) => x.status === 'active').length ?? 0
  switch (topic) {
    case 'budgets':
      return [
        ...(s.budgets && s.budgets.length > 0 ? ['¿Me paso de algún presupuesto?'] : []),
        ...(s.installmentsScheduled ? ['¿Cuánto debo en cuotas?'] : []),
      ]
    case 'debts':
      return [
        ...(s.installmentsScheduled || s.installmentsToConfirm ? ['¿Qué cuotas tengo para confirmar?'] : []),
        '¿Cómo puedo pagar mis deudas más rápido?',
      ]
    case 'savings':
      return [
        s.goals && s.goals.length > 0 ? '¿Cómo voy con mis metas de ahorro?' : 'Armá un plan de ahorro',
        ...(s.budgets && s.budgets.length > 0 ? ['¿Me paso de algún presupuesto?'] : []),
      ]
    case 'subscriptions':
      return activeSubs > 0 ? ['¿Cuánto pago de suscripciones?', '¿Cuáles suscripciones podría pausar?'] : []
    case 'spending':
      return ['¿En qué gasté más este mes?', '¿Cuáles son mis gastos hormiga?']
  }
}

/** Chips for what the person's data shows today (a budget near its limit, installments to confirm...), most urgent first. */
function signalChips(s: SuggestionSignals): string[] {
  const chips: string[] = []
  const alert = [...(s.budgets ?? [])]
    .filter((b) => b.state !== 'ok' || b.percent >= BUDGET_ALERT_PERCENT)
    .sort((a, b) => b.percent - a.percent)[0]
  if (alert) chips.push(`¿Cómo voy con mi presupuesto de ${alert.name}?`)
  if ((s.installmentsToConfirm ?? 0) > 0) chips.push('¿Qué cuotas tengo para confirmar?')
  const rise = s.subscriptions && s.charges ? priceIncreaseOf(s.subscriptions, s.charges, s.today) : null
  if (rise) chips.push(`¿Por qué subió ${rise}?`)
  if (s.goals && s.goals.filter((g) => g.status === 'active').length === 0) chips.push('Armá un plan de ahorro')
  return chips
}

/**
 * Up to 4 chips for the person's current data and the topic of the conversation: follow-ups of the last answered topic first,
 * then what their data shows. Each chip is only produced when its data exists (so its answer is never empty); questions already
 * asked are skipped. With no signal at all the fixed `fallback` list is used as is.
 */
export function buildSuggestions(
  signals: SuggestionSignals,
  messages: readonly Pick<ChatMessage, 'role' | 'content'>[],
  fallback: readonly string[],
): string[] {
  const asked = new Set(messages.filter((m) => m.role === 'user').map((m) => m.content.trim()))
  const lastAssistant = messages.map((m) => m.role).lastIndexOf('assistant')
  const lastUser = messages
    .slice(0, Math.max(lastAssistant, 0))
    .reverse()
    .find((m) => m.role === 'user')
  const topic = lastAssistant >= 0 ? detectTopic(`${lastUser?.content ?? ''} ${messages[lastAssistant]?.content ?? ''}`) : null
  const ordered = [...(topic ? followUps(topic, signals) : []), ...signalChips(signals)]
  const chips = [...new Set(ordered)].filter((c) => !asked.has(c)).slice(0, MAX_CONTEXTUAL_SUGGESTIONS)
  return chips.length > 0 ? chips : [...fallback]
}
