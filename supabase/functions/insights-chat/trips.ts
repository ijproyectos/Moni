// get_trip_status: pure logic (no database, no Deno imports). tools.ts reads the caller's trips with their own JWT (RLS applies)
// and hands plain rows to these functions. Every number comes from here, never from the model.
//
// The "spent" definitions are the SAME ones the app and the encargos evaluator use (see private.assistant_watch_facts in
// supabase/migrations/20270111000000_assistant_watches.sql and src/features/trips/domain/tripFinance.ts valueIn()):
//   - personal trip: posted expenses linked to it (transactions.trip_id) plus its posted side expenses, each valued in the TRIP's
//     currency (the value fixed when it was saved, else the amount recorded in that currency, else not valued);
//   - group trip: every posted shared expense of the group (what the whole group spent, not only the caller's share).

import { cleanText, daysBetween, MAX_TRIPS_ANSWERED, money, toNumber } from './lib.ts'

export type TripKind = 'personal' | 'group'
export type TripCurrency = 'ARS' | 'USD'
export type TripState = 'upcoming' | 'ongoing' | 'ended'

export interface TripCandidate {
  kind: TripKind
  id: string
  name: string
  destination: string | null
  startsOn: string
  endsOn: string
  /** null = the trip has no budget. */
  budget: number | null
  currency: TripCurrency
}

export const MAX_TRIP_OPTIONS = 8

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Lowercase, no accents, letters and digits separated by single spaces ("Brasil 2026!" -> "brasil 2026"). */
export function normalizeTripName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Rows of trips / group_trips + groups to candidates; malformed rows (no id, bad dates) are dropped, archived ones too. */
export function toTripCandidates(personalRows: unknown, groupTripRows: unknown, groupRows: unknown): TripCandidate[] {
  const out: TripCandidate[] = []
  const list = (v: unknown): Record<string, unknown>[] =>
    (Array.isArray(v) ? v : []).filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
  const dateOf = (v: unknown) => (typeof v === 'string' && ISO_DATE.test(v.slice(0, 10)) ? v.slice(0, 10) : null)
  const budgetOf = (v: unknown) => {
    const n = v === null || v === undefined ? 0 : money(v)
    return n > 0 ? n : null
  }
  const currencyOf = (v: unknown): TripCurrency => (v === 'USD' ? 'USD' : 'ARS')
  for (const r of list(personalRows)) {
    const startsOn = dateOf(r.starts_on)
    const endsOn = dateOf(r.ends_on)
    if (typeof r.id !== 'string' || startsOn === null || endsOn === null || r.archived_at != null) continue
    out.push({
      kind: 'personal',
      id: r.id,
      name: cleanText(r.name, 60),
      destination: cleanText(r.destination, 60) || null,
      startsOn,
      endsOn,
      budget: budgetOf(r.budget),
      currency: currencyOf(r.currency),
    })
  }
  const groups = new Map<string, Record<string, unknown>>()
  for (const g of list(groupRows)) if (typeof g.id === 'string' && g.archived_at == null) groups.set(g.id, g)
  for (const r of list(groupTripRows)) {
    const group = typeof r.group_id === 'string' ? groups.get(r.group_id) : undefined
    const startsOn = dateOf(r.starts_on)
    const endsOn = dateOf(r.ends_on)
    if (!group || startsOn === null || endsOn === null) continue
    out.push({
      kind: 'group',
      id: String(r.group_id),
      name: cleanText(group.name, 60),
      destination: cleanText(r.destination, 60) || null,
      startsOn,
      endsOn,
      budget: budgetOf(r.budget),
      currency: currencyOf(r.currency),
    })
  }
  return out
}

export type TripSelection =
  | { status: 'ok'; picked: readonly TripCandidate[] }
  | { status: 'ambiguous' | 'not_found'; options: readonly TripCandidate[] }

/**
 * Which trips a question is about. With a name: exact match (name or destination, case and accent insensitive) first, then
 * partial; up to MAX_TRIPS_ANSWERED matches are all answered (a personal trip and a group with the same name), more are ambiguous.
 * Without a name: the one trip that has not ended yet; none or several -> ambiguous (the model asks which).
 */
