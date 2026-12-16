import { Fragment } from 'react'
import { formatDayMonth } from '@/shared/lib/dates'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Kicker } from '@/shared/ui/Kicker'
import { Skeleton } from '@/shared/ui/Skeleton'
import { antCost, antFrequency, antTips, busiestDayLabel, type AntOccurrence, type AntTip } from '../domain/antDetail'
import type { AntGroup } from '../domain/ants'

interface Props {
  group: AntGroup
  /** Purchases of the type in the period, newest first; null while they load. */
  occurrences: readonly AntOccurrence[] | null
  /** Days of the period already lived (today's day in the current month, the whole month otherwise). */
  daysObserved: number
  periodLabel: string
  onClose: () => void
}

/** Detail of one ant type: when it happens, how often, how much it costs and some ideas to spend less on it. */
export function AntDetailSheet({ group, occurrences, daysObserved, periodLabel, onClose }: Props) {
  const cost = antCost(group)
  const count = occurrences?.length ?? group.count
  const frequency = antFrequency(occurrences?.map((o) => o.date) ?? [], daysObserved)
  const tips = antTips(group, occurrences ? frequency.perWeek : (group.count * 7) / Math.max(1, daysObserved))

  return (
    <BottomSheet
      variant="menta"
      title={group.label}
      subtitle={`${count} ${count === 1 ? 'compra' : 'compras'} en ${periodLabel}`}
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        <section aria-label="Cuánto" className="grid grid-cols-2 gap-2.5 rounded-[26px] bg-card px-4 py-3.5">
          <Stat label="Total del período" cents={cost.totalCents} />
          <Stat label="Promedio por compra" cents={cost.averageCents} />
          <Stat label="Al mes, a este ritmo" cents={cost.monthlyCents} />
          <Stat label="Al año, a este ritmo" cents={cost.yearlyCents} />
        </section>

        {frequency.label && (
          <section aria-label="Cada cuánto" className="flex flex-col gap-0.5 rounded-[26px] bg-card px-4 py-3.5">
            <h3 className="text-[15px] font-bold">Cada cuánto</h3>
            <p className="text-[14px]">Lo hacés {frequency.label}.</p>
            {frequency.busiestDay !== null && (
              <p className="text-[12.5px] text-text-muted">{busiestDayLabel(frequency.busiestDay)}.</p>
            )}
          </section>
        )}

        <section aria-label="Cuándo" className="rounded-[26px] bg-card px-4 py-3.5">
          <h3 className="text-[15px] font-bold">Cuándo</h3>
          {occurrences === null ? (
            <Skeleton className="mt-2 h-24 rounded-2xl" />
          ) : occurrences.length === 0 ? (
            <p className="mt-1 text-[13px] text-text-muted">No encontramos las compras de este período.</p>
          ) : (
            <ul className="mt-1 divide-y divide-line">
              {occurrences.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold">{formatDayMonth(o.date)}</span>
                    {o.note && <span className="block truncate text-[12px] text-text-muted">{o.note}</span>}
                  </span>
                  <AmountDisplay cents={o.amountCents} className="whitespace-nowrap text-[14px] font-semibold" />
                </li>
              ))}
            </ul>
          )}
        </section>

        {tips.length > 0 && (
          <section aria-label="Cómo gastar menos" className="flex flex-col gap-2 rounded-3xl bg-lilac-soft px-4 py-3.5">
            <h3 className="text-[15px] font-bold text-lilac-ink dark:text-ink">Cómo gastar menos</h3>
            <ul className="flex flex-col gap-2">
              {tips.map((tip) => (
                <TipItem key={tip.id} tip={tip} />
              ))}
            </ul>
          </section>
        )}
      </div>
    </BottomSheet>
  )
}

function Stat({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex flex-col">
      <Kicker as="span">{label}</Kicker>
      <AmountDisplay cents={cents} className="text-[17px] font-bold" />
    </div>
  )
}

function TipItem({ tip }: { tip: AntTip }) {
  return (
    <li className="text-[13.5px] text-lilac-ink dark:text-ink">
      {tip.parts.map((part, i) =>
        typeof part === 'string' ? (
          <Fragment key={i}>{part}</Fragment>
        ) : (
          <strong key={i} className="font-bold">
            <AmountDisplay cents={part.cents} />
          </strong>
        ),
      )}
    </li>
  )
}
