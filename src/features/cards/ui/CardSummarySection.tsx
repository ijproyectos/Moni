import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { formatCompactDate, formatDayMonth, formatRelativeDay } from '@/shared/lib/dates'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import { todayIso } from '@/shared/lib/month'
import { cn } from '@/shared/ui/cn'
import { Button } from '@/shared/ui/Button'
import { SectionLabel } from '@/shared/ui/kit'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useCardOverview, useStatementItems, useUnstatementedItems } from '../api/useCards'
import {
  splitStatements,
  type CardOverview,
  type Statement,
  type StatementStatus,
  type UnstatementedGroup,
} from '../domain/overview'

const STATUS_LABELS: Record<StatementStatus, string> = {
  paid: 'Pagado',
  billed: 'Facturado',
  open: 'En curso',
  future: 'Cuotas futuras',
}

/**
 * Debt of a card told apart: what is already billed, what is still to be billed, the installments to
 * come, the total owed and what is left of the limit; plus the monthly statements with partial payments.
 */
export function CardSummarySection({
  accountId,
  onPay,
  onEditCard,
}: {
  accountId: string
  /** Opens a transfer to this card; the amount is prefilled when given. */
  onPay: (amountCents?: number) => void
  /** Opens the edit form of the card, where the closing day is loaded. */
  onEditCard?: () => void
}) {
  const formatMoney = useFormatMoney()
  const overview = useCardOverview(accountId)
  if (overview.isLoading) return <Skeleton className="h-40" />
  if (overview.isError || !overview.data) {
    return (
      <p role="alert" className="text-[14px] leading-5 text-text-muted">
        No pudimos cargar el resumen de la tarjeta.
      </p>
    )
  }
  const data = overview.data
  const { statements, unstatemented } = splitStatements(data.statements)
  return (
    <div className="flex flex-col gap-3">
      <SectionLabel>Resumen de la tarjeta</SectionLabel>
      {data.closingDay === null && (
        <p className="text-[14px] leading-5 text-text-muted">
          Cargá el día de cierre{data.dueDay === null ? ' y de vencimiento' : ''} para ver los
          resúmenes y usar cuotas.
          {onEditCard && (
            <>
              {' '}
              <button type="button" onClick={onEditCard} className="font-semibold text-ink underline">
                Cargarlo ahora
              </button>
            </>
          )}
        </p>
      )}
      <Figures data={data} />
      {data.billedCents > 0 && (
        <Button variant="dark" onClick={() => onPay(data.billedCents)}>
          Pagar lo facturado · {formatMoney(data.billedCents)}
        </Button>
      )}
      {data.closingDay !== null && !data.configured && (
        <p className="text-[14px] leading-5 text-text-muted">
          Cargá el día de vencimiento para ver cuándo vence cada resumen.
        </p>
      )}
      {data.scheduledByStatement.length > 0 && (
        <ul
          aria-label="Cuotas por confirmar por resumen"
          className="divide-y divide-line rounded-[20px] border border-dashed border-line bg-card"
        >
          {data.scheduledByStatement.map((item) => (
            <li key={item.closingOn} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-extrabold">
                  Resumen del {formatCompactDate(item.closingOn)}
                </span>
                <span className="block text-[13px] text-text-muted">
                  {item.count} {item.count === 1 ? 'cuota' : 'cuotas'} por confirmar ·{' '}
                  {item.due ? 'ya se pueden confirmar' : 'programadas'}
                </span>
              </span>
              <span className="text-[16px] font-extrabold text-text-muted">
                {formatMoney(item.amountCents)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {unstatemented && <UnstatementedRow accountId={accountId} group={unstatemented} />}
      {statements.length > 0 && (
        <ul
          aria-label="Resúmenes"
          className="divide-y divide-line rounded-[20px] border border-line bg-card"
        >
          {statements.map((statement) => (
            <StatementRow
              key={statement.closingOn ?? 'previous'}
              accountId={accountId}
              statement={statement}
            />
          ))}
        </ul>
      )}
      {data.scheduledTotalCents > 0 && (
        <p className="text-[13px] leading-5 text-text-muted">
          Las cuotas por confirmar y las programadas todavía no son parte de tu deuda ni de tu gasto,
          pero ya reducen lo que te queda disponible.
        </p>
      )}
      <p className="text-[13px] leading-5 text-text-muted">
        Cada pago cubre primero el resumen más antiguo. Un pago parcial baja la deuda y no cuenta
        como gasto.
      </p>
    </div>
  )
}

function Figures({ data }: { data: CardOverview }) {
  const formatMoney = useFormatMoney()
  const hasScheduled = data.scheduledTotalCents > 0
  const rows: { label: string; hint?: string; cents: number; strong?: boolean; tone?: 'danger' }[] =
    [
      {
        label: 'Deuda facturada',
        hint: 'Resúmenes ya cerrados sin pagar',
        cents: data.billedCents,
      },
      {
        label: 'Por facturar',
        hint: data.nextClosingOn ? `Cierra el ${formatDayMonth(data.nextClosingOn)}` : undefined,
        cents: data.openCents,
      },
      {
        label: 'Cuotas futuras',
        hint: 'Resúmenes que todavía no llegaron',
        cents: data.futureCents,
      },
      {
        label: 'Deuda total',
        hint: hasScheduled ? 'Solo lo confirmado' : undefined,
        cents: data.debtTotalCents,
        strong: true,
      },
    ]
  // Installments not confirmed yet: told apart from the debt, because they are not owed or spent until confirmed.
  const scheduledRows: typeof rows = hasScheduled
    ? [
        {
          label: 'Cuotas por confirmar',
          hint:
            data.scheduledDueCount === 0
              ? 'Ninguna todavía: se confirman cuando cierra su resumen'
              : `${data.scheduledDueCount} ${data.scheduledDueCount === 1 ? 'cuota' : 'cuotas'} con el resumen cerrado`,
          cents: data.scheduledDueTotalCents,
        },
        {
          label: 'Cuotas programadas',
          hint: 'Resúmenes que todavía no cerraron',
          cents: data.scheduledTotalCents - data.scheduledDueTotalCents,
        },
      ]
    : []
  return (
    <dl className="divide-y divide-line rounded-[20px] border border-line bg-card px-4 text-[16px]">
      {[...rows, ...scheduledRows].map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-3 py-3">
          <dt className={cn(row.strong ? 'font-extrabold' : 'text-text-muted')}>
            {row.label}
            {row.hint && (
              <span className="block text-[13px] font-normal text-text-muted">{row.hint}</span>
            )}
          </dt>
          <dd className="font-extrabold">{formatMoney(row.cents)}</dd>
        </div>
      ))}
      {data.inFavorCents > 0 && (
        <div className="flex items-center justify-between gap-3 py-3">
          <dt className="text-text-muted">Saldo a favor</dt>
          <dd className="font-extrabold">{formatMoney(data.inFavorCents)}</dd>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 py-3">
        <dt className="font-extrabold">
          Disponible
          <span className="block text-[13px] font-normal text-text-muted">
            {data.creditLimitCents === null
              ? 'Cargá un límite para verlo'
              : hasScheduled
                ? `Límite ${formatMoney(data.creditLimitCents)} menos la deuda y las cuotas por confirmar`
                : `Límite ${formatMoney(data.creditLimitCents)} menos toda la deuda`}
          </span>
        </dt>
        <dd
          className={cn(
            'font-extrabold',
            data.availableCents !== null && data.availableCents < 0 && 'text-expense',
          )}
        >
          {data.availableCents === null ? '—' : formatMoney(data.availableCents)}
        </dd>
      </div>
    </dl>
  )
}

function StatementRow({ accountId, statement }: { accountId: string; statement: Statement }) {
  const formatMoney = useFormatMoney()
  const [open, setOpen] = useState(false)
  const title = statement.closingOn
    ? `Resumen del ${formatCompactDate(statement.closingOn)}`
    : 'Deuda anterior'
  const items = useStatementItems(accountId, open ? statement.closingOn : null)
  const today = todayIso()
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        disabled={!statement.closingOn}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left disabled:cursor-default"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-extrabold">{title}</span>
          <span className="block text-[13px] text-text-muted">
            {STATUS_LABELS[statement.status]}
            {statement.dueOn ? ` · vence el ${formatDayMonth(statement.dueOn)}` : ''}
          </span>
        </span>
        <span className="text-right">
          <span className="block text-[16px] font-extrabold">
            {formatMoney(statement.chargedCents)}
          </span>
          {statement.paidCents > 0 && (
            <span className="block text-[13px] text-text-muted">
              {statement.remainingCents === 0
                ? 'Pagado'
                : `Pagaste ${formatMoney(statement.paidCents)} · falta ${formatMoney(statement.remainingCents)}`}
            </span>
          )}
        </span>
        {statement.closingOn && (
          <ChevronDown
            aria-hidden="true"
            className={cn('size-5 shrink-0 transition-transform', open && 'rotate-180')}
          />
        )}
      </button>
      {open && (
        <ul className="border-t border-line bg-canvas px-4 py-2 text-[15px]">
          {items.isLoading && <li className="py-2 text-text-muted">Cargando…</li>}
          {items.isError && <li className="py-2 text-text-muted">No pudimos cargar el detalle.</li>}
          {items.data?.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">
                {t.note?.trim() || 'Compra'}
                {t.installmentNumber !== null && t.installmentsTotal !== null
                  ? ` · cuota ${t.installmentNumber}/${t.installmentsTotal}`
                  : ` · ${formatRelativeDay(t.occurredOn, today)}`}
              </span>
              <span className="font-extrabold">{formatMoney(t.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/** Purchases of a card without closing day: one honest group, not a statement per day. */
function UnstatementedRow({ accountId, group }: { accountId: string; group: UnstatementedGroup }) {
  const formatMoney = useFormatMoney()
  const [open, setOpen] = useState(false)
  const items = useUnstatementedItems(accountId, open ? group.dates : null)
  const today = todayIso()
  const days = group.dates.length
  return (
    <div className="rounded-[20px] border border-line bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-extrabold">Consumos sin resumen</span>
          <span className="block text-[13px] text-text-muted">
            {days === 1 ? 'De 1 día' : `De ${days} días`} · sin día de cierre no se arman resúmenes
          </span>
        </span>
        <span className="text-[16px] font-extrabold">{formatMoney(group.totalCents)}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn('size-5 shrink-0 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        <ul aria-label="Consumos sin resumen" className="border-t border-line bg-canvas px-4 py-2 text-[15px]">
          {items.isLoading && <li className="py-2 text-text-muted">Cargando…</li>}
          {items.isError && <li className="py-2 text-text-muted">No pudimos cargar el detalle.</li>}
          {items.data?.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">
                {t.note?.trim() || 'Compra'} · {formatRelativeDay(t.occurredOn, today)}
              </span>
              <span className="font-extrabold">{formatMoney(t.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
