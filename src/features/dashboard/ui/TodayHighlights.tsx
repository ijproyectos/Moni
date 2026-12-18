import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import mascot from '@/assets/mascot/expresion_atento.svg'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { useHiddenAmounts } from '@/shared/ui/hiddenAmountsContext'
import { useTodayHighlights } from '../api/useTodayHighlights'
import { maskAmounts } from './maskAmounts'
import { hasUrgentHighlight, highlightPriority, type Highlight } from '../domain/todayHighlights'

/** Rows shown while the card is collapsed: two lines at most; "+N" expands the rest in place. */
const VISIBLE_ROWS = 2

/** Where the card sits on Inicio: above the balance (something overdue or due today) or below the loading buttons. */
export type HighlightsPlacement = 'top' | 'below'

/**
 * "Necesita tu atención": a header with Moni and two rows at most, each row says the reason (with its date) and the action, and goes to the
 * record it is about. Renders nothing without items, and only in the placement that matches its urgency.
 */
export function TodayHighlightsCard({
  highlights,
  placement,
}: {
  highlights: readonly Highlight[]
  placement?: HighlightsPlacement
}) {
  const { hidden } = useHiddenAmounts()
  const [expanded, setExpanded] = useState(false)
  if (highlights.length === 0) return null
  if (placement && placement !== (hasUrgentHighlight(highlights) ? 'top' : 'below')) return null
  const text = (s: string) => (hidden ? maskAmounts(s) : s)
  const rows = expanded ? highlights : highlights.slice(0, VISIBLE_ROWS)
  const rest = highlights.length - Math.min(highlights.length, VISIBLE_ROWS)
  return (
    <section
      aria-labelledby="today-title"
      className="relative mx-[18px] rounded-[18px] bg-mint-soft px-3 py-2 text-mint-ink"
    >
      <div className="flex items-center gap-2">
        <img src={mascot} alt="" className="size-7 shrink-0 rounded-full" />
        <h2 id="today-title" className="min-w-0 flex-1 font-display text-[15px] font-extrabold leading-tight">
          Necesita tu atención
        </h2>
        {rest > 0 && (
          // Expands in place: every row below goes to its own record (the notices page is behind a feature flag).
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={
              expanded ? 'Ver menos avisos' : rest === 1 ? 'Ver otro aviso más' : `Ver ${rest} avisos más`
            }
            onClick={() => setExpanded((open) => !open)}
            className={cn(
              'min-h-8 shrink-0 rounded-full bg-mint px-2.5 py-0.5 text-[11px] font-extrabold text-[#F1EEDD]',
              FOCUS_RING,
            )}
          >
            {expanded ? 'Menos' : `+${rest}`}
          </button>
        )}
      </div>
      <ul className="mt-1">
        {rows.map((item) => {
          const high = highlightPriority(item) === 'high'
          // Debts and price notices say the reason on a second line (the title stays short).
          const debt =
            item.kind === 'debt_owe' ||
            item.kind === 'debt_owed' ||
            item.kind === 'subscription_increase' ||
            item.kind === 'subscription_reminder'
          return (
            <li key={item.key}>
              <Link
                to={item.to}
                title={text(item.subtitle)}
                className={cn(
                  'flex items-center gap-2 rounded-lg py-1.5 active:opacity-70',
                  FOCUS_RING,
                )}
              >
                <span
                  aria-hidden="true"
                  data-testid="priority-dot"
                  data-priority={high ? 'high' : 'normal'}
                  className={cn('size-2.5 shrink-0 rounded-full', high ? 'bg-[#E0A02B]' : 'bg-mint')}
                />
                <span className="sr-only">{high ? 'Prioridad alta: ' : 'Para revisar: '}</span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[13.5px] font-bold leading-tight">
                    {text(item.title)}
                  </span>
                  {debt && (
                    <span className="block truncate text-[12px] leading-tight text-text-muted">
                      {text(item.subtitle)}
                    </span>
                  )}
                </span>
                {item.action && (
                  <span className="shrink-0 text-[12px] font-semibold underline underline-offset-2">
                    {item.action}
                  </span>
                )}
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 opacity-70"
                  strokeWidth={2.4}
                />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function TodayHighlights({ placement }: { placement: HighlightsPlacement }) {
  return <TodayHighlightsCard highlights={useTodayHighlights()} placement={placement} />
}
