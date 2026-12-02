import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { formatDayMonth, formatMonthYear } from '@/shared/lib/dates'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { MINT_PILL } from '@/shared/ui/mentaStyles'
import type { InstallmentDebtSummary } from '../domain/installmentDebt'
import type { PaydayBreakdown, PaydayOutlook } from '../domain/paydayOutlook'
import { monthsText, type FactorId } from '../domain/healthScore'
import type { ScoreLever, ScoreLevers } from '../domain/scoreLevers'
import type { RecordedSavings } from '../domain/recordedSavings'
import type { SmallExpensesSummary } from '../domain/smallExpenses'

const CARD = 'flex flex-col gap-2 rounded-[28px] bg-card px-4 py-3.5'
const BODY = 'text-[13.5px] leading-5 text-text-muted [text-wrap:pretty]'
const LINK = cn('text-[13.5px] font-medium text-mint-ink underline', FOCUS_RING)

const FACTOR_NAMES: Record<FactorId, string> = {
  savings: 'Margen del mes',
  installments: 'Cuotas sobre ingresos',
  fixed: 'Fijos sobre ingresos',
  budget: 'Cumplimiento de presupuesto',
  cushion: 'Colchón de ahorro',
}

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Section({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <section aria-label={label} className={CARD}>
      <h2 className="text-[16px] font-bold">{title}</h2>
      {children}
    </section>
  )
}

/** The work: what you have, minus what is already due before payday, equals what is really available. */
function Breakdown({ breakdown }: { breakdown: PaydayBreakdown }) {
  const { balanceCents, duesCents, duesCount, topDues, notCountedCount, availableCents } = breakdown
  const more = duesCount - topDues.length
  return (
    <div className="flex flex-col gap-1.5">
      <dl className="flex flex-col gap-1 text-[13.5px]">
        <div className="flex justify-between gap-2">
          <dt className="text-text-muted">Tenés en tus cuentas</dt>
          <dd className="font-semibold">
            <AmountDisplay cents={balanceCents} />
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-text-muted">
            Vencimientos antes del cobro ({plural(duesCount, 'pago', 'pagos')})
          </dt>
          <dd className="font-semibold">
            {duesCents > 0 ? '−' : ''}
            <AmountDisplay cents={duesCents} />
          </dd>
        </div>
        <div className="flex justify-between gap-2 border-t border-line pt-1">
          <dt className="font-medium">Te queda realmente</dt>
          <dd className="font-bold">
            <AmountDisplay cents={availableCents} />
          </dd>
        </div>
      </dl>
      {topDues.length > 0 && (
        <ul aria-label="Vencimientos antes del cobro" className="flex flex-col gap-0.5 text-[12.5px] text-text-muted">
          {topDues.map((d) => (
            <li key={`${d.name}-${d.dueOn}`} className="flex justify-between gap-2">
              <span>
                {d.name} · {formatDayMonth(d.dueOn)}
              </span>
              <AmountDisplay cents={d.amountCents} />
            </li>
          ))}
          {more > 0 && <li>y {plural(more, 'pago más', 'pagos más')}</li>}
        </ul>
      )}
      {notCountedCount > 0 && (
        <p className="text-[12px] text-text-muted">
          No sumamos {plural(notCountedCount, 'pago', 'pagos')} con tarjeta o con cuentas que no entran en este saldo: se
          cobran con el resumen de la tarjeta.
        </p>
      )}
    </div>
  )
}

