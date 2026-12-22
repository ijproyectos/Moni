import { Pencil, Trash2 } from 'lucide-react'
import { Link } from 'react-router'
import { useState, type ReactNode } from 'react'
import { useMpImportedIds } from '@/features/mpImport/api/useMpImport'
import {
  addsToBalance,
  canShowMpAvatar,
  groupKindLabel,
  isAdjustment,
  isOpening,
  movementBrand,
} from '@/features/transactions/domain/transaction'
import { formatLongDate, formatLongDay, formatRelativeDay } from '@/shared/lib/dates'
import { todayIso } from '@/shared/lib/month'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import type { RecentMovement } from '../domain/monthSummary'
import { groupMovementsByDay } from '../domain/recentMovements'
import { CategoryIconCircle } from '@/shared/ui/IconCircle'
import { MovementAvatar } from '@/shared/ui/MovementAvatar'
import { SwipeRow } from '@/shared/ui/SwipeRow'

/** What can be done with a movement from Inicio; the page decides it from the real transaction. */
export interface MovementActions {
  canEdit: (movement: RecentMovement) => boolean
  canVoid: (movement: RecentMovement) => boolean
  /** The movement is an installment: voiding it cancels the whole purchase. */
  isInstallment: (movement: RecentMovement) => boolean
  onEdit: (movement: RecentMovement) => void
  /** Rejects with a message fit for the person to read. */
  onVoid: (movement: RecentMovement) => Promise<void>
  /** Opens the read-only detail (the same one as Actividad) instead of going straight to the edit form. */
  canOpen?: (movement: RecentMovement) => boolean
  renderDetail?: (
    movement: RecentMovement,
    api: { onClose: () => void; onDelete: () => void },
  ) => ReactNode
}

function titleOf(m: RecentMovement): string {
  if (isOpening(m.kind)) return 'Saldo inicial'
  if (isAdjustment(m.kind)) return 'Ajuste de saldo'
  if (!m.note?.trim() && groupKindLabel(m.kind)) return groupKindLabel(m.kind) ?? 'Movimiento'
  return m.note?.trim() || m.categoryName || 'Movimiento'
}

function subtitleOf(m: RecentMovement): string {
  if (isOpening(m.kind) || isAdjustment(m.kind)) return m.accountName
  const groupLabel = groupKindLabel(m.kind)
  if (groupLabel) return [groupLabel, m.groupName, m.accountName].filter(Boolean).join(' · ')
  return `${m.categoryName ?? 'Sin categoría'} · ${m.accountName}`
}

/** What was spent on a day: the plain expenses (not income, savings or adjustments), for the day header. */
function dayExpenseCents(movements: readonly RecentMovement[]): number {
  return movements.filter((m) => m.kind === 'expense').reduce((sum, m) => sum + m.amountCents, 0)
}

/** How many of the newest movements (any date) Inicio lists, grouped by day. */
const LATEST_COUNT = 9

/** How many movements Inicio lists before "Ver más movimientos". */
const COLLAPSED_COUNT = 5

/** "Hoy", "Ayer" or "Lunes 16 de noviembre" (with the year when it is not this one). */
function dayLabel(date: string, today: string): string {
  const relative = formatRelativeDay(date, today)
  if (relative === 'Hoy' || relative === 'Ayer') return relative
  const long = formatLongDay(date).replace(',', '')
  return date.slice(0, 4) === today.slice(0, 4) ? long : `${long} de ${date.slice(0, 4)}`
}

/** "Hoy, 5 de noviembre", "Ayer, 4 de noviembre" or "1 de noviembre" (with the year when it is not this one). */
function dayHeading(date: string, today: string): string {
  const day = formatLongDate(date).replace(/ de \d{4}$/, '')
  const label = formatRelativeDay(date, today)
  const withYear = date.slice(0, 4) === today.slice(0, 4) ? day : formatLongDate(date)
  return label === 'Hoy' || label === 'Ayer' ? `${label}, ${day}` : withYear
}

