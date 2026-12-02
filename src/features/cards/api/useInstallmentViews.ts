import { useMemo } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { argentinaTodayIso } from '@/shared/lib/month'
import { buildPlanViews, type PlanInstallmentRow } from '../domain/plans'
import { useInstallmentPlanRows } from './useCards'

const NO_ROWS: readonly PlanInstallmentRow[] = []

/**
 * Installment purchases still running, ready to show: paid, per-month amount, what is left (scheduled ones included), end
 * month, and what waits for confirmation. `installments` are the raw rows (confirmed and scheduled, never voided).
 */
export function useInstallmentViews() {
  const rows = useInstallmentPlanRows()
  const accounts = useAccounts()
  const views = useMemo(() => {
    if (!rows.data) return []
    const dueDays = new Map((accounts.data ?? []).map((a) => [a.id, a.dueDay]))
    return buildPlanViews({
      plans: rows.data.plans,
      installments: rows.data.installments,
      dueDayByAccount: dueDays,
      // The server decides what is due with the Argentina date, so the views must too (not the device's).
      today: argentinaTodayIso(),
    }).filter((v) => v.remainingCents > 0)
  }, [rows.data, accounts.data])
  const monthlyCents = views.reduce((sum, v) => sum + v.installmentCents, 0)
  const dueCount = views.reduce((sum, v) => sum + v.dueCount, 0)
  const dueCents = views.reduce((sum, v) => sum + v.dueCents, 0)
  return {
    views,
    monthlyCents,
    dueCount,
    dueCents,
    installments: rows.data?.installments ?? NO_ROWS,
    isLoading: rows.isLoading,
    isError: rows.isError,
  }
}
