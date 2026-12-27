import { useMemo } from 'react'
import mascotAlert from '@/assets/mascot/expresion_atento.svg'
import { useAuth } from '@/features/auth/api/authContext'
import { useProfile } from '@/features/auth/api/useProfile'
import { availableBalance, isCreditCard } from '@/features/accounts/domain/account'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { usePendingDebts } from '@/features/debts/api/useDebts'
import { useMyGroups } from '@/features/groups/api/useGroups'
import { useCategories } from '@/features/categories/api/useCategories'
import { indexCategories } from '@/features/categories/domain/category'
import { useVoidInstallmentPlan } from '@/features/cards/api/useCards'
import { useTransactions, useVoidTransaction } from '@/features/transactions/api/useTransactions'
import { groupKindLabel, isSavingsMove } from '@/features/transactions/domain/transaction'
import { MovementSummarySheet } from '@/features/transactions/ui/MovementSummarySheet'
import { useMovementSheet } from '@/features/transactions/ui/movementSheetContext'
import { WalletFxPrompts } from '@/features/walletImport/ui/WalletFxPrompt'
import { WalletPendingPrompts } from '@/features/walletImport/ui/WalletPendingPrompt'
import { toUserMessage } from '@/shared/lib/errors'
import { useToast } from '@/shared/ui/toastContext'
import { monthStart, shiftMonth, todayIso } from '@/shared/lib/month'
import { Button } from '@/shared/ui/Button'
import { EmptyState } from '@/shared/ui/EmptyState'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useMonthSummary } from '../api/useMonthSummary'
import { buildRecentMovements } from '../domain/recentMovements'
import type { RecentMovement } from '../domain/monthSummary'
import type { MovementActions } from './RecentMovements'
import { balanceBreakdown, balanceLines } from '../domain/homeBalance'
import type { GroupDebt } from './GroupDebtBanner'
import { HomeScreen } from './HomeScreen'

function HomeSkeleton() {
  return (
    <div role="status" aria-label="Cargando resumen" className="flex flex-col gap-4">
      <Skeleton className="h-64 rounded-b-[40px] rounded-t-none" />
      <div className="flex flex-col gap-4 px-4">
        <Skeleton className="h-20" />
        <Skeleton className="h-64" />
        <Skeleton className="h-40" />
      </div>
    </div>
  )
}

/** How many of the newest movements the main screen lists, across every month. */
const RECENT_LIMIT = 20

