import type { InstallmentPlanView } from '@/features/cards/domain/plans'
import type { Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'

// "Cuotas": what is still owed in installments and when the last one ends. Reads the plan views the Cuotas screen
// already builds (cards/domain/plans.ts buildPlanViews); it shows no interest or financing cost because the app does
// not store a rate.

export interface InstallmentDebtSummary {
  /** Sum of the installments still to come, scheduled (not yet confirmed) ones included: they are already committed. */
  remainingCents: Cents
  /** Number of purchases still running. */
  plans: number
  /** Month ("YYYY-MM-01") in which the last installment (scheduled ones included) is due. */
  endsInMonth: IsoDate
}

/** Null when nothing is left to pay in installments. */
export function summarizeInstallmentDebt(
  views: readonly Pick<InstallmentPlanView, 'remainingCents' | 'endsOn'>[],
): InstallmentDebtSummary | null {
  const open = views.filter((v) => v.remainingCents > 0)
  if (open.length === 0) return null
  const last = open.map((v) => v.endsOn).reduce((max, d) => (d > max ? d : max), '')
  return {
    remainingCents: open.reduce((sum, v) => sum + v.remainingCents, 0),
    plans: open.length,
    endsInMonth: `${last.slice(0, 7)}-01`,
  }
}
