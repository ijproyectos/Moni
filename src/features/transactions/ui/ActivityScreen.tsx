import {
  ArrowLeftRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pencil,
  PiggyBank,
  Scale,
  Search,
  Trash2,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import mascotAnalyst from '@/assets/mascot/expresion_analista.svg'
import type { Category } from '@/features/categories/domain/category'
import { formatLongDay, formatMonthYear, formatRelativeDay, monthNameOf } from '@/shared/lib/dates'
import { convertArsCents } from '@/shared/lib/exchangeRates'
import { formatMoney } from '@/shared/lib/money'
import { argentinaTodayIso, monthStart, todayIso, type IsoDate } from '@/shared/lib/month'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { getCategoryIcon } from '@/shared/ui/categoryIcons'
import { cn } from '@/shared/ui/cn'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { useDisplayCurrency } from '@/shared/ui/displayCurrencyContext'
import { EmptyState } from '@/shared/ui/EmptyState'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { Kicker } from '@/shared/ui/Kicker'
import { MovementAvatar } from '@/shared/ui/MovementAvatar'
import type { BrandId } from '@/shared/lib/merchantBrands'
import { useMpImportedIds } from '@/features/mpImport/api/useMpImport'
import { SegmentedControl } from '@/shared/ui/SegmentedControl'
import { SwipeRow } from '@/shared/ui/SwipeRow'
import {
  countEntries,
  type ActivityDay,
  type ActivityEntry,
  type CategoryGroup,
} from '../domain/activity'
import type { ActivityPeriod } from '../domain/activityPeriod'
import type { ActivityView } from '../domain/activityView'
import type { MonthComparison } from '../domain/monthComparison'
import {
  addsToBalance,
  canShowMpAvatar,
  movementBrand,
  groupKindLabel,
  isAdjustment,
  isOpening,
  isSavingsMove,
  isSavingsFunded,
  isConfirmable,
  isScheduled,
  type EntryKind,
  type Transaction,
} from '../domain/transaction'
import type { CalendarDayTotal } from '../domain/transactionQueries'
import { ActivityCalendar, ActivityWeekStrip } from './ActivityCalendar'
import { MovementDetail } from './MovementDetail'

type KindFilter = 'all' | EntryKind

interface ActivityScreenProps {
  month: IsoDate
  /** The comparison and the list are about `month` (calendar view, or the "Por mes" filter); otherwise everything. */
  monthScoped: boolean
  period: ActivityPeriod
  onPeriodChange: (period: ActivityPeriod) => void
  canGoNext: boolean
  onPrevMonth: () => void
  onNextMonth: () => void
  search: string
  onSearchChange: (value: string) => void
  kind: KindFilter
  onKindChange: (kind: KindFilter) => void
  categories: readonly Category[]
  categoriesById: ReadonlyMap<string, Category>
  accountNamesById: ReadonlyMap<string, string>
  /** Names of the groups, to tell where a group expense or payment belongs. */
  groupNamesById?: ReadonlyMap<string, string>
  /** Names of the personal trips, to say which trip an expense belongs to. */
  tripNamesById?: ReadonlyMap<string, string>
  /** A push about a registered payment opens this movement's detail (?mov=<id>). */
  openTransactionId?: string | null
  categoryId: string | null
  onCategoryChange: (id: string | null) => void
  /** Selected trip filter and the trips that can be picked (the ones with expenses linked to them). */
  tripId?: string | null
  tripOptions?: readonly { id: string; name: string }[]
  onTripChange?: (id: string | null) => void
  /** Selected group filter and the groups that can be picked (the ones with expenses of mine). */
  groupId?: string | null
  groupOptions?: readonly { id: string; name: string }[]
  onGroupChange?: (id: string | null) => void
  selectedDay: IsoDate | null
  onSelectDay: (day: IsoDate | null) => void
  calendarDays: readonly CalendarDayTotal[]
  /** This month against the previous one up to the same day. */
  comparison: MonthComparison
  /** Every movement: the detail derives its "dato de Moni" from it. */
  transactions: readonly Transaction[]
  days: readonly ActivityDay[]
  /** Same movements as `days`, grouped by category ("list" view). */
  groups: readonly CategoryGroup[]
  view: ActivityView
  onViewChange: (view: ActivityView) => void
  /** True when there are no movements at all (distinct from "filters match nothing"). */
  noMovements: boolean
  onEdit: (transaction: Transaction) => void
  /** Opens the confirmation of a due scheduled installment. Without it the rows offer no "Confirmar". */
  onConfirmInstallment?: (transaction: Transaction) => void
  /** Voids a movement or transfer; rejects with a user-safe message on failure. */
  onVoid: (entry: ActivityEntry) => Promise<void>
}

const KIND_OPTIONS = [
  { value: 'all', label: 'Todo' },
  { value: 'expense', label: 'Gastos' },
  { value: 'income', label: 'Ingresos' },
] as const

function countLabel(kind: KindFilter, count: number): string {
  const one = count === 1
  if (kind === 'expense') return one ? 'gasto' : 'gastos'
  if (kind === 'income') return one ? 'ingreso' : 'ingresos'
  return one ? 'movimiento' : 'movimientos'
}

function shortMonth(month: IsoDate): string {
  return monthNameOf(month).slice(0, 3)
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const ROUND_BUTTON = cn(
  'flex size-11 items-center justify-center rounded-full bg-card text-ink',
  FOCUS_RING,
)
const SMALL_PILL = cn('rounded-full px-3 py-1 text-[12px] font-medium', FOCUS_RING)

/** "−13% · gastás menos": tone and words follow the kind (spending less is good, earning less is not). */
function changeChip(c: MonthComparison): { text: string; className: string } | null {
  if (c.deltaPct === null) return null
  const sign = c.deltaPct > 0 ? '+' : c.deltaPct < 0 ? '−' : ''
  const pct = `${sign}${Math.abs(c.deltaPct)}%`
  const expense = c.kind === 'expense'
  if (c.deltaPct === 0)
    return { text: '0% · igual que el mes pasado', className: 'bg-ok-bg text-ok-ink' }
  const more = c.deltaPct > 0
  const good = expense ? !more : more
  const words = expense
    ? more
      ? 'gastás más'
      : 'gastás menos'
    : more
      ? 'ingresás más'
      : 'ingresás menos'
  return {
    text: `${pct} · ${words}`,
    className: good ? 'bg-ok-bg text-ok-ink' : 'bg-warn-bg text-warn-ink',
  }
}

function ComparisonCard({
  comparison,
  categoryName,
}: {
  comparison: MonthComparison
  /** Set when a category filter is on: the card then compares only that category. */
  categoryName?: string
}) {
  const chip = changeChip(comparison)
  const largest = Math.max(comparison.currentCents, comparison.previousCents, 1)
  const inProgress = comparison.currentMonth === monthStart(todayIso())
  const label = comparison.kind === 'income' ? 'Ingresos' : 'Gastos'
  const emptyCategory =
    categoryName !== undefined && comparison.currentCents === 0 && comparison.previousCents === 0
  const title = categoryName ? `${label} · ${categoryName}` : label
  const widthOf = (cents: number) => `${(cents / largest) * 87}%`
  return (
    <section
      aria-label={`${title}: ${shortMonth(comparison.currentMonth)} contra ${shortMonth(comparison.previousMonth)}`}
      className="flex flex-col gap-2.5 rounded-[26px] bg-card px-4 py-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <Kicker as="h2" className="font-medium">
          {`${title} · ${shortMonth(comparison.currentMonth)} vs ${shortMonth(comparison.previousMonth)}`}
        </Kicker>
        {chip && (
          <span
            className={cn(
              'whitespace-nowrap rounded-full px-[9px] py-[3px] text-[12px] font-semibold',
              chip.className,
            )}
          >
            {chip.text}
          </span>
        )}
      </div>
      {emptyCategory ? (
        <p className="text-[13px] text-text-muted">
          {comparison.kind === 'income'
            ? 'Sin ingresos en esta categoría'
            : 'Sin gastos en esta categoría'}
        </p>
      ) : (
        <div className="grid grid-cols-[34px_1fr_auto] items-center gap-x-2.5 gap-y-2.5 text-[13px]">
          <span className="text-text-muted">
            {capitalized(shortMonth(comparison.currentMonth))}
          </span>
          <div className="h-3 overflow-hidden rounded-full bg-line">
            <span
              aria-hidden="true"
              className="block h-full rounded-full bg-mint"
              style={{ width: widthOf(comparison.currentCents) }}
            />
          </div>
          <AmountDisplay cents={comparison.currentCents} className="font-semibold" />
          <span className="text-text-muted">
            {capitalized(shortMonth(comparison.previousMonth))}
          </span>
          <div className="h-3 overflow-hidden rounded-full bg-line">
            <span
              aria-hidden="true"
              className="block h-full rounded-full bg-mint-soft"
              style={{ width: widthOf(comparison.previousCents) }}
            />
          </div>
          <AmountDisplay cents={comparison.previousCents} className="font-medium text-text-muted" />
        </div>
      )}
      {!emptyCategory && (
        <p className="text-[12px] text-text-muted">
          {comparison.includesGroupShare
            ? comparison.groupShareCents
              ? `Incluye ${formatMoney(comparison.groupShareCents, 'ARS')} de tu parte en gastos grupales, que no figuran en la lista. `
              : 'Incluye tu parte del gasto grupal. '
            : ''}
          {inProgress ? 'Comparado al mismo día del mes' : 'Comparado con el mes completo anterior'}
        </p>
      )}
      {!emptyCategory && comparison.kind === 'expense' && (comparison.savedCents ?? 0) > 0 && (
        <p className="flex items-center justify-between gap-2 border-t border-line pt-2 text-[13px] font-semibold">
          <span>{inProgress ? 'Ahorrado este mes' : 'Ahorrado en el mes'}</span>
          <AmountDisplay cents={comparison.savedCents ?? 0} />
        </p>
      )}
    </section>
  )
}

export function ActivityScreen(props: ActivityScreenProps) {
  const { days, categoriesById, accountNamesById, kind, categories } = props
  const [pendingVoid, setPendingVoid] = useState<ActivityEntry | null>(null)
  const [isVoiding, setIsVoiding] = useState(false)
  const [voidError, setVoidError] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [detail, setDetail] = useState<Transaction | null>(null)
  // Opens the movement a push pointed at, once (the list may still be loading when the page opens).
  const openedFromLink = useRef<string | null>(null)
  const { openTransactionId, transactions: allTransactions } = props
  useEffect(() => {
    if (!openTransactionId || openedFromLink.current === openTransactionId) return
    const found = allTransactions.find((t) => t.id === openTransactionId)
    if (!found) return
    openedFromLink.current = openTransactionId
    setDetail(found)
  }, [openTransactionId, allTransactions])
  const { currency: displayCurrency, rates } = useDisplayCurrency()
  const today = todayIso()
  const count = countEntries(days)
  const chipCategories = kind === 'all' ? categories : categories.filter((c) => c.kind === kind)
  const tripOptions = props.tripOptions ?? []
  const groupOptions = props.groupOptions ?? []
  const calendarView = props.view === 'calendar'
  const groupedView = props.view === 'list'
  // The day grid belongs to the calendar view; it opens from "Ver el mes completo".
  const gridOpen = calendarView && props.monthScoped && expanded
  const searching = searchOpen || props.search !== ''

  /** Switching to the calendar also unfolds the month grid; leaving it folds it. */
  function changeView(next: ActivityView) {
    props.onViewChange(next)
    setExpanded(next === 'calendar')
  }

  function changeKind(next: KindFilter) {
    props.onKindChange(next)
    props.onCategoryChange(null)
    if (next === 'income') {
      props.onTripChange?.(null)
      props.onGroupChange?.(null)
    }
  }

  async function confirmVoid() {
    if (!pendingVoid) return
    setIsVoiding(true)
    setVoidError(null)
    try {
      await props.onVoid(pendingVoid)
      setPendingVoid(null)
      setDetail(null)
    } catch (e) {
      setVoidError(e instanceof Error ? e.message : 'No pudimos anular el movimiento.')
    } finally {
      setIsVoiding(false)
    }
  }

  function renderEntry(entry: ActivityEntry, withDay: boolean) {
    return (
      <li key={`${entry.type}-${entry.id}`}>
        {entry.type === 'transaction' ? (
          <TransactionRow
            transaction={entry.transaction}
            category={
              entry.transaction.categoryId
                ? categoriesById.get(entry.transaction.categoryId)
                : undefined
            }
            accountName={
              entry.transaction.accountId
                ? accountNamesById.get(entry.transaction.accountId)
                : undefined
            }
            groupName={groupNameOf(entry.transaction, props.groupNamesById)}
            tripName={
              entry.transaction.tripId
                ? (props.tripNamesById?.get(entry.transaction.tripId) ?? null)
                : null
            }
            today={today}
            withDay={withDay}
            onOpen={() => setDetail(entry.transaction)}
            onEdit={() => props.onEdit(entry.transaction)}
            onConfirm={
              props.onConfirmInstallment
                ? () => props.onConfirmInstallment?.(entry.transaction)
                : undefined
            }
            onDelete={() => setPendingVoid(entry)}
          />
        ) : (
          <SwipeRow
            surfaceClassName="bg-card"
            leadingAction={undefined}
            actions={[
              {
                label: 'Eliminar',
                tone: 'danger',
                icon: <Trash2 className="size-5" strokeWidth={2.2} />,
                ariaLabel: 'Eliminar transferencia',
                onPress: () => setPendingVoid(entry),
              },
            ]}
          >
            <RowFace
              icon={<ArrowLeftRight aria-hidden="true" className="size-[17px]" strokeWidth={1.9} />}
              title={entry.transfer.note?.trim() || 'Transferencia'}
              subtitle={`${withDay ? `${formatRelativeDay(entry.occurredOn, today)} · ` : ''}${accountNamesById.get(entry.transfer.fromAccountId) ?? 'Cuenta'} → ${accountNamesById.get(entry.transfer.toAccountId) ?? 'Cuenta'}`}
              amount={<AmountDisplay cents={entry.transfer.amountCents} className="text-ink" />}
            />
          </SwipeRow>
        )}
      </li>
    )
  }

  const detailCategory = detail?.categoryId ? categoriesById.get(detail.categoryId) : undefined

  return (
    <section className="flex flex-col gap-3 px-[18px] pb-4 pt-1">
      <header className="grid grid-cols-[44px_1fr_44px] items-center">
        <button
          type="button"
          aria-label="Buscar"
          aria-expanded={searching}
          onClick={() => setSearchOpen((open) => !open)}
          className={ROUND_BUTTON}
        >
          <Search aria-hidden="true" className="size-5" strokeWidth={2} />
        </button>
        <div className="min-w-0 text-center">
          <h1 className="font-display text-[20px] font-semibold leading-tight tracking-[-0.02em]">
            Movimientos
          </h1>
          <div className="flex items-center justify-center">
            {props.monthScoped && !gridOpen && (
              <button
                type="button"
                onClick={props.onPrevMonth}
                aria-label="Mes anterior"
                className={cn(
                  'flex size-6 items-center justify-center rounded-full text-text-muted',
                  FOCUS_RING,
                )}
              >
                <ChevronLeft aria-hidden="true" className="size-4" strokeWidth={2} />
              </button>
            )}
            <p className="text-[12.5px] text-text-muted">
              {props.monthScoped ? formatMonthYear(props.month) : 'Todo el historial'}
            </p>
            {props.monthScoped && !gridOpen && (
              <button
                type="button"
                onClick={props.onNextMonth}
                disabled={!props.canGoNext}
                aria-label="Mes siguiente"
                className={cn(
                  'flex size-6 items-center justify-center rounded-full text-text-muted disabled:opacity-40',
                  FOCUS_RING,
                )}
              >
                <ChevronRight aria-hidden="true" className="size-4" strokeWidth={2} />
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          aria-label={calendarView ? 'Ver como lista' : 'Ver calendario'}
          onClick={() => changeView(calendarView ? 'days' : 'calendar')}
          className={ROUND_BUTTON}
        >
          <CalendarDays aria-hidden="true" className="size-5" strokeWidth={2} />
        </button>
      </header>

      {searching && (
        <label className="relative block">
          <span className="sr-only">Buscar por nombre o categoría</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-text-muted"
            strokeWidth={2}
          />
          <input
            type="search"
            value={props.search}
            onChange={(e) => props.onSearchChange(e.target.value)}
            placeholder="Buscar por nombre o categoría…"
            className={cn(
              'h-12 w-full rounded-full border border-line bg-card pl-12 pr-4 text-[16px] text-ink placeholder:text-placeholder',
              FOCUS_RING,
            )}
          />
        </label>
      )}

      <SegmentedControl
        variant="menta"
        label="Gastos e ingresos"
        options={KIND_OPTIONS}
        value={kind}
        onChange={changeKind}
      />

      <ComparisonCard
        comparison={props.comparison}
        categoryName={
          props.categoryId ? props.categoriesById.get(props.categoryId)?.name : undefined
        }
      />

      {chipCategories.length > 0 && (
        <div
          role="group"
          aria-label="Filtrar por categoría"
          className="no-scrollbar -mr-[18px] flex shrink-0 gap-2 overflow-x-auto pr-[18px]"
        >
          <FilterChip
            selected={props.categoryId === null && !props.tripId && !props.groupId}
            onClick={() => {
              props.onCategoryChange(null)
              props.onTripChange?.(null)
              props.onGroupChange?.(null)
            }}
          >
            Todas
          </FilterChip>
          {chipCategories.map((c) => (
            <FilterChip
              key={c.id}
              selected={props.categoryId === c.id}
              onClick={() => props.onCategoryChange(props.categoryId === c.id ? null : c.id)}
            >
              {c.name}
            </FilterChip>
          ))}
        </div>
      )}

      {tripOptions.length > 0 && props.onTripChange && (
        <div
          role="group"
          aria-label="Filtrar por viaje"
          className="no-scrollbar -mr-[18px] flex shrink-0 gap-2 overflow-x-auto pr-[18px]"
        >
          <span className="shrink-0 self-center text-[12px] font-extrabold uppercase tracking-[0.08em] text-text-muted">Viajes</span>
          {tripOptions.map((t) => (
            <FilterChip
              key={t.id}
              selected={props.tripId === t.id}
              onClick={() => props.onTripChange?.(props.tripId === t.id ? null : t.id)}
            >
              {t.name}
            </FilterChip>
          ))}
        </div>
      )}

      {groupOptions.length > 0 && props.onGroupChange && (
        <div
          role="group"
          aria-label="Filtrar por grupo"
          className="no-scrollbar -mr-[18px] flex shrink-0 gap-2 overflow-x-auto pr-[18px]"
        >
          <span className="shrink-0 self-center text-[12px] font-extrabold uppercase tracking-[0.08em] text-text-muted">Grupos</span>
          {groupOptions.map((g) => (
            <FilterChip
              key={g.id}
              selected={props.groupId === g.id}
              onClick={() => props.onGroupChange?.(props.groupId === g.id ? null : g.id)}
            >
              {g.name}
            </FilterChip>
          ))}
        </div>
      )}

      {gridOpen ? (
        <ActivityCalendar
          month={props.month}
          days={props.calendarDays}
          selectedDay={props.selectedDay}
          canGoNext={props.canGoNext}
          onPrev={props.onPrevMonth}
          onNext={props.onNextMonth}
          onSelectDay={props.onSelectDay}
          kind={kind}
        />
      ) : (
        calendarView &&
        props.monthScoped && (
          <ActivityWeekStrip
            days={props.calendarDays}
            selectedDay={props.selectedDay}
            kind={kind}
            onSelectDay={props.onSelectDay}
          />
        )
      )}
      {calendarView && props.monthScoped && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className={cn(
            'flex min-h-11 items-center gap-2 self-start text-[14px] font-semibold text-text-muted',
            FOCUS_RING,
          )}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 transition-transform motion-reduce:transition-none',
              expanded && 'rotate-180',
            )}
            strokeWidth={3}
          />
          {expanded ? 'Ocultar el calendario' : 'Ver el mes completo'}
        </button>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] text-text-muted">{`${count} ${countLabel(kind, count)}`}</p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={props.period === 'month'}
            onClick={() => props.onPeriodChange(props.period === 'month' ? 'all' : 'month')}
            className={cn(
              SMALL_PILL,
              props.period === 'month' ? 'bg-mint-soft text-mint-ink' : 'bg-card text-text-muted',
            )}
          >
            Por mes
          </button>
          <button
            type="button"
            aria-pressed={groupedView}
            onClick={() => changeView(groupedView ? 'days' : 'list')}
            className={cn(
              SMALL_PILL,
              groupedView ? 'bg-mint-soft text-mint-ink' : 'bg-card text-text-muted',
            )}
          >
            {groupedView ? 'Ver por día' : 'Agrupar por categoría'}
          </button>
        </div>
      </div>

      {count === 0 ? (
        <EmptyState
          mascotUrl={mascotAnalyst}
          title={props.noMovements ? 'Todavía no hay movimientos' : 'No encontramos movimientos'}
          description={
            props.noMovements
              ? 'Cuando cargues gastos o ingresos, los ves acá.'
              : 'Probá con otra búsqueda o sacá algún filtro.'
          }
        />
      ) : (
        <div className="rounded-[26px] bg-card px-4 py-0.5">
          {groupedView
            ? props.groups.map((group) => (
                <section key={group.key} aria-label={group.label}>
                  <div className="flex items-center gap-2 pb-0.5 pt-2.5">
                    <h2 className="min-w-0 flex-1 truncate text-[12px] font-semibold uppercase tracking-[0.08em] text-text-muted">
                      {group.label}
                    </h2>
                    <span className="text-[12px] text-text-muted">
                      {`${group.count} ${group.count === 1 ? 'movimiento' : 'movimientos'}`}
                    </span>
                    <AmountDisplay
                      cents={group.direction === 'out' ? -group.totalCents : group.totalCents}
                      signed={group.direction !== 'neutral'}
                      className={cn(
                        'text-[12px] font-semibold',
                        group.direction === 'in' ? 'text-income' : 'text-ink',
                      )}
                    />
                  </div>
                  <ul className="divide-y divide-line">
                    {group.entries.map((entry) => renderEntry(entry, true))}
                  </ul>
                </section>
              ))
            : days.map((day) => (
                <section key={day.date} aria-label={formatLongDay(day.date)}>
                  <div className="flex items-baseline justify-between gap-2 pb-0.5 pt-2.5">
                    <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-text-muted">
                      {day.date === today || formatRelativeDay(day.date, today) === 'Ayer'
                        ? formatRelativeDay(day.date, today)
                        : formatLongDay(day.date)}
                    </h2>
                    {day.scheduledCents > 0 && !day.entries.some((e) => isExecuted(e)) && (
                      <span className="text-[12px] font-semibold text-text-muted">
                        Programado{' '}
                        {(() => {
                          const converted =
                            displayCurrency !== 'ARS' && rates
                              ? convertArsCents(-day.scheduledCents, displayCurrency, rates)
                              : null
                          return formatMoney(
                            converted ?? -day.scheduledCents,
                            converted !== null ? displayCurrency : 'ARS',
                          )
                        })()}
                      </span>
                    )}
                  </div>
                  <ul className="divide-y divide-line">
                    {day.entries.map((entry) => renderEntry(entry, false))}
                  </ul>
                </section>
              ))}
        </div>
      )}

      {count > 0 && (
        <p className="text-center text-[12px] text-text-muted">
          Deslizá un movimiento a la derecha para anularlo o a la izquierda para editarlo.
        </p>
      )}

      {detail && (
        <MovementDetail
          transaction={detail}
          category={detailCategory}
          accountName={detail.accountId ? accountNamesById.get(detail.accountId) : undefined}
          history={props.transactions}
          onClose={() => setDetail(null)}
          onEdit={() => {
            const target = detail
            setDetail(null)
            props.onEdit(target)
          }}
          onConfirm={
            props.onConfirmInstallment
              ? () => {
                  const target = detail
                  setDetail(null)
                  props.onConfirmInstallment?.(target)
                }
              : undefined
          }
          onDelete={() =>
            setPendingVoid({
              type: 'transaction',
              id: detail.id,
              occurredOn: detail.occurredOn,
              transaction: detail,
            })
          }
        />
      )}

      {pendingVoid && (
        <ConfirmDialog
          title={
            pendingVoid.type === 'transfer'
              ? '¿Eliminar esta transferencia?'
              : pendingVoid.transaction.installmentPlanId
                ? '¿Eliminar la compra en cuotas?'
                : '¿Eliminar este movimiento?'
          }
          message={
            voidError ??
            (pendingVoid.type === 'transaction' && pendingVoid.transaction.installmentPlanId
              ? 'Se anulan todas las cuotas de esta compra, también las que todavía no llegaron, y baja tu deuda. Esta acción no se puede deshacer.'
              : 'Lo sacamos de tus balances y totales. Esta acción no se puede deshacer.')
          }
          confirmLabel="Eliminar"
          isBusy={isVoiding}
          onConfirm={() => void confirmVoid()}
          onCancel={() => {
            setPendingVoid(null)
            setVoidError(null)
          }}
        />
      )}
    </section>
  )
}

function FilterChip({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: string
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'shrink-0 whitespace-nowrap rounded-full px-3.5 py-[7px] text-[13.5px] font-medium',
        FOCUS_RING,
        selected ? 'bg-ink text-canvas' : 'bg-card text-ink',
      )}
    >
      {children}
    </button>
  )
}

