import { toTransaction } from '@/features/transactions/api/transactionsRepository'
import type { Transaction } from '@/features/transactions/domain/transaction'
import { fromCents, toCents, type Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'
import { z } from 'zod'
import { getSupabase } from '@/shared/lib/supabase'
import { parseCardOverview, type CardOverview } from '../domain/overview'
import { planNameSchema, type PlanInstallmentRow, type PlanRow } from '../domain/plans'

/** Debt, available credit and statements of a card, computed by the database. Null if it is not a card of the caller. */
export async function getCardOverview(accountId: string): Promise<CardOverview | null> {
  const { data, error } = await getSupabase().rpc('get_card_overview', { p_account: accountId })
  if (error) throw error
  return parseCardOverview(data)
}

/** Movements of one statement (purchases and installments), oldest first. */
export async function listStatementItems(
  accountId: string,
  closingOn: IsoDate,
): Promise<Transaction[]> {
  const { data, error } = await getSupabase()
    .from('transactions')
    .select('*')
    .eq('account_id', accountId)
    .eq('status', 'posted')
    .eq('statement_closing_on', closingOn)
    .order('occurred_on', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw error
  return data.map(toTransaction)
}

/** Charges of a card that belong to no statement, on the given purchase days, oldest first. */
export async function listUnstatementedItems(
  accountId: string,
  dates: readonly IsoDate[],
): Promise<Transaction[]> {
  const { data, error } = await getSupabase()
    .from('transactions')
    .select('*')
    .eq('account_id', accountId)
    .eq('status', 'posted')
    .is('statement_closing_on', null)
    .in('kind', ['expense', 'shared_payment', 'settlement_out', 'adjustment_out'])
    .in('occurred_on', [...dates])
    .order('occurred_on', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw error
  return data.map(toTransaction)
}

/**
 * Active installment purchases with the installments recorded for each: confirmed (posted) AND scheduled ones, never
 * voided. The plan view needs both to know what is behind, what can be confirmed and what is still committed.
 */
export async function listInstallmentPlanRows(): Promise<{
  plans: PlanRow[]
  installments: PlanInstallmentRow[]
}> {
  const supabase = getSupabase()
  const [plans, installments] = await Promise.all([
    supabase
      .from('installment_plans')
      .select('id, account_id, description, total_amount, installments_count, first_number')
      .eq('status', 'posted')
      .order('created_at', { ascending: true }),
    supabase
      .from('transactions')
      .select('id, installment_plan_id, installment_number, amount, occurred_on, status')
      .not('installment_plan_id', 'is', null)
      .in('status', ['posted', 'scheduled']),
  ])
  if (plans.error) throw plans.error
  if (installments.error) throw installments.error
  return {
    plans: plans.data.map((p) => ({
      id: p.id,
      accountId: p.account_id,
      description: p.description,
      totalCents: toCents(p.total_amount),
      count: p.installments_count,
      firstNumber: p.first_number,
    })),
    installments: installments.data.flatMap((t) =>
      t.installment_plan_id && t.installment_number && (t.status === 'posted' || t.status === 'scheduled')
        ? [
            {
              transactionId: t.id,
              status: t.status,
              planId: t.installment_plan_id,
              number: t.installment_number,
              amountCents: toCents(t.amount),
              closingOn: t.occurred_on,
            },
          ]
        : [],
    ),
  }
}

export interface InstallmentPurchaseInput {
  accountId: string
  description: string
  categoryId: string
  totalCents: Cents
  count: number
  /** "Voy en la N". */
  currentNumber: number
  /** Statement of the first recorded installment; null lets the database use the default one. */
  firstClosing: IsoDate | null
  /** Same key on a retry returns the purchase that already exists instead of creating another. */
  requestKey: string
}

export async function createInstallmentPurchase(input: InstallmentPurchaseInput): Promise<string> {
  const { data, error } = await getSupabase().rpc('create_installment_purchase', {
    p_account: input.accountId,
    p_description: input.description,
    p_category: input.categoryId,
    p_total: Number(fromCents(input.totalCents)),
    p_count: input.count,
    p_current_number: input.currentNumber,
    p_first_closing: input.firstClosing,
    p_request_key: input.requestKey,
  })
  if (error) throw error
  return data
}

const confirmedInstallmentSchema = z.object({
  id: z.string(),
  amount: z.number(),
  status: z.string(),
  planned_amount: z.number().nullable(),
})

export interface ConfirmedInstallment {
  id: string
  amountCents: Cents
  /** Amount originally registered, when the person corrected it while confirming; null otherwise. */
  plannedAmountCents: Cents | null
}

/**
 * Confirms one scheduled installment (only possible once its statement closed). `amountCents` corrects the amount when
 * the bank charged a different one; null confirms the registered amount. Confirming a posted one is a no-op.
 */
export async function confirmInstallment(
  transactionId: string,
  amountCents: Cents | null,
): Promise<ConfirmedInstallment> {
  const { data, error } = await getSupabase().rpc('confirm_installment', {
    p_transaction_id: transactionId,
    p_amount: amountCents === null ? null : Number(fromCents(amountCents)),
  })
  if (error) throw error
  const parsed = confirmedInstallmentSchema.parse(data)
  return {
    id: parsed.id,
    amountCents: toCents(parsed.amount),
    plannedAmountCents: parsed.planned_amount === null ? null : toCents(parsed.planned_amount),
  }
}

/** Confirms, with the registered amounts, every due installment (of one plan when `planId` is given). Returns how many. */
export async function confirmDueInstallments(planId: string | null = null): Promise<number> {
  const { data, error } = await getSupabase().rpc('confirm_due_installments', {
    p_plan_id: planId,
  })
  if (error) throw error
  return data ?? 0
}

/** Voids the whole purchase: the plan and every one of its installments. */
export async function voidInstallmentPlan(planId: string): Promise<number> {
  const { data, error } = await getSupabase().rpc('void_installment_plan', { p_plan: planId })
  if (error) throw error
  return data ?? 0
}

/** Renames the purchase: the plan and the title of its installments change together. Returns the stored name. */
export async function renameInstallmentPlan(planId: string, name: string): Promise<string> {
  const description = planNameSchema.parse(name)
  const { data, error } = await getSupabase().rpc('rename_installment_plan', {
    p_plan_id: planId,
    p_description: description,
  })
  if (error) throw error
  return z.string().parse(data)
}
