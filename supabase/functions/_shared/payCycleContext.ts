// Calendar context a caller can use to adjust risk sensitivity: which "quincena" (half of the pay cycle since
// the last payday) today falls in, and whether one of Argentina's two mandatory "aguinaldo" (SAC) bonus
// windows (`finConfig.aguinaldoWindows`) is near. This is NOT a new risk model — it only describes the
// calendar. `adjustPaydayRiskSensitivity` below is a thin wrapper that nudges an already-computed
// `PaydayRiskFlag` (from `finSnapshot.ts`'s `assessPaydayRisk`) using this context, kept as a separate
// function instead of adding an optional parameter to `assessPaydayRisk` itself, because this phase does not
// touch any of `finSnapshot.ts`'s existing exports (see the Fase-2 task note) — it never recomputes the
// pace/shortfall math, only reads its result.
//
// Pure functions only, no Deno-specific globals, no npm imports — same convention as `finSnapshot.ts`, whose
// small date helpers are intentionally duplicated below rather than imported (see its own header note).

import { finConfig } from './finConfig.ts'
import type { PaceRiskSeverity, PaydayRiskFlag } from './finSnapshot.ts'

function daysInMonthUtc(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate()
}

function isoDate(year: number, month1to12: number, day: number): string {
  const clamped = Math.min(Math.max(day, 1), daysInMonthUtc(year, month1to12))
  return `${year}-${String(month1to12).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`
}

function parseIsoDate(date: string): { year: number; month: number; day: number } {
  const [y = 0, m = 1, d = 1] = date.slice(0, 10).split('-').map(Number)
  return { year: y, month: m, day: d }
}

function daysBetween(from: string, to: string): number {
  const a = parseIsoDate(from)
  const b = parseIsoDate(to)
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000)
}

export type Quincena = 'first' | 'second'

export interface PayCycleContext {
  /** "first" = the ~15 days right after the last payday; "second" = the ~15 days before the next one. */
  quincena: Quincena
  /** `true` when today is within `windowDays` of (and before) the nearest upcoming aguinaldo due date. */
  aguinaldoWindowNear: boolean
  /** Which half the near window belongs to; `null` when none is near. */
  nearAguinaldoHalf: 'first' | 'second' | null
  /** Days from today to the nearest upcoming aguinaldo due date (always defined, even when not "near"). */
  daysUntilNextAguinaldoDue: number
}

export interface PayCycleContextInput {
  today: string
  /** From `estimatePayday().lastPaydayOn`; `null` when there is not yet enough income history to know one —
   *  `quincena` then falls back to a plain calendar split (days 1-15 vs. the rest of the month). */
  lastPaydayOn: string | null
  /** How many days ahead of an aguinaldo due date counts as "near". Defaults to 10. */
  windowDays?: number
}

export function getPayCycleContext(input: PayCycleContextInput): PayCycleContext {
  const windowDays = input.windowDays ?? 10
  const quincena = computeQuincena(input.today, input.lastPaydayOn)
  const nearest = nearestAguinaldoDue(input.today)
  const aguinaldoWindowNear = nearest.days <= windowDays
  return {
    quincena,
    aguinaldoWindowNear,
    nearAguinaldoHalf: aguinaldoWindowNear ? nearest.half : null,
    daysUntilNextAguinaldoDue: nearest.days,
  }
}

function computeQuincena(today: string, lastPaydayOn: string | null): Quincena {
  if (lastPaydayOn === null) {
    return parseIsoDate(today).day <= 15 ? 'first' : 'second'
  }
  const daysSincePayday = daysBetween(lastPaydayOn, today)
  return daysSincePayday < 15 ? 'first' : 'second'
}

function nearestAguinaldoDue(today: string): { half: 'first' | 'second'; days: number } {
  const { year } = parseIsoDate(today)
  const candidates: { half: 'first' | 'second'; date: string }[] = [
    {
      half: 'first',
      date: isoDate(year, finConfig.aguinaldoWindows.first.dueMonth, finConfig.aguinaldoWindows.first.dueDay),
    },
    {
      half: 'second',
      date: isoDate(year, finConfig.aguinaldoWindows.second.dueMonth, finConfig.aguinaldoWindows.second.dueDay),
    },
    {
      half: 'first',
      date: isoDate(
        year + 1,
        finConfig.aguinaldoWindows.first.dueMonth,
        finConfig.aguinaldoWindows.first.dueDay,
      ),
    },
  ]
  const upcoming = candidates
    .map((c) => ({ ...c, days: daysBetween(today, c.date) }))
    .filter((c) => c.days >= 0)
    .sort((a, b) => a.days - b.days)
  // `upcoming` always has at least one entry: at most one of the two this-year dates can already be past,
  // and next year's first-half date is always still ahead.
  const nearest = upcoming[0]
  if (nearest === undefined) throw new Error('unreachable: no upcoming aguinaldo due date found')
  return nearest
}

/**
 * Nudges an already-computed `PaydayRiskFlag` using calendar context, WITHOUT recomputing its pace/shortfall
 * math: if an aguinaldo payment is imminent, a `watch`/`risk` flag is de-escalated one step (extra income is
 * about to land, so the same pace is less concerning); being in the second quincena with an existing `watch`
 * is escalated to `risk` (less runway is left before the current pace actually causes a shortfall). This is a
 * sensitivity adjustment, not a new risk model — it never invents a severity the base flag did not already
 * raise, and it never upgrades `none`.
 */
export function adjustPaydayRiskSensitivity(flag: PaydayRiskFlag, context: PayCycleContext): PaydayRiskFlag {
  let severity: PaceRiskSeverity = flag.severity
  if (context.aguinaldoWindowNear && severity !== 'none') {
    severity = severity === 'risk' ? 'watch' : 'none'
  } else if (context.quincena === 'second' && severity === 'watch') {
    severity = 'risk'
  }
  return { ...flag, severity }
}
