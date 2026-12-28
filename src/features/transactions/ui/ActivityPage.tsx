import { useSearchParams } from 'react-router'
import { useMemo, useState } from 'react'
import mascotAlert from '@/assets/mascot/expresion_atento.svg'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { useMyGroups } from '@/features/groups/api/useGroups'
import { useMonthSummary } from '@/features/dashboard/api/useMonthSummary'
import { useTrips } from '@/features/trips/api/useTrips'
import { useVoidInstallmentPlan } from '@/features/cards/api/useCards'
import { ConfirmInstallment, type InstallmentToConfirm } from '@/features/cards/ui/ConfirmInstallment'
import { useCategories } from '@/features/categories/api/useCategories'
import { indexCategories } from '@/features/categories/domain/category'
import { toUserMessage } from '@/shared/lib/errors'
import { monthRange, monthStart, shiftMonth, todayIso, type IsoDate } from '@/shared/lib/month'
import { Button } from '@/shared/ui/Button'
import { EmptyState } from '@/shared/ui/EmptyState'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useToast } from '@/shared/ui/toastContext'
import {
  useTransactions,
  useTransfers,
  useVoidTransaction,
  useVoidTransfer,
} from '../api/useTransactions'
import { buildActivity, groupByCategory, type ActivityEntry } from '../domain/activity'
import type { ActivityPeriod } from '../domain/activityPeriod'
import { loadActivityView, saveActivityView, type ActivityView } from '../domain/activityView'
import type { EntryKind, Transaction } from '../domain/transaction'
import { compareMonths, compareMonthsFromDaily } from '../domain/monthComparison'
import { savedCents } from '../domain/transaction'
import { calendarDayTotals, withDailyExpense } from '../domain/transactionQueries'
import { ActivityScreen } from './ActivityScreen'
import { useMovementSheet } from './movementSheetContext'

/** Open-ended on a `null` bound: no month filter keeps every date. */
function inRange(date: IsoDate, from: IsoDate | null, to: IsoDate | null): boolean {
  return (from === null || date >= from) && (to === null || date <= to)
}

/**
 * Container for Actividad: fetches every movement, owns the filters, delegates rendering. Nothing is hidden by
 * default: the month is just one more filter ("Por mes"), so a new month never makes the history look empty.
 */
