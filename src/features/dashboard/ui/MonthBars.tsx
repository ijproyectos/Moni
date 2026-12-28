import { useState } from 'react'
import { formatMonthName } from '@/shared/lib/dates'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { useHiddenAmounts } from '@/shared/ui/hiddenAmountsContext'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import { barScale, type MonthTotals } from '../domain/stats'

const BAR_AREA = 100

/** Expenses vs income bars, one focusable group per month; tap or focus shows that month's amounts. */
export function MonthBars({ totals, latest }: { totals: readonly MonthTotals[]; latest: string }) {
  const formatMoney = useFormatMoney()
  const { hidden } = useHiddenAmounts()
  const [active, setActive] = useState<number | null>(null)
  const scale = barScale(totals)
  const columns = { gridTemplateColumns: `repeat(${totals.length}, minmax(0, 1fr))` }
  const shown = active !== null ? totals[active] : undefined

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="group"
        aria-label="Gastos e ingresos por mes"
        className="grid items-end gap-2.5"
        style={{ height: BAR_AREA, ...columns }}
      >
        {scale.map((s, i) => {
          const t = totals[i]
          if (!t) return null
          const name = formatMonthName(t.month)
          const label = hidden
            ? `${name}: gastos e ingresos ocultos`
            : `${name}: gastos ${formatMoney(t.expenseCents)}, ingresos ${formatMoney(t.incomeCents)}`
          return (
            <button
              key={t.month}
              type="button"
              aria-label={label}
              aria-pressed={active === i}
              onClick={() => setActive(i)}
              onFocus={() => setActive(i)}
              className={cn(
                'flex h-full items-end justify-center gap-[3px] rounded-lg',
                FOCUS_RING,
              )}
            >
              <span
                aria-hidden="true"
                // Same colour as the legend for every month; the month in progress is told apart by its (bold) label.
                className="w-3 rounded-full bg-mint"
                style={{ height: Math.max(3, Math.round(s.expense * BAR_AREA)) }}
              />
              <span
                aria-hidden="true"
                className="w-3 rounded-full bg-[#CDEBD9] dark:bg-mint-soft"
                style={{ height: Math.max(3, Math.round(s.income * BAR_AREA)) }}
              />
            </button>
          )
        })}
      </div>
      <div
        aria-hidden="true"
        className="grid gap-2.5 text-center text-[11.5px] text-text-muted"
        style={columns}
      >
        {totals.map((t) => (
          <span key={t.month} className={cn(t.month === latest && 'font-bold text-ink')}>
            {formatMonthName(t.month).slice(0, 3)}
          </span>
        ))}
      </div>
      <p className="min-h-4 text-center text-[12px] text-text-muted" aria-live="polite">
        {shown && (
          <>
            {formatMonthName(shown.month)}: gastos{' '}
            <AmountDisplay cents={shown.expenseCents} className="font-semibold text-ink" />,
            ingresos <AmountDisplay cents={shown.incomeCents} className="font-semibold text-ink" />
          </>
        )}
      </p>
    </div>
  )
}
