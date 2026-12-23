import { Check, Pencil, Plus, Share2, Trash2, Upload, UsersRound, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import type { ReactNode } from 'react'
import type { Cents } from '@/shared/lib/money'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { BigFigure } from '@/shared/ui/BigFigure'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { SwipeRow } from '@/shared/ui/SwipeRow'
import { useMyInitial } from '@/shared/ui/myInitialContext'
import type { BalanceHeadline } from '../domain/groupsOverview'
import { initialsOf } from '../domain/groupsOverview'

/** Green hero of the group detail: who owes whom, the amount, and the actions that fit the state. */
export function GroupBalanceHero({
  headline,
  myNetCents,
  canSettleAtZero = false,
  summaryTo,
  onSettle,
  onAddExpense,
  onRemind,
}: {
  headline: BalanceHeadline
  myNetCents: Cents
  /** Homes keep "Saldar" even when the balance is zero (same as the bar it replaces). */
  canSettleAtZero?: boolean
  /** Route of the group's summary (trips and other non-couple, non-home groups); omitted when there is none. */
  summaryTo?: string
  onSettle: () => void
  onAddExpense: () => void
  /** Only given when there is a real way to send a reminder (share or copy). */
  onRemind?: () => void
}) {
  const base =
    'flex h-[46px] items-center justify-center min-w-0 gap-1.5 rounded-full px-2 text-[14px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'
  const cream = cn(base, 'bg-[#F1EEDD] font-bold text-[#0E1A13]')
  const soft = cn(base, 'bg-white/[.16] font-semibold')
  const owes = myNetCents < 0
  const owed = myNetCents > 0
  const remind = owed && onRemind
  const primarySettle = owes || (owed && !remind) || (myNetCents === 0 && canSettleAtZero)
  return (
    <section aria-label="Saldo del grupo" className="flex flex-col gap-2.5 rounded-[30px] bg-mint px-[18px] py-4 text-white">
      <p className="text-[15px] font-medium text-[#DDF3E6]">{headline.label}</p>
      <BigFigure
        cents={Math.abs(myNetCents)}
        className={owes ? 'text-[#F2C94C]' : owed ? 'text-[#8FE0B4]' : undefined}
      />
      <div className={cn('grid gap-2', primarySettle || remind ? 'grid-cols-2' : 'grid-cols-1')}>
        {primarySettle && (
          <button type="button" onClick={onSettle} className={cream}>
            <Check aria-hidden="true" className="size-4" strokeWidth={2.4} />
            Saldar
          </button>
        )}
        {remind && (
          <button type="button" onClick={onRemind} className={cream}>
            <Share2 aria-hidden="true" className="size-4" />
            Recordarle
          </button>
        )}
        <button type="button" onClick={onAddExpense} className={soft}>
          <Plus aria-hidden="true" className="size-4" strokeWidth={2.5} />
          Agregar gasto
        </button>
      </div>
      {(remind || summaryTo) && (
        <div className="flex flex-wrap items-center gap-x-4">
          {remind && (
            <button type="button" onClick={onSettle} className="min-h-10 text-[14px] font-semibold underline underline-offset-2">
              Registrar pago
            </button>
          )}
          {summaryTo && (
            <Link to={summaryTo} className="flex min-h-10 items-center gap-1.5 text-[14px] font-semibold underline underline-offset-2">
              <Upload aria-hidden="true" className="size-4" />
              Resumen
            </Link>
          )}
        </div>
      )}
    </section>
  )
}

function PaidCard({ label, cents, tone, initials, icon: Icon }: { label: string; cents: Cents; tone: 'me' | 'other'; initials: string; icon?: LucideIcon }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-[22px] bg-card p-3">
      <span
        aria-hidden="true"
        className={cn(
          'flex size-[38px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold',
          tone === 'me' ? 'bg-mint-soft text-mint-ink' : 'bg-lilac-soft text-[#4A3F96]',
        )}
      >
        {Icon ? <Icon className="size-[18px]" /> : initials}
      </span>
      <div className="min-w-0">
        <p className="truncate text-[12.5px] text-text-muted">{label}</p>
        <AmountDisplay cents={cents} className="block truncate text-[15.5px] font-bold" />
      </div>
    </div>
  )
}

