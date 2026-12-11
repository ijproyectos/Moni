import { formatMonthShortYear, monthNameOf } from '@/shared/lib/dates'
import { formatSaving } from '@/features/ahorros/domain/ahorros'
import { ProgressBar } from '@/shared/ui/kit'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { MoniPiggy } from './MoniPiggy'
import { barValue, exceededCents, missingCents, percentText, type SavingsGoal } from '../domain/savings'
import { simulate, type MonthlyRow, averageSaved } from '../domain/savingsPlan'

/** "A este ritmo, llegás en julio de 2027": only from the person's real recent savings in this goal. */
function paceLine(
  goal: SavingsGoal,
  today: string,
  rows: readonly MonthlyRow[] | null,
): { text: string; reached: boolean } | null {
  if (goal.status !== 'active') return null
  if (goal.reservedCents >= goal.targetCents) return null
  const average = rows ? averageSaved(goal.id, today, rows) : 0
  const sim = average > 0 ? simulate(goal, average, today) : null
  if (sim) {
    return {
      text: `A este ritmo, llegás en ${monthNameOf(sim.reachedMonth)} de ${sim.reachedMonth.slice(0, 4)}`,
      reached: true,
    }
  }
  if (goal.reservedCents === 0) return { text: 'Todavía sin aportes', reached: false }
  if (goal.targetDate) return { text: `Para ${formatMonthShortYear(goal.targetDate)}`, reached: false }
  return null
}

/**
 * A goal of the Menta design: the kitten that fills up, name and currency, "saved of target" in the goal's own currency
 * (never converted), a subtle bar, the percentage and what is missing. Amounts shrink before they would wrap.
 */
export function GoalRingCard({
  goal,
  today,
  rows,
  onOpen,
}: {
  goal: SavingsGoal
  today: string
  rows: readonly MonthlyRow[] | null
  onOpen: () => void
}) {
  const pace = paceLine(goal, today, rows)
  const value = barValue(goal)
  const exceeded = exceededCents(goal)
  const fmt = (cents: number) => formatSaving(cents, goal.currency)
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${goal.name}, ${percentText(goal)} reservado`}
      className={cn(
        'grid w-full grid-cols-[56px_minmax(0,1fr)] items-center gap-3 rounded-[28px] bg-card px-4 py-3.5 text-left',
        FOCUS_RING,
      )}
    >
      <MoniPiggy share={value} className="h-[64px] w-[56px]" />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[15.5px] font-semibold">{goal.name}</span>
            {goal.currency === 'USD' && (
              <span className="shrink-0 rounded-full bg-tint-green px-1.5 py-px text-[11px] font-extrabold text-ink">
                USD
              </span>
            )}
          </span>
          <span className="shrink-0 text-[14px] font-extrabold text-mint-ink">{percentText(goal)}</span>
        </span>
        <span className="whitespace-nowrap text-[clamp(12px,3.6vw,13.5px)] text-[#4F6157] dark:text-text-muted">
          <strong className="font-extrabold text-ink">{fmt(goal.reservedCents)}</strong> de {fmt(goal.targetCents)}
        </span>
        <ProgressBar value={value} className="!h-1.5" label={`Avance de ${goal.name}`} />
        <span
          className={cn(
            'truncate text-[12.5px] font-medium',
            pace?.reached || exceeded > 0 ? 'text-mint-ink' : 'text-text-muted',
          )}
        >
          {exceeded > 0
            ? `¡Superaste la meta por ${fmt(exceeded)}!`
            : (pace?.text ?? `Faltan ${fmt(missingCents(goal))}`)}
        </span>
      </span>
    </button>
  )
}