/** The face of a row: 38px icon circle, name with its detail line, amount. */
function RowFace({
  icon,
  fromMp = false,
  brand = null,
  title,
  subtitle,
  amount,
}: {
  icon: ReactNode
  /** Imported from Mercado Pago: its logo replaces the category icon. */
  fromMp?: boolean
  /** Well-known brand of the movement: its logo replaces the category icon (with a Mercado Pago badge when imported). */
  brand?: BrandId | null
  title: string
  subtitle: string
  amount: ReactNode
}) {
  return (
    <span className="grid grid-cols-[38px_1fr_auto] items-center gap-3 py-2 text-left">
      <MovementAvatar
        brand={brand}
        fromMp={fromMp}
        className="size-[38px] rounded-full"
        fallback={
          <span
            aria-hidden="true"
            className="flex size-[38px] shrink-0 items-center justify-center rounded-full bg-sand text-ink"
          >
            {icon}
          </span>
        }
      />
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-medium">{title}</span>
        <span className="block truncate text-[12px] text-text-muted">{subtitle}</span>
      </span>
      <span className="whitespace-nowrap text-[15px] font-medium">{amount}</span>
    </span>
  )
}

/** Name of the group a movement belongs to ("Grupo" when it is not in the list any more). */
function groupNameOf(
  transaction: Transaction,
  names: ReadonlyMap<string, string> | undefined,
): string | null {
  if (!transaction.groupId) return null
  return names?.get(transaction.groupId) ?? 'Grupo'
}