/** "¿Llegás al próximo cobro?": answers with the days left, what is left per day and the shortfall or cushion. */
export function PaydaySection({ outlook, onLoadIncome }: { outlook: PaydayOutlook; onLoadIncome: () => void }) {
  let body: ReactNode
  switch (outlook.kind) {
    case 'sin-ingresos':
    case 'sin-cobro-reciente':
      body = (
        <>
          <p className={BODY}>
            {outlook.kind === 'sin-ingresos'
              ? 'Todavía no sabemos cuándo cobrás. Cargá tus ingresos y estimamos tu próximo cobro.'
              : 'Hace mucho que no cargás un ingreso, así que no podemos estimar tu próximo cobro. Cargá el último y lo calculamos.'}
          </p>
          <button type="button" onClick={onLoadIncome} className={cn(MINT_PILL, 'h-11 text-[14.5px] font-semibold')}>
            Cargar un ingreso
          </button>
        </>
      )
      break
    case 'cobras-hoy':
      body = <p className={BODY}>Según tus ingresos anteriores, hoy es tu día de cobro.</p>
      break
    case 'sin-saldo':
      body = (
        <>
          <p className={BODY}>
            Cobrarías cerca del {formatDayMonth(outlook.nextPaydayOn)} ({plural(outlook.daysLeft, 'día', 'días')}), pero
            no tenemos cuentas con plata para saber si llegás.
          </p>
          <Link to="/cuentas" className={LINK}>
            Cargar mis cuentas
          </Link>
        </>
      )
      break
    case 'sin-gastos':
      body = (
        <>
          <p className={BODY}>
            Cobrarías cerca del {formatDayMonth(outlook.nextPaydayOn)} (faltan {plural(outlook.daysLeft, 'día', 'días')}).
            Todavía no cargaste gastos del día a día desde que cobraste, así que no podemos medir tu ritmo. Sin gastos
            nuevos, te quedan <AmountDisplay cents={outlook.dailyBudgetCents} className="font-semibold text-ink" /> por
            día.
          </p>
          <Breakdown breakdown={outlook.breakdown} />
        </>
      )
      break
    case 'ok':
      body = (
        <>
          <p className="text-[15px] font-semibold leading-5">
            {outlook.byObligations ? (
              <>
                Con lo que vence antes de cobrar no llegás: te faltarían <AmountDisplay cents={outlook.shortfallCents} />.
              </>
            ) : outlook.reaches ? (
              <>
                Sí, al ritmo que venís llegás. Te sobrarían <AmountDisplay cents={outlook.cushionCents} />.
              </>
            ) : (
              <>
                Al ritmo que venís no llegás: te faltarían <AmountDisplay cents={outlook.shortfallCents} />.
              </>
            )}
          </p>
          <Breakdown breakdown={outlook.breakdown} />
          <p className={BODY}>
            Faltan {plural(outlook.daysLeft, 'día', 'días')} para el {formatDayMonth(outlook.nextPaydayOn)}. Te quedan{' '}
            <AmountDisplay cents={outlook.dailyBudgetCents} className="font-semibold text-ink" /> por día y venís
            gastando <AmountDisplay cents={outlook.dailyPaceCents} className="font-semibold text-ink" /> por día en
            gastos del día a día.
          </p>
        </>
      )
      break
  }
  const monthsObserved = 'monthsObserved' in outlook ? outlook.monthsObserved : null
  return (
    <Section label="Próximo cobro" title="¿Llegás al próximo cobro?">
      {body}
      {monthsObserved === 1 && (
        <p className="text-[12px] text-text-muted">Estimamos tu cobro con un solo mes de ingresos; se afina con el tiempo.</p>
      )}
    </Section>
  )
}

function leverText(lever: ScoreLever): ReactNode {
  const points = `+${lever.points} ${lever.points === 1 ? 'punto' : 'puntos'}`
  const amount = lever.monthlyChangeCents
  switch (lever.factor) {
    case 'savings':
      return (
        <>
          Dejar <AmountDisplay cents={amount ?? 0} /> más de margen por mes: {points}
        </>
      )
    case 'installments':
      return (
        <>
          Pagar <AmountDisplay cents={amount ?? 0} /> menos de cuotas por mes: {points}
        </>
      )
    case 'fixed':
      return (
        <>
          Bajar <AmountDisplay cents={amount ?? 0} /> tus gastos fijos por mes: {points}
        </>
      )
    case 'cushion':
      return (
        <>
          Armá tu colchón hasta {monthsText(lever.goal)} de gastos (hoy {monthsText(lever.current)}): {points}
        </>
      )
    case 'budget':
      return (
        <>
          Cumplir el {pct(lever.goal)} de tus presupuestos (hoy el {pct(lever.current)}): {points}
        </>
      )
  }
}