export function ActivityPage() {
  const latestMonth = monthStart(todayIso())
  const [month, setMonth] = useState<IsoDate>(latestMonth)
  const [period, setPeriod] = useState<ActivityPeriod>('all')
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<'all' | EntryKind>('all')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [tripId, setTripId] = useState<string | null>(null)
  const [groupId, setGroupId] = useState<string | null>(null)
  const [selectedDay, setSelectedDay] = useState<IsoDate | null>(null)
  const [view, setView] = useState<ActivityView>(loadActivityView)
  const [confirming, setConfirming] = useState<InstallmentToConfirm | null>(null)

  // Scheduled installments are listed (so they can be confirmed) but never counted: see `buildActivity`.
  const transactions = useTransactions({ includeScheduled: true })
  const transfers = useTransfers()
  const categories = useCategories(undefined, { includeArchived: true })
  const accounts = useAccounts({ includeArchived: true })
  const myGroups = useMyGroups()
  const trips = useTrips()
  const [params] = useSearchParams()
  const voidTransaction = useVoidTransaction()
  const voidTransfer = useVoidTransfer()
  const voidPlan = useVoidInstallmentPlan()
  const toast = useToast()
  const { openEdit } = useMovementSheet()

  const categoriesById = useMemo(() => indexCategories(categories.data ?? []), [categories.data])
  const accountNamesById = useMemo(
    () => new Map((accounts.data ?? []).map((a) => [a.id, a.name])),
    [accounts.data],
  )
  const groupNamesById = useMemo(
    () => new Map((myGroups.data ?? []).map((g) => [g.id, g.name])),
    [myGroups.data],
  )
  const tripNamesById = useMemo(() => new Map((trips.data ?? []).map((t) => [t.id, t.name])), [trips.data])
  // One chip per trip with at least one posted expense linked to it (ended trips included; archived ones only while selected).
  const tripFilterOptions = useMemo(() => {
    const linked = new Set<string>()
    for (const tx of transactions.data ?? []) {
      if (tx.tripId && tx.kind === 'expense' && tx.status === 'posted') linked.add(tx.tripId)
    }
    return (trips.data ?? [])
      .filter((t) => linked.has(t.id) && (!t.archivedAt || t.id === tripId))
      .sort((a, b) => (b.startsOn ?? '').localeCompare(a.startsOn ?? ''))
      .map((t) => ({ id: t.id, name: t.name }))
  }, [transactions.data, trips.data, tripId])
  // One chip per group I belong to, so a group can be picked even before I paid anything in it. A group that is no longer in my
  // list (left or archived) only shows while it is selected.
  const groupFilterOptions = useMemo(() => {
    const options = (myGroups.data ?? []).map((g) => ({ id: g.id, name: g.name }))
    if (groupId && !options.some((g) => g.id === groupId)) options.push({ id: groupId, name: groupNamesById.get(groupId) ?? 'Grupo' })
    return options.sort((a, b) => a.name.localeCompare(b.name, 'es'))
  }, [myGroups.data, groupNamesById, groupId])
  // The calendar always shows one month; the summary and the list only narrow to it with the "Por mes" filter.
  const monthScoped = view === 'calendar' || period === 'month'
  const listFrom = period === 'month' ? monthRange(month).from : null
  const listTo = period === 'month' ? monthRange(month).to : null
  const listTransactions = useMemo(
    () => (transactions.data ?? []).filter((tx) => inRange(tx.occurredOn, listFrom, listTo)),
    [transactions.data, listFrom, listTo],
  )
  const listTransfers = useMemo(
    () => (transfers.data ?? []).filter((tr) => inRange(tr.occurredOn, listFrom, listTo)),
    [transfers.data, listFrom, listTo],
  )
  const days = useMemo(
    () =>
      buildActivity({
        transactions: listTransactions,
        transfers: listTransfers,
        // The day filter belongs to the calendar; it is kept (not applied) while in list view.
        filters: { search, kind, categoryId, tripId, groupId, day: view === 'calendar' ? selectedDay : null },
        categoriesById,
        accountNamesById,
      }),
    [
      listTransactions,
      listTransfers,
      search,
      kind,
      categoryId,
      tripId,
      groupId,
      selectedDay,
      view,
      categoriesById,
      accountNamesById,
    ],
  )
  const groups = useMemo(() => groupByCategory(days, categoriesById), [days, categoriesById])
  // The month summaries (same source as Home) also count my share of group expenses; they are not split by category,
  // so with a category filter the personal movements alone are shown.
  const comparisonMonth = monthScoped ? month : latestMonth
  const summary = useMonthSummary(month)
  const comparisonSummary = useMonthSummary(comparisonMonth)
  const previousSummary = useMonthSummary(shiftMonth(comparisonMonth, -1))
  // With a trip filter the month summaries (not split by trip) do not apply: the calendar and the comparison are computed from
  // the personal movements of that trip alone, like a category filter, so they always agree with the list.
  // A group filter works the same way: the summaries count my share of every group, so they are replaced by my expenses of that group.
  const scopedTransactions = useMemo(
    () =>
      (transactions.data ?? []).filter(
        (tx) => (tripId === null || tx.tripId === tripId) && (groupId === null || tx.groupId === groupId),
      ),
    [transactions.data, tripId, groupId],
  )
  const calendarDays = useMemo(() => {
    const personal = calendarDayTotals(scopedTransactions, month, categoryId)
    return categoryId === null && tripId === null && groupId === null && summary.data ? withDailyExpense(personal, summary.data.daily) : personal
  }, [scopedTransactions, month, categoryId, tripId, groupId, summary.data])
  // Spending (or income, when that filter is on) of the month against the previous one up to the same day.
  const comparison = useMemo(() => {
    const saved = savedCents(scopedTransactions.filter((tx) => tx.occurredOn.startsWith(comparisonMonth.slice(0, 7))))
    const withSaved = <T extends object>(c: T): T & { savedCents: number } => ({ ...c, savedCents: saved })
    if (kind !== 'income' && categoryId === null && tripId === null && groupId === null && comparisonSummary.data && previousSummary.data) {
      const fromSummary = compareMonthsFromDaily(
        comparisonSummary.data.daily,
        previousSummary.data.daily,
        comparisonMonth,
        todayIso(),
      )
      // What the list itself adds up to; the rest of the summary figure is my share of group expenses (no row in the list).
      const listed = compareMonths(scopedTransactions, 'expense', comparisonMonth, todayIso(), null)
      return withSaved({ ...fromSummary, groupShareCents: Math.max(0, fromSummary.currentCents - listed.currentCents) })
    }
    return withSaved(
      compareMonths(scopedTransactions, kind === 'income' ? 'income' : 'expense', comparisonMonth, todayIso(), categoryId),
    )
  }, [scopedTransactions, kind, comparisonMonth, categoryId, tripId, groupId, comparisonSummary.data, previousSummary.data])

  function changeView(next: ActivityView) {
    setView(next)
    saveActivityView(next)
  }

  function changeMonth(delta: number) {
    setMonth((m) => shiftMonth(m, delta))
    setSelectedDay(null)
  }

  async function handleVoid(entry: ActivityEntry) {
    try {
      if (entry.type === 'transaction') {
        // An installment is never voided alone: the whole purchase goes, so the plan stays consistent.
        if (entry.transaction.installmentPlanId) {
          await voidPlan.mutateAsync(entry.transaction.installmentPlanId)
        } else await voidTransaction.mutateAsync(entry.id)
      } else await voidTransfer.mutateAsync(entry.id)
    } catch (e) {
      throw new Error(toUserMessage(e))
    }
    toast.show(
      entry.type === 'transfer'
        ? 'Transferencia anulada'
        : entry.transaction.installmentPlanId
          ? 'Compra en cuotas anulada'
          : 'Movimiento anulado',
    )
  }

  if (transactions.isLoading || transfers.isLoading) {
    return (
      <div role="status" aria-label="Cargando actividad" className="flex flex-col gap-4 px-4 pt-12">
        <Skeleton className="h-9 w-1/2" />
        <Skeleton className="h-14 rounded-full" />
        <Skeleton className="h-96" />
        <Skeleton className="h-32" />
      </div>
    )
  }
  if (transactions.isError || transfers.isError) {
    return (
      <EmptyState
        className="pt-24"
        mascotUrl={mascotAlert}
        title="No pudimos cargar tu actividad"
        description="Revisá tu conexión y probá de nuevo."
        action={
          <Button
            onClick={() => {
              void transactions.refetch()
              void transfers.refetch()
            }}
          >
            Reintentar
          </Button>
        }
      />
    )
  }

  function startConfirm(tx: Transaction) {
    if (!tx.installmentNumber) return
    setConfirming({
      transactionId: tx.id,
      description: tx.note?.trim() || 'Compra en cuotas',
      number: tx.installmentNumber,
      count: tx.installmentsTotal,
      amountCents: tx.amountCents,
    })
  }

  return (
    <>
      <ActivityScreen
        month={month}
        monthScoped={monthScoped}
        period={period}
        onPeriodChange={(next) => {
          setPeriod(next)
          setSelectedDay(null)
        }}
        canGoNext={month < latestMonth}
        onPrevMonth={() => changeMonth(-1)}
        onNextMonth={() => changeMonth(1)}
        search={search}
        onSearchChange={setSearch}
        kind={kind}
        onKindChange={(next) => {
          setKind(next)
          // A trip or a group holds expenses only.
          if (next === 'income') {
            setTripId(null)
            setGroupId(null)
          }
        }}
        categories={(categories.data ?? []).filter((c) => c.archivedAt === null)}
        categoriesById={categoriesById}
        accountNamesById={accountNamesById}
        groupNamesById={groupNamesById}
        tripNamesById={tripNamesById}
        openTransactionId={params.get('mov')}
        categoryId={categoryId}
        onCategoryChange={(id) => {
          setCategoryId(id)
          if (id !== null) {
            setTripId(null)
            setGroupId(null)
          }
        }}
        tripId={tripId}
        tripOptions={tripFilterOptions}
        onTripChange={(id) => {
          setTripId(id)
          if (id !== null) {
            setCategoryId(null)
            setGroupId(null)
            if (kind === 'income') setKind('all')
          }
        }}
        groupId={groupId}
        groupOptions={groupFilterOptions}
        onGroupChange={(id) => {
          setGroupId(id)
          if (id !== null) {
            setCategoryId(null)
            setTripId(null)
            if (kind === 'income') setKind('all')
          }
        }}
        selectedDay={selectedDay}
        onSelectDay={setSelectedDay}
        calendarDays={calendarDays}
        comparison={comparison}
        transactions={transactions.data ?? []}
        days={days}
        groups={groups}
        view={view}
        onViewChange={changeView}
        noMovements={(transactions.data ?? []).length === 0 && (transfers.data ?? []).length === 0}
        onEdit={openEdit}
        onConfirmInstallment={startConfirm}
        onVoid={handleVoid}
      />
    {confirming && <ConfirmInstallment target={confirming} onClose={() => setConfirming(null)} />}
    </>
  )
}