export function HomePage() {
  // Inicio always shows the current month.
  const month = monthStart(todayIso())
  const { data: profile } = useProfile()
  const { user } = useAuth()
  const summary = useMonthSummary(month)
  const previousSummary = useMonthSummary(shiftMonth(month, -1))
  const transactions = useTransactions()
  const categories = useCategories(undefined, { includeArchived: true })
  const accounts = useAccounts({ includeArchived: true })
  const groups = useMyGroups()
  const pendingDebts = usePendingDebts()
  const { openEdit } = useMovementSheet()
  const toast = useToast()
  const voidTransaction = useVoidTransaction()
  const voidPlan = useVoidInstallmentPlan()
  const balance = useMemo(() => {
    const active = (accounts.data ?? []).filter((a) => a.archivedAt === null)
    const totalCents = availableBalance(accounts.data ?? [])
    // Where most of the money is: the share of the biggest payment method among those that hold money.
    const holding = active.filter((a) => !isCreditCard(a) && a.balanceCents > 0)
    const holdingTotal = holding.reduce((sum, a) => sum + a.balanceCents, 0)
    const biggest = holding.reduce<(typeof holding)[number] | null>(
      (best, a) => (!best || a.balanceCents > best.balanceCents ? a : best),
      null,
    )
    const top =
      biggest && holdingTotal > 0
        ? { name: biggest.name, percent: Math.round((biggest.balanceCents / holdingTotal) * 100) }
        : null
    // What the person owes in groups ("te debo"); null when that source is not available, so it is never guessed.
    const groupDebtCents =
      pendingDebts.isError || pendingDebts.isLoading
        ? null
        : pendingDebts.debts.filter((d) => d.direction === 'owe').reduce((sum, d) => sum + d.amountCents, 0)
    return {
      totalCents,
      methodCount: active.length,
      top,
      ...balanceBreakdown(accounts.data ?? []),
      ...balanceLines(accounts.data ?? []),
      groupDebtCents,
    }
  }, [accounts.data, pendingDebts.debts, pendingDebts.isError, pendingDebts.isLoading])
  // What I owe, group by group (the same pending debts as "Deudas pendientes"); empty while they load or fail.
  const groupDebts = useMemo(() => {
    if (pendingDebts.isError || pendingDebts.isLoading) return []
    const byGroup = new Map<string, GroupDebt>()
    for (const d of pendingDebts.debts) {
      if (d.direction !== 'owe') continue
      const known = byGroup.get(d.groupId)
      byGroup.set(d.groupId, {
        groupId: d.groupId,
        groupName: d.groupName,
        cents: (known?.cents ?? 0) + d.amountCents,
      })
    }
    return [...byGroup.values()]
  }, [pendingDebts.debts, pendingDebts.isError, pendingDebts.isLoading])
  const movements = useMemo(
    () =>
      buildRecentMovements({
        transactions: transactions.data ?? [],
        categoriesById: indexCategories(categories.data ?? []),
        accountNamesById: new Map((accounts.data ?? []).map((a) => [a.id, a.name])),
        groupNamesById: new Map((groups.data ?? []).map((g) => [g.id, g.name])),
        limit: RECENT_LIMIT,
      }),
    [transactions.data, categories.data, accounts.data, groups.data],
  )

  // What the swipe on a row can do comes from the real transaction, with the same rules as Actividad.
  const movementActions = useMemo<MovementActions>(() => {
    const byId = new Map((transactions.data ?? []).map((t) => [t.id, t]))
    const find = (m: RecentMovement) => byId.get(m.id)
    const categoryById = new Map((categories.data ?? []).map((c) => [c.id, c]))
    const accountNameById = new Map((accounts.data ?? []).map((a) => [a.id, a.name]))
    const groupNameById = new Map((groups.data ?? []).map((g) => [g.id, g.name]))
    return {
      canEdit: (m) => {
        const t = find(m)
        return Boolean(t && (t.kind === 'expense' || t.kind === 'income') && !t.installmentPlanId)
      },
      // Savings movements are managed only from Ahorros y metas. Group records (expense, payment, collection) are changed from the group, where their rules and permissions live.
      canVoid: (m) =>
        Boolean(find(m)) &&
        m.kind !== 'opening_in' &&
        !groupKindLabel(m.kind) &&
        !isSavingsMove(m.kind),
      isInstallment: (m) => Boolean(find(m)?.installmentPlanId),
      onEdit: (m) => {
        const t = find(m)
        if (t) openEdit(t)
      },
      canOpen: (m) => Boolean(find(m)),
      renderDetail: (m, api) => {
        const t = find(m)
        if (!t) return null
        return (
          <MovementSummarySheet
            transaction={t}
            category={t.categoryId ? categoryById.get(t.categoryId) : undefined}
            accountName={t.accountId ? accountNameById.get(t.accountId) : undefined}
            groupName={t.groupId ? (groupNameById.get(t.groupId) ?? null) : null}
            onClose={api.onClose}
            onEdit={() => {
              api.onClose()
              openEdit(t)
            }}
            onDelete={api.onDelete}
          />
        )
      },
      onVoid: async (m) => {
        const t = find(m)
        try {
          if (t?.installmentPlanId) await voidPlan.mutateAsync(t.installmentPlanId)
          else await voidTransaction.mutateAsync(m.id)
        } catch (e) {
          throw new Error(toUserMessage(e))
        }
        toast.show(t?.installmentPlanId ? 'Compra en cuotas anulada' : 'Movimiento anulado')
      },
    }
  }, [
    transactions.data,
    categories.data,
    accounts.data,
    groups.data,
    openEdit,
    voidPlan,
    voidTransaction,
    toast,
  ])

  if (summary.isLoading) return <HomeSkeleton />
  if (summary.isError || !summary.data) {
    return (
      <EmptyState
        className="pt-24"
        mascotUrl={mascotAlert}
        title="No pudimos cargar tu resumen"
        description="Revisá tu conexión y probá de nuevo."
        action={<Button onClick={() => void summary.refetch()}>Reintentar</Button>}
      />
    )
  }

  return (
    <>
      <HomeScreen
        summary={summary.data}
        previousSummary={previousSummary.data}
        // While the full history loads, the month's own latest movements stand in.
        movements={transactions.data ? movements : undefined}
        name={profile?.display_name?.trim().split(/\s+/)[0] || null}
        movementActions={movementActions}
        balance={balance}
        groupDebts={groupDebts}
        changes={transactions.data}
        userId={user?.id ?? null}
        walletFxPrompt={<WalletFxPrompts />}
        walletPendingPrompt={<WalletPendingPrompts />}
      />
    </>
  )
}
