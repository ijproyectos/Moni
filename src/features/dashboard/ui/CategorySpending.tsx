import { useId, useState, type ReactNode } from 'react'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { themedColor } from '@/shared/ui/categoryIcons'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import type { RankedCategories } from '../domain/stats'
import type { LegendSlice } from '../domain/stats'

function colorOf(slice: LegendSlice): string {
  return slice.color ? themedColor(slice.color) : 'var(--color-mint-soft)'
}

function percentLabel(percent: number): string {
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`
}

/** Ranked spending per category: amount first, share and trend next to it, a thin proportional bar underneath. */
export function CategorySpending({
  ranked,
  trends,
}: {
  ranked: RankedCategories
  /** Change vs the previous month per category id (positive = spent more); missing ids show no chip. */
  trends?: ReadonlyMap<string, number>
}) {
  const [open, setOpen] = useState(false)
  const restId = useId()
  const { top, others, rest } = ranked
  return (
    <ul className="flex flex-col gap-3" aria-label="Gasto por categoría">
      {top.map((slice) => (
        <li key={slice.id}>
          <Row slice={slice} trend={trends?.get(slice.id)} />
        </li>
      ))}
      {others && (
        <li>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={restId}
            onClick={() => setOpen((v) => !v)}
            className={cn(
              'flex min-h-11 w-full flex-col justify-center rounded-xl text-left',
              FOCUS_RING,
            )}
          >
            <Row
              slice={others}
              trend={undefined}
              suffix={
                <span aria-hidden="true" className="text-[12px] text-text-muted">
                  {open ? '▲' : '▼'}
                </span>
              }
            />
          </button>
          {open && (
            <ul id={restId} aria-label={others.name} className="mt-2 flex flex-col gap-3 pl-4">
              {rest.map((slice) => (
                <li key={slice.id}>
                  <Row slice={slice} trend={trends?.get(slice.id)} />
                </li>
              ))}
            </ul>
          )}
        </li>
      )}
    </ul>
  )
}

function Row({
  slice,
  trend,
  suffix,
}: {
  slice: LegendSlice
  trend: number | undefined
  suffix?: ReactNode
}) {
  const color = colorOf(slice)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 text-[13px]">
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <span className="min-w-0 flex-1 truncate">{slice.name}</span>
        <TrendChip trend={trend} />
        <span className="flex shrink-0 items-baseline gap-1.5">
          <AmountDisplay cents={slice.amountCents} className="text-[14px] font-bold" />
          <span className="text-[11.5px] text-text-muted">{percentLabel(slice.percent)}</span>
        </span>
        {suffix}
      </div>
      <div aria-hidden="true" className="h-1 w-full rounded-full bg-sand">
        <div
          className="h-1 rounded-full"
          style={{ width: `${Math.min(100, Math.max(0, slice.percent))}%`, backgroundColor: color }}
        />
      </div>
    </div>
  )
}

function TrendChip({ trend }: { trend: number | undefined }) {
  if (!trend) return null
  const up = trend > 0
  return (
    <span
      aria-label={`${Math.abs(trend)}% ${up ? 'más' : 'menos'} que el mes pasado`}
      className={cn('shrink-0 text-[11px] font-semibold', up ? 'text-expense' : 'text-income')}
    >
      <span aria-hidden="true">
        {up ? '↑' : '↓'} {Math.abs(trend)}%
      </span>
    </span>
  )
}