/** "Vos pagaste $X" / "<Persona> pagó $Y", straight from the ledger. */
export function GroupPaidCards({
  myPaidCents,
  otherPaidCents,
  otherName,
}: {
  myPaidCents: Cents
  otherPaidCents: Cents
  /** Name of the other person, or null for "the rest of the group". */
  otherName: string | null
}) {
  const myInitial = useMyInitial()
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <PaidCard label="Vos pagaste" cents={myPaidCents} tone="me" initials={myInitial} />
      <PaidCard
        label={otherName ? `${otherName} pagó` : 'Los demás pagaron'}
        cents={otherPaidCents}
        tone="other"
        initials={otherName ? initialsOf(otherName) : ''}
        icon={otherName ? undefined : UsersRound}
      />
    </div>
  )
}

export interface GroupExpenseRowData {
  id: string
  title: string
  meta: string
  amountCents: Cents
  /** What it does to my balance: "Mel te debe" / "Le debés" followed by the amount; null when it does not move it. */
  balanceLabel: string | null
  balanceCents: Cents
  balanceTone: 'owed' | 'owes' | null
  icon: LucideIcon
}

/** The "Gastos del grupo" card: one row per expense, each one opens its detail. */
export function GroupExpenseRows({
  rows,
  onOpen,
  onEdit,
  onDelete,
  canChange,
  empty,
}: {
  rows: readonly GroupExpenseRowData[]
  onOpen: (id: string) => void
  /** Swipe right / button: only for the expenses the person is allowed to change (same rule as the detail). */
  onEdit?: (id: string) => void
  /** Swipe left / button: always ends in the confirmation of the group. */
  onDelete?: (id: string) => void
  canChange?: (id: string) => boolean
  empty: ReactNode
}) {
  if (rows.length === 0) return <p className="rounded-[26px] bg-card p-5 text-center text-[15px] text-text-muted">{empty}</p>
  return (
    <ul className="divide-y divide-line px-1">
      {rows.map((r) => {
        const face = (
          <button
            type="button"
            onClick={() => onOpen(r.id)}
            className={cn('grid w-full grid-cols-[1fr_auto] items-center gap-3 py-3 text-left', FOCUS_RING)}
          >
            <span className="min-w-0">
              <span className="line-clamp-2 block text-[16px] font-bold">{r.title}</span>
              <span className="block text-[12px] text-text-muted">{r.meta}</span>
            </span>
            <span className="text-right">
              <AmountDisplay cents={r.amountCents} className="block whitespace-nowrap text-[15px] font-semibold" />
              {r.balanceLabel && (
                <span
                  className={cn(
                    'block text-[12px] font-semibold',
                    r.balanceTone === 'owes' ? 'text-expense' : 'text-income',
                  )}
                >
                  {r.balanceLabel} <AmountDisplay cents={r.balanceCents} />
                </span>
              )}
            </span>
          </button>
        )
        const allowed = Boolean(onEdit && onDelete && canChange?.(r.id))
        return (
          <li key={r.id}>
            {allowed ? (
              <SwipeRow
                surfaceClassName="bg-canvas"
                leadingAction={{ label: 'Editar', tone: 'primary', icon: <Pencil className="size-5" strokeWidth={2.2} />, ariaLabel: `Editar ${r.title}`, onPress: () => onEdit?.(r.id) }}
                actions={[{ label: 'Eliminar', tone: 'danger', icon: <Trash2 className="size-5" strokeWidth={2.2} />, ariaLabel: `Eliminar ${r.title}`, onPress: () => onDelete?.(r.id) }]}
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
  )
}