/** "Movimientos": the newest ones by day, as plain rows. Swiping a row right reveals void, left reveals edit. */
export function RecentMovements({
  movements,
  total,
  actions,
  today = todayIso(),
  variant = 'list',
}: {
  movements: readonly RecentMovement[]
  /** How many movements there are in all (the link to Actividad says it). */
  total?: number
  actions?: MovementActions
  /** Today, to say "Hoy" and "Ayer" on the day headings (a prop so it can be tested). */
  today?: string
  /** `latest` is Hoy: the 5 newest movements (any date, newest first), in a card. `list` is the full grouped list. */
  variant?: 'list' | 'latest'
}) {
  const mpIds = useMpImportedIds()
  const fromMp = (m: RecentMovement) => canShowMpAvatar(m.kind) && mpIds.has(m.id)
  const [pending, setPending] = useState<RecentMovement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [opened, setOpened] = useState<RecentMovement | null>(null)
  const latest = variant === 'latest'
  const shown = latest
    ? movements.slice(0, LATEST_COUNT)
    : expanded
      ? movements
      : movements.slice(0, COLLAPSED_COUNT)
  const canExpand = !latest && movements.length > COLLAPSED_COUNT
  const days = groupMovementsByDay(shown)
  const anySwipe =
    !latest && actions ? movements.some((m) => actions.canEdit(m) || actions.canVoid(m)) : false

  async function confirmVoid() {
    if (!pending || !actions) return
    setBusy(true)
    setError(null)
    try {
      await actions.onVoid(pending)
      setPending(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos anular el movimiento.')
    } finally {
      setBusy(false)
    }
  }

  // The summary and the confirmation belong to every variant (Inicio uses "latest"): a tap opens the summary, a delete asks first.
  const overlays = (
    <>
      {opened &&
        actions?.renderDetail &&
        actions.renderDetail(opened, {
          onClose: () => setOpened(null),
          onDelete: () => {
            setPending(opened)
            setOpened(null)
          },
        })}
      {pending && actions && (
        <ConfirmDialog
          title={
            actions.isInstallment(pending)
              ? '¿Eliminar la compra en cuotas?'
              : '¿Eliminar este movimiento?'
          }
          message={
            error ??
            (actions.isInstallment(pending)
              ? 'Se anulan todas las cuotas de esta compra, también las que todavía no llegaron, y baja tu deuda. Esta acción no se puede deshacer.'
              : 'Lo sacamos de tus balances y totales. Esta acción no se puede deshacer.')
          }
          confirmLabel="Eliminar"
          isBusy={busy}
          onConfirm={() => void confirmVoid()}
          onCancel={() => {
            setPending(null)
            setError(null)
          }}
        />
      )}
    </>
  )

  if (latest) {
    return (
      <section aria-labelledby="recent-title" className="mx-[18px] flex flex-col">
        <div className="flex items-center justify-between pb-1">
          <h2
            id="recent-title"
            className="font-display text-[18px] font-extrabold text-[#0C2418] dark:text-[#F1EEDD]"
          >
            Movimientos
          </h2>
          <Link
            to="/actividad"
            className="flex min-h-9 shrink-0 items-center whitespace-nowrap text-[14px] font-bold text-[#1B7F4E] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B3D2E] dark:text-[#8FE0B4]"
          >
            Ver todos
          </Link>
        </div>
        {days.map((day) => (
          <section key={day.date} aria-label={dayLabel(day.date, today)} className="mt-2">
            <div className="flex items-baseline justify-between py-1 text-[14px] text-[#566A5C] dark:text-text-muted">
              <h3>{dayLabel(day.date, today)}</h3>
              {dayExpenseCents(day.movements) > 0 && <AmountDisplay cents={dayExpenseCents(day.movements)} />}
            </div>
            <ul className="divide-y divide-[#DCD8BF] dark:divide-line">
              {day.movements.map((m) => {
                const detail =
                  actions?.renderDetail && actions.canOpen?.(m) ? () => setOpened(m) : undefined
                const edit = detail ?? (actions?.canEdit(m) ? () => actions.onEdit(m) : undefined)
                const isIncome = addsToBalance(m.kind)
                const title = titleOf(m)
                const canEditRow = Boolean(actions?.canEdit(m))
                const canVoidRow = Boolean(actions?.canVoid(m))
                const face = (
                  <button
                    type="button"
                    onClick={edit}
                    disabled={!edit}
                    aria-label={
                      edit ? (detail ? `Ver detalle de ${title}` : `Editar ${title}`) : undefined
                    }
                    className="grid min-h-[60px] w-full grid-cols-[36px_1fr_auto] items-center gap-3 py-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0B3D2E]"
                  >
                    <MovementAvatar
                      brand={movementBrand(m.kind, m.note)}
                      fromMp={fromMp(m)}
                      className="size-9 rounded-[11px]"
                      fallback={
                        <CategoryIconCircle
                          iconName={m.categoryIcon}
                          color={m.categoryColor}
                          className="size-9 rounded-[11px]"
                        />
                      }
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-[17px] font-bold leading-tight text-[#0C2418] dark:text-[#F1EEDD]">
                        {title}
                      </span>
                      <span className="block truncate text-[13px] text-[#566A5C] dark:text-text-muted">
                        {subtitleOf(m)}
                      </span>
                    </span>
                    <AmountDisplay
                      cents={m.amountCents}
                      signed={isIncome}
                      className={`whitespace-nowrap text-[16px] font-extrabold ${isIncome ? 'text-[#1B7F4E] dark:text-[#6FD3A0]' : 'text-[#0C2418] dark:text-[#F1EEDD]'}`}
                    />
                  </button>
                )
                return (
                  <li key={m.id}>
                    {actions && (canEditRow || canVoidRow) ? (
                      <SwipeRow
                        surfaceClassName="bg-canvas"
                        leadingAction={
                          canEditRow
                            ? {
                                label: 'Editar',
                                tone: 'primary' as const,
                                icon: <Pencil className="size-5" strokeWidth={2.2} />,
                                ariaLabel: `Editar ${title}`,
                                onPress: () => actions.onEdit(m),
                              }
                            : undefined
                        }
                        actions={
                          canVoidRow
                            ? [
                                {
                                  label: 'Eliminar',
                                  tone: 'danger' as const,
                                  icon: <Trash2 className="size-5" strokeWidth={2.2} />,
                                  ariaLabel: `Eliminar ${title}`,
                                  onPress: () => setPending(m),
                                },
                              ]
                            : []
                        }
                      >
                        {face}
                      </SwipeRow>
                    ) : (
                      face
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {overlays}
      </section>
    )
  }

  return (
    <section aria-labelledby="recent-title" className="py-3">
      <div className="mb-1 flex items-baseline justify-between px-[18px]">
        <h2 id="recent-title" className="font-display text-[17px] font-bold tracking-[-0.02em]">
          Movimientos
        </h2>
        <Link to="/actividad" className="flex min-h-11 items-center text-[15px] text-text-muted">
          {total ? `Ver los ${total}` : 'Ver todos'}
        </Link>
      </div>
      {days.map((day) => {
        return (
          <section key={day.date} aria-label={formatLongDay(day.date)}>
            <h3 className="px-5 pb-1 pt-2 text-[14px] font-semibold text-text-muted">
              {dayHeading(day.date, today)}
            </h3>
            <ul className="divide-y divide-line border-b border-line">
              {day.movements.map((m) => {
                const isIncome = addsToBalance(m.kind)
                const canEdit = actions?.canEdit(m) ?? false
                const canVoid = actions?.canVoid(m) ?? false
                const canOpen = Boolean(actions?.renderDetail && actions.canOpen?.(m))
                const row = (
                  <div className="flex min-h-[60px] items-center gap-3 px-5 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold leading-5 text-ink">
                        {titleOf(m)}
                      </span>
                      <span className="block truncate text-[13px] leading-[18px] text-text-muted">
                        {subtitleOf(m)}
                      </span>
                    </span>
                    <AmountDisplay
                      cents={isIncome ? m.amountCents : -m.amountCents}
                      signed
                      className={
                        isAdjustment(m.kind) || isOpening(m.kind) || m.kind === 'savings_in'
                          ? 'text-[16px] font-bold text-ink'
                          : `text-[16px] font-bold ${isIncome ? 'text-income' : 'text-expense'}`
                      }
                    />
                  </div>
                )
                return (
                  <li key={m.id}>
                    {actions && (canEdit || canVoid || canOpen) ? (
                      <SwipeRow
                        onPress={
                          canOpen
                            ? () => setOpened(m)
                            : canEdit
                              ? () => actions.onEdit(m)
                              : undefined
                        }
                        // Swiping right edits; swiping left deletes (always after a confirmation). Both are real buttons too.
                        leadingAction={
                          canEdit
                            ? {
                                label: 'Editar',
                                tone: 'primary' as const,
                                icon: <Pencil className="size-5" strokeWidth={2.2} />,
                                ariaLabel: `Editar ${titleOf(m)}`,
                                onPress: () => actions.onEdit(m),
                              }
                            : undefined
                        }
                        actions={
                          canVoid
                            ? [
                                {
                                  label: 'Eliminar',
                                  tone: 'danger' as const,
                                  icon: <Trash2 className="size-5" strokeWidth={2.2} />,
                                  ariaLabel: `Eliminar ${titleOf(m)}`,
                                  onPress: () => setPending(m),
                                },
                              ]
                            : []
                        }
                      >
                        {row}
                      </SwipeRow>
                    ) : (
                      row
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
      {canExpand && (
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          className="mx-auto mt-2 flex min-h-11 items-center px-4 text-[15px] font-semibold text-text-muted"
        >
          {expanded ? 'Ver menos' : 'Ver más movimientos'}
        </button>
      )}
      {anySwipe && (
        <p className="px-5 pt-2 text-center text-[13px] text-text-muted">
          Deslizá un movimiento a la derecha para editarlo o a la izquierda para eliminarlo.
        </p>
      )}
      {overlays}
    </section>
  )
}