export function selectTrips(candidates: readonly TripCandidate[], query: string | null, today: string): TripSelection {
  const q = normalizeTripName(query)
  if (q === '') {
    const open = candidates.filter((c) => c.endsOn >= today)
    const pool = open.length > 0 ? open : candidates
    if (pool.length === 0) return { status: 'not_found', options: [] }
    if (open.length === 1 || (open.length === 0 && pool.length === 1)) return { status: 'ok', picked: [pool[0] as TripCandidate] }
    return { status: 'ambiguous', options: pool }
  }
  const keys = (c: TripCandidate) => [normalizeTripName(c.name), normalizeTripName(c.destination)].filter((k) => k !== '')
  const exact = candidates.filter((c) => keys(c).includes(q))
  const partial = candidates.filter((c) => keys(c).some((k) => (q.length >= 3 && k.includes(q)) || (k.length >= 3 && q.includes(k))))
  const matches = exact.length > 0 ? exact : partial
  if (matches.length === 0) return { status: 'not_found', options: candidates }
  if (matches.length > MAX_TRIPS_ANSWERED) return { status: 'ambiguous', options: matches }
  return { status: 'ok', picked: matches }
}

export interface SpentResult {
  spent: number
  /** Rows that could not be valued in the trip's currency (a USD trip with a peso expense saved without a rate). */
  notValued: number
}

/** Personal trip spent, same rules as the watch facts (valueIn in tripFinance.ts). */
export function personalTripSpent(currency: TripCurrency, transactionRows: readonly unknown[], sideRows: readonly unknown[]): SpentResult {
  let spent = 0
  let notValued = 0
  const add = (value: number | null) => {
    if (value === null) notValued += 1
    else spent += value
  }
  for (const raw of transactionRows) {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    if (r.trip_amount != null) add(toNumber(r.trip_amount))
    else if (currency === 'USD') add(r.original_currency === 'USD' && toNumber(r.original_amount) > 0 ? toNumber(r.original_amount) : null)
    else add(toNumber(r.amount))
  }
  for (const raw of sideRows) {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    if (r.trip_amount != null) add(toNumber(r.trip_amount))
    else if (currency === 'USD') add(r.currency === 'USD' ? toNumber(r.amount) : null)
    else if (r.currency === 'ARS') add(toNumber(r.amount))
    else if (r.fx_rate != null) add(Math.round(toNumber(r.amount) * toNumber(r.fx_rate) * 100) / 100)
    else add(null)
  }
  return { spent: money(spent), notValued }
}

/** Group trip spent: the sum of the posted shared expenses of the group. */
export function groupTripSpent(rows: readonly unknown[]): SpentResult {
  const total = rows.reduce<number>((sum, raw) => sum + toNumber((raw as { amount?: unknown } | null)?.amount), 0)
  return { spent: money(total), notValued: 0 }
}

export function tripState(c: Pick<TripCandidate, 'startsOn' | 'endsOn'>, today: string): TripState {
  if (today < c.startsOn) return 'upcoming'
  if (today > c.endsOn) return 'ended'
  return 'ongoing'
}

/**
 * Thresholds of the deterministic verdict (pace.status). Compared in percentage POINTS between the budget used (percent_used)
 * and the share of the trip already elapsed (time_elapsed_percent):
 *   - percent_used <= elapsed - clearMarginPoints -> 'ahead' (clearly below the time elapsed);
 *   - percent_used <= elapsed + clearMarginPoints -> 'on_track' (within the margin, or below but not clearly);
 *   - above that but not over the budget -> 'tight'; spent > budget -> 'over_budget'.
 * The projection needs at least minDaysForProjection elapsed days (one day is too noisy).
 */
export const TRIP_PACE = { clearMarginPoints: 10, minDaysForProjection: 2 } as const

export type TripPaceStatus =
  'ahead' | 'on_track' | 'tight' | 'over_budget' | 'not_started' | 'ended_under' | 'ended_over'

export interface TripPace {
  status: TripPaceStatus
  projected_total?: number
  projected_over_budget?: boolean
}

