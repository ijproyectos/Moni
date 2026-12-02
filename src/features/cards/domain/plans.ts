import { z } from 'zod'
import type { Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'
import { dueFor } from './cardCalendar'

/** Name of an installment purchase: same rule as the database (trimmed, 1 to 80 characters). */
export const PLAN_NAME_MAX = 80
export const planNameSchema = z
  .string()
  .trim()
  .min(1, 'Escribí un nombre.')
  .max(PLAN_NAME_MAX, `El nombre puede tener hasta ${PLAN_NAME_MAX} caracteres.`)

export interface PlanRow {
  id: string
  accountId: string
  description: string
  totalCents: Cents
  count: number
  firstNumber: number
}

export interface PlanInstallmentRow {
  /** Id of the transaction row of this installment (what confirming it needs). */
  transactionId: string
  planId: string
  number: number
  /** Registered amount; for a confirmed one that was corrected, the confirmed amount. */
  amountCents: Cents
  /** Closing date of the statement the installment belongs to (also its date in reports). */
  closingOn: IsoDate
  /** 'posted' = confirmed (part of the debt); 'scheduled' = waiting for the person's confirmation. Voided rows never get here. */
  status: 'posted' | 'scheduled'
}

/** The next scheduled installment whose statement has closed: what "Confirmar" acts on. */
export interface DueInstallment {
  transactionId: string
  number: number
  amountCents: Cents
  closingOn: IsoDate
}

/** An installment purchase as the "Cuotas" screen shows it. */
export interface InstallmentPlanView {
  id: string
  accountId: string
  description: string
  count: number
  /**
   * Installments already behind: the ones before "voy en la N" plus the CONFIRMED (posted) ones whose statement has
   * closed (closing date before today). A scheduled installment is never counted as paid, even when its statement has
   * closed: it is still waiting for the person's confirmation. Without scheduled rows this is the previous definition.
   */
  paid: number
  /** Number of confirmed (posted) installments recorded for the plan, past or current. */
  confirmedCount: number
  /** Scheduled installments whose statement has closed: ready to confirm. */
  dueCount: number
  /** Scheduled installments whose statement has not closed yet ("programadas"). */
  scheduledCount: number
  /** Amount of the scheduled installments, due and not yet due. */
  scheduledCents: Cents
  /** Amount of the due ones. */
  dueCents: Cents
  /** The earliest due scheduled installment, or null when none is due. */
  nextDue: DueInstallment | null
  /** Amount of the next installment to come, scheduled ones included (the last one if none is left). */
  installmentCents: Cents
  /**
   * What is still owed on the plan: every installment not yet behind, scheduled ones included (the confirmed ones that
   * are still ahead plus all the scheduled ones, due or not).
   */
  remainingCents: Cents
  /** Month the last installment is due (scheduled ones included). */
  endsOn: IsoDate
}

/**
 * Joins plans with their installments. A confirmed installment is behind once its statement has closed (closing date
 * before today); every scheduled one is still to come, whether or not it can be confirmed yet.
 */
export function buildPlanViews(input: {
  plans: readonly PlanRow[]
  installments: readonly PlanInstallmentRow[]
  dueDayByAccount: ReadonlyMap<string, number | null>
  today: IsoDate
}): InstallmentPlanView[] {
  const views: InstallmentPlanView[] = []
  for (const plan of input.plans) {
    const rows = input.installments
      .filter((r) => r.planId === plan.id)
      .sort((a, b) => a.number - b.number)
    const last = rows[rows.length - 1]
    if (!last) continue
    const isBehind = (r: PlanInstallmentRow) => r.status === 'posted' && r.closingOn < input.today
    const ahead = rows.filter((r) => !isBehind(r))
    const scheduled = rows.filter((r) => r.status === 'scheduled')
    const due = scheduled.filter((r) => r.closingOn <= input.today)
    const nextDueRow = due[0]
    const dueDay = input.dueDayByAccount.get(plan.accountId) ?? null
    views.push({
      id: plan.id,
      accountId: plan.accountId,
      description: plan.description,
      count: plan.count,
      paid: plan.firstNumber - 1 + (rows.length - ahead.length),
      confirmedCount: rows.filter((r) => r.status === 'posted').length,
      dueCount: due.length,
      scheduledCount: scheduled.length - due.length,
      scheduledCents: scheduled.reduce((sum, r) => sum + r.amountCents, 0),
      dueCents: due.reduce((sum, r) => sum + r.amountCents, 0),
      nextDue: nextDueRow
        ? {
            transactionId: nextDueRow.transactionId,
            number: nextDueRow.number,
            amountCents: nextDueRow.amountCents,
            closingOn: nextDueRow.closingOn,
          }
        : null,
      installmentCents: (ahead[0] ?? last).amountCents,
      remainingCents: ahead.reduce((sum, r) => sum + r.amountCents, 0),
      endsOn: dueDay === null ? last.closingOn : dueFor(last.closingOn, dueDay),
    })
  }
  return views.sort((a, b) => a.endsOn.localeCompare(b.endsOn))
}

/** Total of the scheduled installments whose statement closes on or before `until` (due ones included). */
export function scheduledCentsUntil(
  installments: readonly Pick<PlanInstallmentRow, 'status' | 'amountCents' | 'closingOn'>[],
  until: IsoDate,
): Cents {
  return installments
    .filter((r) => r.status === 'scheduled' && r.closingOn <= until)
    .reduce((sum, r) => sum + r.amountCents, 0)
}