function TransactionRow({
  transaction,
  category,
  accountName,
  groupName,
  tripName,
  today,
  withDay,
  onOpen,
  onEdit,
  onConfirm,
  onDelete,
}: {
  transaction: Transaction
  category: Category | undefined
  accountName: string | undefined
  groupName: string | null
  /** The trip it belongs to, when it is a trip expense. */
  tripName?: string | null
  today: IsoDate
  withDay: boolean
  onOpen: () => void
  onEdit: () => void
  /** Confirms a due scheduled installment; absent when the screen cannot confirm. */
  onConfirm?: () => void
  onDelete: () => void
}) {
  const isIncome = addsToBalance(transaction.kind)
  const opening = isOpening(transaction.kind)
  // Adjustments and the starting balance move the balance only; they have no category.
  const adjustment = isAdjustment(transaction.kind) || opening
  const categoryName = opening
    ? 'Saldo inicial'
    : adjustment
      ? 'Ajuste de saldo'
      : isSavingsMove(transaction.kind)
        ? (groupKindLabel(transaction.kind) ?? 'Ahorro')
        : (category?.name ?? 'Sin categoría')
  // Only expenses and incomes can be edited; an adjustment is undone by voiding it.
  const editable =
    (transaction.kind === 'expense' || transaction.kind === 'income') &&
    transaction.installmentPlanId === null &&
    // Paid straight from savings: it has no account to edit, so only its name can change (or it is removed and the savings come back).
    (transaction.accountId !== null || isSavingsFunded(transaction))
  const savingsFunded = isSavingsFunded(transaction)
  const scheduled = isScheduled(transaction)
  // "Due" is decided by the server with Argentina's date, not the device's.
  const confirmable = isConfirmable(transaction, argentinaTodayIso())
  const installment =
    transaction.installmentNumber !== null && transaction.installmentsTotal !== null
      ? `cuota ${transaction.installmentNumber}/${transaction.installmentsTotal}`
      : null
  const groupLabel = groupKindLabel(transaction.kind)
  const name = transaction.note?.trim() || (groupLabel ?? categoryName)
  const savingsMove = isSavingsMove(transaction.kind)
  const fromMp = useMpImportedIds().has(transaction.id) && canShowMpAvatar(transaction.kind)
  const brand = movementBrand(transaction.kind, transaction.note)
  const Icon = adjustment ? Scale : savingsMove ? PiggyBank : getCategoryIcon(category?.icon)
  const day = formatRelativeDay(transaction.occurredOn, today)
  // The category goes in the detail line only when the title is something else (the note).
  // Group movements say what they are (gasto, pago o cobro de deuda), the group and the account used.
  const place =
    (groupLabel
      ? [groupLabel, groupName, accountName]
      : [
          name !== categoryName ? categoryName : null,
          tripName ? `Viaje · ${tripName}` : null,
          transaction.funding === 'savings' ? 'Ahorros' : null,
          accountName,
        ]
    )
      .filter(Boolean)
      .join(' · ') || day
  // A scheduled installment is not spent yet: "por confirmar" once its statement closed, "programada" before that.
  const subtitle = scheduled
    ? `${installment ? `${capitalized(installment)} · ` : ''}${confirmable ? 'por confirmar' : 'programada'} · cierra el ${day} · ${categoryName}`
    : withDay && place !== day
      ? `${day} · ${place}`
      : place
  return (
    <SwipeRow
      surfaceClassName="bg-card"
      onPress={onOpen}
      pressLabel={`Ver detalle de ${name}`}
      // Swiping right edits; swiping left deletes (always after a confirmation). Both are real buttons too.
      // The starting balance is fixed history: a wrong balance is fixed with "Ajustar saldo".
      leadingAction={
        confirmable && onConfirm
          ? {
              label: 'Confirmar',
              tone: 'primary',
              icon: <Check className="size-5" strokeWidth={2.2} />,
              ariaLabel: `Confirmar ${name}${installment ? ` ${installment}` : ''}`,
              onPress: onConfirm,
            }
          : editable
          ? {
              label: savingsFunded ? 'Nombre' : 'Editar',
              tone: 'primary',
              icon: <Pencil className="size-5" strokeWidth={2.2} />,
              ariaLabel: savingsFunded ? `Cambiar nombre de ${name}` : `Editar ${name}`,
              onPress: onEdit,
            }
          : undefined
      }
      actions={
        // Savings movements are managed only from Ahorros y metas: no swipe to void here.
        opening || savingsMove
          ? []
          : [
              {
                label: 'Eliminar',
                tone: 'danger',
                icon: <Trash2 className="size-5" strokeWidth={2.2} />,
                ariaLabel: `Eliminar ${name}`,
                onPress: onDelete,
              },
            ]
      }
    >
      <RowFace
        fromMp={fromMp}
        brand={brand}
        icon={<Icon aria-hidden="true" className="size-[17px]" strokeWidth={1.9} />}
        title={installment && !scheduled ? `${name} · ${installment}` : name}
        subtitle={subtitle}
        amount={
          <AmountDisplay
            cents={isIncome ? transaction.amountCents : -transaction.amountCents}
            signed
            className={cn(
              scheduled ? 'text-text-muted' : isIncome && !adjustment && transaction.kind !== 'savings_in' ? 'text-income' : 'text-ink',
            )}
          />
        }
      />
    </SwipeRow>
  )
}

function isExecuted(entry: ActivityEntry): boolean {
  return entry.type === 'transfer' || !isScheduled(entry.transaction)
}