/** "Qué mueve tu puntaje": points each factor would add by reaching its goal, biggest first. */
export function ScoreLeversSection({ levers }: { levers: ScoreLevers }) {
  const allDone = levers.actions.length === 0
  return (
    <Section label="Qué mueve tu puntaje" title="Qué mueve tu puntaje">
      {allDone ? (
        <p className={BODY}>Tus factores con datos están en meta. Mantené el ritmo.</p>
      ) : (
        <ul className="flex flex-col">
          {levers.actions.map((lever, i, all) => (
            <li key={lever.factor} className={cn('flex flex-col gap-0.5 py-2', i < all.length - 1 && 'border-b border-line')}>
              <span className="text-[12px] text-text-muted">{FACTOR_NAMES[lever.factor]}</span>
              <span className="text-[14.5px] font-medium">{leverText(lever)}</span>
            </li>
          ))}
        </ul>
      )}
      {levers.achieved.length > 0 && (
        <p className="text-[12.5px] text-ok-ink">
          En meta: {levers.achieved.map((f) => FACTOR_NAMES[f]).join(', ')}.
        </p>
      )}
    </Section>
  )
}

/** "Gastos hormiga del mes": total, count and the biggest labels. */
export function SmallExpensesSection({ summary }: { summary: SmallExpensesSummary | null }) {
  return (
    <Section label="Gastos hormiga" title="Gastos hormiga del mes">
      {summary ? (
        <>
          <p className="text-[14.5px] leading-5">
            <AmountDisplay cents={summary.totalCents} className="font-semibold" /> en {plural(summary.count, 'compra chica', 'compras chicas')}.
          </p>
          <p className={BODY}>Las que más pesan: {summary.topLabels.join(', ')}.</p>
        </>
      ) : (
        <p className={BODY}>Este mes todavía no detectamos gastos chicos que se repitan.</p>
      )}
      <Link to="/hormigas" className={LINK}>
        Ver detalle
      </Link>
    </Section>
  )
}

/** "Cuotas": what is still owed and when the last one ends. Hidden when there are none. */
export function InstallmentsSection({ summary }: { summary: InstallmentDebtSummary | null }) {
  if (!summary) return null
  return (
    <Section label="Cuotas" title="Cuotas">
      <p className="text-[14.5px] leading-5">
        Te quedan por pagar <AmountDisplay cents={summary.remainingCents} className="font-semibold" /> en cuotas
        ({plural(summary.plans, 'compra', 'compras')}).
      </p>
      <p className={BODY}>La última vence en {formatMonthYear(summary.endsInMonth).toLowerCase()}.</p>
      <Link to="/cuentas?tab=cuotas" className={LINK}>
        Ver mis cuotas
      </Link>
    </Section>
  )
}

/**
 * Savings the person recorded this month (free savings + goal deposits, net of withdrawals, pesos only). Not the
 * month's margin: that one is the "Margen del mes" factor.
 */
export function RecordedSavingsSection({ savings }: { savings: RecordedSavings }) {
  const net = savings.arsNetCents
  return (
    <Section label="Ahorro registrado" title="Tus ahorros">
      {net === null ? (
        <>
          <p className={BODY}>
            {savings.hasUsd
              ? 'Todavía no registraste ahorros en pesos este mes.'
              : 'Todavía no registraste ahorros este mes.'}
          </p>
          <Link to="/ahorros-y-metas" className={LINK}>
            Ir a Ahorros y metas
          </Link>
        </>
      ) : (
        <p className="text-[15px] font-semibold">
          Ahorro registrado este mes: <AmountDisplay cents={net} />
        </p>
      )}
      {savings.hasUsd && <p className={BODY}>Además tenés ahorros en dólares.</p>}
    </Section>
  )
}
