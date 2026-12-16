import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { monthNameOf } from '@/shared/lib/dates'
import { monthStart, shiftMonth, todayIso } from '@/shared/lib/month'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { cn } from '@/shared/ui/cn'
import { compareWithPreviousMonth, type MonthComparison } from '../domain/monthComparison'
import type { MonthSummary } from '../domain/monthSummary'

function comparisonText(c: MonthComparison, previousName: string): string {
  if (c.direction === 'same') return `Igual que ${previousName} a esta altura`
  return `${c.percent}% ${c.direction === 'more' ? 'más' : 'menos'} que ${previousName} a esta altura`
}

/** "Gastos de diciembre": one compact row (label, total, chevron) to the month report, with how it compares at the same day. */
export function MonthExpensesCard({
  summary,
  previous,
  month = monthStart(todayIso()),
  today = todayIso(),
}: {
  summary: Pick<MonthSummary, 'expenseCents'>
  /** The month before, to say how this one compares at the same day. Without it the line is left out. */
  previous?: Pick<MonthSummary, 'daily'>
  month?: string
  /** Today, to know how far into the month we are (a prop so it can be tested). */
  today?: string
}) {
  const previousMonth = shiftMonth(month, -1)
  const comparison = compareWithPreviousMonth({
    currentCents: summary.expenseCents,
    previousMonth,
    previousDaily: previous?.daily,
    dayOfMonth: Number(today.slice(8, 10)),
  })
  const monthName = monthNameOf(month)
  return (
    <section aria-labelledby="month-expenses-title" className="mx-[18px]">
      <Link
        to="/este-mes"
        aria-label={`Ver detalle de los gastos de ${monthName}`}
        className={cn('flex items-center gap-3 rounded-[22px] bg-card px-4 py-3 active:opacity-80', FOCUS_RING)}
      >
        <span className="min-w-0 flex-1">
          <h2 id="month-expenses-title" className="text-[13px] font-semibold text-text-muted">
            Gastos de {monthName}
          </h2>
          {comparison && (
            <span className="mt-0.5 block text-[12.5px] leading-tight text-text-muted">
              {comparisonText(comparison, monthNameOf(previousMonth))}
            </span>
          )}
        </span>
        <span className="shrink-0 font-display text-[20px] font-bold leading-none tracking-tight text-ink">
          <AmountDisplay cents={summary.expenseCents} />
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-text-muted" strokeWidth={2.4} />
      </Link>
    </section>
  )
}
