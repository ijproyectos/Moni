import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { AssistantEntryLink } from '@/features/assistant/ui/AssistantEntryLink'
import { formatMonthName, formatMonthYear } from '@/shared/lib/dates'
import { monthStart, shiftMonth, todayIso } from '@/shared/lib/month'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { MentaHeader } from '@/shared/ui/MentaHeader'
import { MonthPicker } from '@/shared/ui/MonthPicker'
import { SegmentedControl } from '@/shared/ui/SegmentedControl'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import { useMonthSummaries } from '../api/useMonthSummary'
import { categoryTrends } from '../domain/categoryTrend'
import { monthResult, trimEmptyMonths } from '../domain/monthResult'
import {
  expenseDelta,
  lastMonths,
  mergeCategories,
  rankCategories,
  type MonthTotals,
} from '../domain/stats'
import { CategorySpending } from './CategorySpending'
import { MonthBars } from './MonthBars'

type Range = 'month' | 'six' | 'year'

/** Months of each range. "Mes" keeps the six months ending at the chosen one for the bars. */
function monthsFor(
  range: Range,
  selected: string,
  latest: string,
): { shown: string[]; bars: string[] } {
  if (range === 'month') return { shown: [selected], bars: lastMonths(selected, 6) }
  if (range === 'six') {
    const six = lastMonths(latest, 6)
    return { shown: six, bars: six }
  }
  const year = latest.slice(0, 4)
  const count = Number(latest.slice(5, 7))
  const ytd = Array.from({ length: count }, (_, i) => shiftMonth(`${year}-01-01`, i))
  return { shown: ytd, bars: ytd }
}

