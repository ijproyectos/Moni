import { z } from 'zod'
import { toCents, type Cents } from '@/shared/lib/money'

/**
 * Structured results of the read-only tools that the chat draws as cards. They come from `insights-chat` (field `cards`) and are
 * exactly what the code computed: the model never writes a number in a card. Anything that does not match is dropped, and the
 * answer simply stays text.
 */
const pesos = z.number().finite().transform((value): Cents => toCents(value))
const text = z.string().min(1).max(120)

const budgetsSchema = z.object({
  month: z.string(),
  over_count: z.number().int().nonnegative(),
  budgets: z
    .array(
      z.object({
        category: text,
        amount: pesos,
        spent: pesos,
        remaining: pesos,
        percent: z.number().finite(),
        state: z.enum(['ok', 'warning', 'over']),
      }),
    )
    .max(40),
})

const installmentsSchema = z.object({
  active_purchases: z.number().int().nonnegative(),
  total_remaining_amount: pesos,
  total_unconfirmed_amount: pesos,
  due_next_30_days: pesos,
  purchases: z
    .array(
      z.object({
        purchase: text,
        remaining_installments: z.number().int().nonnegative(),
        installments_total: z.number().int().nonnegative(),
        next_installment_amount: pesos,
        remaining_amount: pesos,
        unconfirmed_installments: z.number().int().nonnegative(),
        ready_to_confirm_installments: z.number().int().nonnegative(),
      }),
    )
    .max(40),
})

const savingsSchema = z.object({
  goals: z
    .array(z.object({ name: text, target: pesos, reserved: pesos, percent: z.number().finite() }))
    .max(40),
  ahorros: z.array(z.object({ currency: z.enum(['ARS', 'USD']), balance: pesos })).max(4),
})

export type BudgetsCard = { kind: 'budgets' } & z.output<typeof budgetsSchema>
export type InstallmentsCard = { kind: 'installments' } & z.output<typeof installmentsSchema>
export type SavingsCard = { kind: 'savings' } & z.output<typeof savingsSchema>
export type AssistantCard = BudgetsCard | InstallmentsCard | SavingsCard

const MAX_CARDS = 3

function parseOne(raw: unknown): AssistantCard | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { kind, data } = raw as { kind?: unknown; data?: unknown }
  if (kind === 'budgets') {
    const r = budgetsSchema.safeParse(data)
    // No budgets: nothing to draw (the text answer says so).
    return r.success && r.data.budgets.length > 0 ? { kind, ...r.data } : null
  }
  if (kind === 'installments') {
    const r = installmentsSchema.safeParse(data)
    return r.success && r.data.active_purchases > 0 && r.data.purchases.length > 0 ? { kind, ...r.data } : null
  }
  if (kind === 'savings') {
    const r = savingsSchema.safeParse(data)
    return r.success && (r.data.goals.length > 0 || r.data.ahorros.length > 0) ? { kind, ...r.data } : null
  }
  return null
}

/** Valid, non-empty cards of a reply; `undefined` when there is none (older server, nothing to draw or a malformed payload). */
export function parseAssistantCards(raw: unknown): AssistantCard[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const cards = raw.slice(0, MAX_CARDS).flatMap((item) => parseOne(item) ?? [])
  return cards.length > 0 ? cards : undefined
}

/** How much of a budget is used, 0..1 for the bar (the real percent can exceed 100). */
export function budgetRatio(b: { percent: number }): number {
  return Math.max(0, Math.min(1, b.percent / 100))
}
