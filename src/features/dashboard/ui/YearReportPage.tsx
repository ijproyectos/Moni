import { AssistantEntryLink } from '@/features/assistant/ui/AssistantEntryLink'
import { ArrowDown, ArrowUp, ChevronRight, Wallet } from 'lucide-react'
import { Link } from 'react-router'
import mascotUrl from '@/assets/mascot/personaje_informe-del-mes.svg'
import { formatMonthName, formatMonthShortYear } from '@/shared/lib/dates'
import { formatArs } from '@/shared/lib/money'
import { countOf } from '@/shared/lib/plural'
import { monthStart, shiftMonth, todayIso } from '@/shared/lib/month'
import { cn } from '@/shared/ui/cn'
import { MoniGlyph, Page, Panel } from '@/shared/ui/kit'
import { PageHeader } from '@/shared/ui/PageHeader'
import { useMonthSummaries } from '../api/useMonthSummary'
import { joinNames, percentVsAverage, yearStats } from '../domain/yearStats'

// Screen 035 — Tu año (real data: one month summary per month of the current year).
export function YearReportPage() {
  const current = monthStart(todayIso())
  const year = current.slice(0, 4)
  const monthIndex = Number(current.slice(5, 7))
  const months = Array.from({ length: monthIndex }, (_, i) => shiftMonth(`${year}-01-01`, i))
  const queries = useMonthSummaries(months)
  const totals = months.map((m, i) => ({ month: m, cents: queries[i]?.data?.expenseCents ?? 0 }))
  const saved = queries.reduce((sum, q) => sum + (q.data?.savingsOutCents ?? 0), 0)
  const stats = yearStats(totals, current)
  const { averageCents: average, top, lightest } = stats
  const ranked = [...stats.closed].sort((a, b) => b.cents - a.cents)
  const loading = queries.some((q) => q.isLoading)
  const name = (m: string) => formatMonthName(m)
  const short = (m: string) => name(m).slice(0, 3)
  const isTop = (month: string) => stats.canCompare && top.some((t) => t.month === month)
  const topPercent = percentVsAverage(top[0]?.cents ?? 0, average)

  return (
    <Page>
      <PageHeader
        title="Tu año"
        fallbackTo="/"
        action={
          <Link
            to="/este-mes"
            replace
            className="flex min-h-11 items-center rounded-full bg-sand px-4 text-[16px] font-extrabold"
          >
            Este mes
          </Link>
        }
      />
      <section className="flex items-center gap-3 rounded-[24px] border border-line bg-card p-5">
        <div className="flex-1">
          <h2 className="text-[24px] font-extrabold">Tu año en plata</h2>
          <p className="text-[16px] leading-6 text-text-muted">
            De enero a {name(current).toLowerCase()}, mes por mes.
          </p>
        </div>
        <img src={mascotUrl} alt="" className="size-24" />
      </section>

      <AssistantEntryLink />

      <Link
        to="/ingresos"
        className="flex min-h-14 items-center gap-3 rounded-[22px] border border-line bg-card px-4 py-3"
      >
        <span className="flex size-11 items-center justify-center rounded-full bg-tint-green">
          <Wallet aria-hidden="true" className="size-5" />
        </span>
        <span className="flex-1">
          <span className="block text-[18px] font-extrabold">Ingresos por mes</span>
          <span className="block text-[14px] text-text-muted">
            Cuánto te entró cada mes y en el año
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="size-5 text-text-muted" />
      </Link>

      <section className="rounded-[28px] bg-forest p-5 text-cream">
        <p className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-text-muted-on-dark">
          Gastaste en {year}
        </p>
        <p className="font-display text-[clamp(30px,9vw,38px)] font-extrabold">
          {loading ? '…' : formatArs(stats.totalCents)}
        </p>
        <p className="text-[16px] text-text-muted-on-dark">
          {average === null
            ? 'Todavía no hay un mes cerrado para calcular tu promedio'
            : `En promedio, ${formatArs(average)} por mes (${countOf(stats.closed.length, 'mes cerrado', 'meses cerrados')})`}
        </p>
        {saved > 0 && (
          <p className="mt-1 text-[16px] text-text-muted-on-dark">Ahorrado en {year}: {formatArs(saved)}</p>
        )}
        <div
          className="relative mt-6 flex h-48 items-end gap-1"
          role="img"
          aria-label="Gastos por mes"
        >
          {average !== null && (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 border-t border-dashed border-white/40"
              style={{ bottom: `${Math.min(100, (average / stats.scaleCents) * 100)}%` }}
            />
          )}
          {totals.map((t, i) => {
            const isCurrent = i === totals.length - 1
            const highlighted = isTop(t.month)
            return (
              <div
                key={t.month}
                className="relative flex h-full flex-1 flex-col items-center justify-end"
              >
                {highlighted && (
                  <span className="absolute -top-6 whitespace-nowrap text-[14px] font-extrabold text-cream">
                    {formatArs(t.cents)}
                  </span>
                )}
                <span
                  className={cn(
                    'w-full rounded-t-[6px]',
                    isCurrent
                      ? 'border-2 border-dashed border-blush bg-transparent'
                      : highlighted
                        ? 'bg-gold'
                        : 'bg-blush',
                  )}
                  style={{ height: `${Math.max(isCurrent ? 8 : 4, (t.cents / stats.scaleCents) * 100)}%` }}
                />
              </div>
            )
          })}
        </div>
        {/* One line per label, even on 360px: the font shrinks with the width and never breaks a word (the page allows
            breaking anywhere, which split "May" and "Ago"). Same gap as the bars so each label stays under its column. */}
        <div className="mt-2 flex gap-1 text-center text-[clamp(9.5px,2.8vw,13px)] tracking-tight text-text-muted-on-dark">
          {totals.map((t) => (
            <span
              key={t.month}
              className={cn(
                'min-w-0 flex-1 whitespace-nowrap',
                isTop(t.month) && 'font-extrabold text-cream',
              )}
            >
              {short(t.month)}
            </span>
          ))}
        </div>
        <p className="mt-3 text-[14px] text-text-muted-on-dark">---- Promedio mensual</p>
      </section>

      {stats.canCompare && topPercent !== null && (
        <Panel className="flex items-start gap-4">
          <span className="flex size-16 shrink-0 items-center justify-center rounded-[16px] bg-tint-gold">
            <MoniGlyph className="size-9" />
          </span>
          <p className="text-[16px] leading-6">
            <strong className="font-extrabold">Sugerido:</strong>{' '}
            {joinNames(top.map((t) => name(t.month).toLowerCase()))}{' '}
            {top.length > 1 ? 'fueron tus meses más gastadores' : 'fue tu mes más gastador'}, un {topPercent}% más que tu
            promedio. {lightest.length > 1 ? 'Los más livianos fueron' : 'El más liviano fue'}{' '}
            {joinNames(lightest.map((t) => name(t.month).toLowerCase()))}, con {formatArs(lightest[0]?.cents ?? 0)}.
          </p>
        </Panel>
      )}

      {stats.canCompare && (
        <Panel className="py-1">
          <ul className="divide-y divide-line">
            {ranked.slice(0, 3).map((t, i) => {
              const pct = percentVsAverage(t.cents, average) ?? 0
              return (
                <li key={t.month} className="flex items-center gap-3 py-3">
                  <span className="flex size-9 items-center justify-center rounded-full bg-tint-gold font-extrabold">
                    {i + 1}
                  </span>
                  <span className="flex-1">
                    <span className="block text-[18px] font-extrabold">{name(t.month)}</span>
                    <span className="block text-[14px] text-text-muted">
                      vs tu promedio · {formatMonthShortYear(t.month)}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className="text-[18px] font-extrabold">{formatArs(t.cents)}</span>
                    <span className="flex items-center gap-0.5 rounded-full bg-tint-gold px-2 py-0.5 text-[13px] font-extrabold">
                      {pct >= 0 ? (
                        <ArrowUp aria-hidden="true" className="size-3.5" />
                      ) : (
                        <ArrowDown aria-hidden="true" className="size-3.5" />
                      )}
                      {pct >= 0 ? '+' : ''}
                      {pct}%
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </Panel>
      )}
    </Page>
  )
}