/** Informes (screen 23, at /este-mes): Mes / 6 meses / Año, spending by category, expenses vs income and savings. */
export function MonthReportPage() {
  const formatMoney = useFormatMoney()
  const latest = monthStart(todayIso())
  const [selected, setSelected] = useState(latest)
  const [range, setRange] = useState<Range>('month')
  const { shown, bars } = useMemo(
    () => monthsFor(range, selected, latest),
    [range, selected, latest],
  )
  const all = useMemo(() => [...new Set([...shown, ...bars])], [shown, bars])
  const queries = useMonthSummaries(all)
  const byMonth = new Map(all.map((m, i) => [m, queries[i]?.data]))
  const loading = queries.some((q) => q.isLoading)

  const shownData = shown.flatMap((m) => {
    const d = byMonth.get(m)
    return d ? [d] : []
  })
  const ranked = rankCategories(mergeCategories(shownData.map((d) => d.byCategory)))
  const expenseTotal = shownData.reduce((s, d) => s + d.expenseCents, 0)
  const savedTotal = shownData.reduce((s, d) => s + (d.savingsOutCents ?? 0), 0)
  const topCategory = ranked.top[0] ?? null
  const previousMonthExpense =
    range === 'month' ? (byMonth.get(shiftMonth(selected, -1))?.expenseCents ?? null) : null
  const previousSlices =
    range === 'month' ? (byMonth.get(shiftMonth(selected, -1))?.byCategory ?? null) : null
  const trends = categoryTrends(
    shownData.flatMap((d) => d.byCategory),
    previousSlices,
  )
  const delta = range === 'month' ? expenseDelta(expenseTotal, previousMonthExpense) : null
  const readout =
    expenseTotal <= 0
      ? null
      : range === 'month'
        ? `Gastaste ${formatMoney(expenseTotal)} este mes${topCategory ? `, sobre todo en ${topCategory.name}` : ''}${
            delta === null
              ? '.'
              : delta > 0
                ? `, un ${delta}% más que el mes pasado.`
                : delta < 0
                  ? `, un ${Math.abs(delta)}% menos que el mes pasado.`
                  : ', igual que el mes pasado.'
          }`
        : `Gastaste ${formatMoney(expenseTotal)} en este período${topCategory ? `, sobre todo en ${topCategory.name}.` : '.'}`
  const totals: MonthTotals[] = bars.map((m) => ({
    month: m,
    incomeCents: byMonth.get(m)?.incomeCents ?? 0,
    expenseCents: byMonth.get(m)?.expenseCents ?? 0,
  }))
  const chartTotals = trimEmptyMonths(totals)
  const lastTotals = totals.at(-1)
  const resultMonth = lastTotals?.month ?? latest
  const result = lastTotals ? monthResult(lastTotals.incomeCents, lastTotals.expenseCents) : null
  const subtitle =
    range === 'month'
      ? formatMonthYear(selected)
      : range === 'six'
        ? 'Últimos 6 meses'
        : `Año ${latest.slice(0, 4)}`

  return (
    <section className="flex flex-col gap-3 px-[18px] pb-4 pt-1">
      <MentaHeader title="Informes" subtitle={subtitle} backTo="/mas" />
      <SegmentedControl
        label="Período"
        variant="menta"
        value={range}
        onChange={setRange}
        options={[
          { value: 'month', label: 'Mes' },
          { value: 'six', label: '6 meses' },
          { value: 'year', label: 'Año' },
        ]}
      />
      {range === 'month' && (
        <div className="-my-1 flex justify-center">
          <MonthPicker value={selected} latest={latest} onChange={setSelected} tone="light" />
        </div>
      )}

      {loading ? (
        <div role="status" aria-label="Cargando estadísticas" className="flex flex-col gap-3">
          <Skeleton className="h-52 rounded-[26px]" />
          <Skeleton className="h-40 rounded-[26px]" />
        </div>
      ) : (
        <>
          {readout && (
            <p className="rounded-[22px] bg-card px-4 py-3 text-[14.5px] leading-5 text-ink">
              {readout}
            </p>
          )}
          <section
            aria-label="Por categoría"
            className="flex flex-col gap-2.5 rounded-[26px] bg-card px-4 py-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-bold">Por categoría</h2>
              <AmountDisplay cents={expenseTotal} className="text-[14px] font-semibold" />
            </div>
            {ranked.top.length > 0 ? (
              <CategorySpending ranked={ranked} trends={trends} />
            ) : (
              <p className="text-[13.5px] text-text-muted">
                Todavía no hay gastos en este período.
              </p>
            )}
          </section>

          {savedTotal > 0 && (
            <section
              aria-label="Ahorrado"
              className="flex items-center justify-between gap-2 rounded-[26px] bg-card px-4 py-3.5"
            >
              <h2 className="text-[16px] font-bold">
                {range === 'month' ? 'Ahorrado este mes' : 'Ahorrado en el período'}
              </h2>
              <AmountDisplay cents={savedTotal} className="text-[14px] font-semibold" />
            </section>
          )}

          <section
            aria-label="Gastos vs ingresos"
            className="flex flex-col gap-2.5 rounded-[26px] bg-card px-4 py-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold">Gastos vs ingresos</h2>
              <span className="flex gap-2.5 text-[11.5px] text-[#4F6157] dark:text-text-muted">
                <span className="flex items-center gap-1">
                  <span aria-hidden="true" className="size-[9px] rounded-[3px] bg-mint" />
                  Gastos
                </span>
                <span className="flex items-center gap-1">
                  <span
                    aria-hidden="true"
                    className="size-[9px] rounded-[3px] bg-[#CDEBD9] dark:bg-mint-soft"
                  />
                  Ingresos
                </span>
              </span>
            </div>
            <MonthBars totals={chartTotals} latest={latest} />
            {result && (
              <p className="text-[14px] font-semibold">
                {result.kind === 'surplus' ? 'Te sobraron ' : 'Te faltaron '}
                <AmountDisplay cents={result.cents} />
                {resultMonth === latest ? ' este mes' : ` en ${formatMonthName(resultMonth)}`}
              </p>
            )}
          </section>

          <div className="flex flex-col gap-2.5">
            <Link
              to="/tu-anio"
              replace
              className={cn(
                'rounded-full bg-card px-4 py-3 text-center text-[14px] font-semibold',
                FOCUS_RING,
              )}
            >
              Tu año
            </Link>
            <Link
              to="/salud"
              className={cn(
                'rounded-full bg-card px-4 py-3 text-center text-[14px] font-semibold',
                FOCUS_RING,
              )}
            >
              ¿Cómo venís con el ahorro? Mirá tu salud financiera
            </Link>
            <AssistantEntryLink />
          </div>
        </>
      )}
    </section>
  )
}