/** The verdict of a trip, computed from the same numbers the model reads. null = no verdict (no budget or spent unknown). */
export function computeTripPace(args: {
  state: TripState
  budget: number | null
  spent: number | null
  daysElapsed: number
  daysTotal: number
}): TripPace | null {
  const { state, budget, spent, daysElapsed, daysTotal } = args
  if (budget === null || spent === null) return null
  if (state === 'upcoming') return { status: 'not_started' }
  if (state === 'ended') return { status: spent > budget ? 'ended_over' : 'ended_under' }
  const percentUsed = (spent / budget) * 100
  const elapsedPercent = (daysElapsed / daysTotal) * 100
  let status: TripPaceStatus
  if (spent > budget) status = 'over_budget'
  else if (percentUsed <= elapsedPercent - TRIP_PACE.clearMarginPoints) status = 'ahead'
  else if (percentUsed <= elapsedPercent + TRIP_PACE.clearMarginPoints) status = 'on_track'
  else status = 'tight'
  const pace: TripPace = { status }
  if (daysElapsed >= TRIP_PACE.minDaysForProjection) {
    const projected = money((spent / daysElapsed) * daysTotal)
    pace.projected_total = projected
    pace.projected_over_budget = projected > budget
  }
  return pace
}

export interface TripSpentInput {
  /** null = could not be computed (reason says why). */
  spent: number | null
  reason: 'group_trip_in_usd' | null
  notValued: number
  /** The page cap was reached: the figure is a lower bound. */
  truncated: boolean
}

/** One trip, as the model sees it. Dates: the days of the trip are inclusive; days_left counts today (1 = last day), like the app. */
export function shapeTripStatus(c: TripCandidate, input: TripSpentInput, today: string): Record<string, unknown> {
  const state = tripState(c, today)
  const daysTotal = daysBetween(c.startsOn, c.endsOn) + 1
  const daysLeft = state === 'ended' ? 0 : state === 'upcoming' ? daysTotal : daysBetween(today, c.endsOn) + 1
  const daysElapsed = state === 'upcoming' ? 0 : state === 'ended' ? daysTotal : daysBetween(c.startsOn, today) + 1
  const { spent } = input
  const remaining = spent !== null && c.budget !== null ? money(c.budget - spent) : null
  const out: Record<string, unknown> = {
    name: c.name,
    kind: c.kind,
    ...(c.destination ? { destination: c.destination } : {}),
    currency: c.currency,
    starts_on: c.startsOn,
    ends_on: c.endsOn,
    state,
    days_total: daysTotal,
    days_elapsed: daysElapsed,
    days_left: daysLeft,
    ...(state === 'upcoming' ? { days_until_start: daysBetween(today, c.startsOn) } : {}),
    budget: c.budget,
    ...(c.budget === null ? { no_budget: true } : {}),
    spent,
    ...(input.reason ? { spent_unavailable: input.reason } : {}),
    remaining,
    percent_used: spent !== null && c.budget !== null ? Math.round((spent / c.budget) * 1000) / 10 : null,
    over_budget: spent !== null && c.budget !== null ? spent > c.budget : null,
  }
  if (spent !== null && daysElapsed > 0) out.daily_average_spent = money(spent / daysElapsed)
  out.time_elapsed_percent = Math.round((daysElapsed / daysTotal) * 1000) / 10
  const pace = computeTripPace({ state, budget: c.budget, spent, daysElapsed, daysTotal })
  if (pace) out.pace = pace
  if (state === 'ongoing' && remaining !== null && remaining > 0 && daysLeft > 0) out.daily_allowance_left = Math.floor(remaining / daysLeft)
  if (input.notValued > 0) out.expenses_not_valued = input.notValued
  if (input.truncated) out.spent_is_lower_bound = true
  return out
}

/** The model-facing list of trips to choose from (names are typed by people: cleaned, no ids). */
export function shapeTripOptions(options: readonly TripCandidate[]): Record<string, unknown>[] {
  return options.slice(0, MAX_TRIP_OPTIONS).map((c) => ({
    name: c.name,
    kind: c.kind,
    ...(c.destination ? { destination: c.destination } : {}),
    starts_on: c.startsOn,
    ends_on: c.endsOn,
  }))
}
