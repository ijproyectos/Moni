// Pure logic of the evaluate-watches Edge Function: the scheduled, DETERMINISTIC side of the assistant's standing tasks
// ("encargos"). No model call: the database computes the facts of each watch (same definitions as the app, see
// supabase/migrations/20270111000000_assistant_watches.sql), this file decides whether a threshold was NEWLY crossed, composes
// the Spanish message from fixed templates and drives the run with injected dependencies. Web-standard APIs only, so Vitest
// runs it from Node; the Deno wiring lives in index.ts.

import { isWatchKind, levelFor, WATCH_THRESHOLDS, type WatchKind } from '../_shared/assistantWatches.ts'
import { firstNameFrom } from '../_shared/firstName.ts'

/** At most this many encargo pushes per person per Argentina day (the rest waits for the next day, nothing is lost). */
export const MAX_WATCH_PUSHES_PER_DAY = 3
/** No pushes from 22:00 to 08:00 Argentina time: the run does nothing, so a crossing is told at 08:00. */
export const QUIET_START_HOUR = 22
export const QUIET_END_HOUR = 8
export const PAGE_SIZE = 200
export const MAX_PAGES = 25
/** Stop starting new pages when less than this is left of the run budget. */
export const MIN_TIME_LEFT_MS = 8_000
/** Same caps push-send applies (push-send/lib.ts TITLE_MAX / BODY_MAX). */
export const TITLE_MAX = 80
export const BODY_MAX = 240
const TARGET_NAME_MAX = 40

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ---------------------------------------------------------------------------------------------------------
// Rows coming from public.assistant_watch_batch

export interface WatchFacts {
  found: boolean
  reason: string | null
  target: 'trip' | 'group' | 'category' | 'goal' | null
  targetId: string | null
  name: string
  currency: 'ARS' | 'USD'
  spent: number
  amount: number
  /** "YYYY-MM", only for category limits. */
  period: string | null
  /** Category limits: level the daily budget reminder already pushed this month (0, 80 or 100). */
  alreadyPushedLevel: number
  /** Goals: the goal was marked completed. */
  completed: boolean
  /** Trips (personal or group): "YYYY-MM-DD" dates of the trip, null when the database did not send them. */
  startsOn: string | null
  endsOn: string | null
}

export interface WatchRow {
  id: string
  ownerId: string
  kind: WatchKind
  /** Exactly as stored: it is sent back unchanged for the compare-and-set. */
  lastState: Record<string, unknown>
  displayName: string | null
  hideDetails: boolean
  sentToday: number
  facts: WatchFacts
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(n) ? n : 0
}

/** Removes control characters and angle brackets, collapses whitespace and caps: names were typed by people. */
export function cleanName(value: unknown, max: number = TARGET_NAME_MAX): string {
  if (typeof value !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f<>«»]/g, ' ').replace(/\s+/g, ' ').trim()
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

function isoDateOrNull(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null
}

function parseFacts(raw: unknown): WatchFacts {
  const r = asRecord(raw)
  const target = r.target === 'trip' || r.target === 'group' || r.target === 'category' || r.target === 'goal' ? r.target : null
  return {
    found: r.found === true,
    reason: typeof r.reason === 'string' ? r.reason : null,
    target,
    targetId: typeof r.target_id === 'string' && UUID_RE.test(r.target_id) ? r.target_id.toLowerCase() : null,
    name: cleanName(r.name),
    currency: r.currency === 'USD' ? 'USD' : 'ARS',
    spent: num(r.spent),
    amount: num(r.amount),
    period: typeof r.period === 'string' && /^\d{4}-\d{2}$/.test(r.period) ? r.period : null,
    alreadyPushedLevel: num(r.already_pushed_level),
    completed: r.completed === true,
    startsOn: isoDateOrNull(r.starts_on),
    endsOn: isoDateOrNull(r.ends_on),
  }
}

/** Validates the batch JSON; malformed rows are dropped (never guessed). */
export function parseBatch(raw: unknown): WatchRow[] {
  if (!Array.isArray(raw)) return []
  const rows: WatchRow[] = []
  for (const item of raw) {
    const r = asRecord(item)
    if (typeof r.id !== 'string' || !UUID_RE.test(r.id)) continue
    if (typeof r.owner_id !== 'string' || !UUID_RE.test(r.owner_id)) continue
    if (!isWatchKind(r.kind)) continue
    if (typeof r.last_state !== 'object' || r.last_state === null || Array.isArray(r.last_state)) continue
    rows.push({
      id: r.id,
      ownerId: r.owner_id,
      kind: r.kind,
      lastState: r.last_state as Record<string, unknown>,
      displayName: typeof r.display_name === 'string' ? r.display_name : null,
      hideDetails: r.hide_details === true,
      sentToday: Math.max(0, Math.trunc(num(r.sent_today))),
      facts: parseFacts(r.facts),
    })
  }
  return rows
}

// ---------------------------------------------------------------------------------------------------------
// Decision: was a threshold newly crossed?

export type WatchStatus = 'active' | 'done'

export type WatchDecision =
  | { action: 'notify'; threshold: number; nextState: Record<string, unknown>; status: WatchStatus }
  /** The stored state changes without a push (target gone, new month, already pushed by the daily budget reminder). */
  | { action: 'update'; nextState: Record<string, unknown>; status: WatchStatus }
  /** Nothing new: only last_checked_at moves. */
  | { action: 'none' }

function storedLevel(state: Record<string, unknown>): number {
  const level = state.level
  return typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 100 ? level : 0
}

/**
 * Once per threshold: the stored level is the highest one already notified (or already true when the watch was created). A
 * category limit starts over every month. Jumping several thresholds at once sends ONE message, for the highest. A trip that
 * goes over its budget and a reached goal finish the watch; a category limit keeps watching the next months.
 */
export function decideWatch(row: WatchRow): WatchDecision {
  const { facts, kind } = row
  if (!facts.found) {
    return { action: 'update', nextState: { ...row.lastState, ended: facts.reason ?? 'missing' }, status: 'done' }
  }
  const isCategory = kind === 'category_month_limit'
  const newPeriod = isCategory && facts.period !== null && row.lastState.period !== facts.period
  const previous = newPeriod ? 0 : storedLevel(row.lastState)
  const level = kind === 'goal_reached' && facts.completed ? 100 : levelFor(kind, facts.spent, facts.amount)
  const top = Math.max(...WATCH_THRESHOLDS[kind])
  const nextLevel = Math.max(previous, level)
  const nextState: Record<string, unknown> = isCategory ? { level: nextLevel, period: facts.period } : { level: nextLevel }

  if (level > previous) {
    if (isCategory && facts.alreadyPushedLevel >= level) {
      return { action: 'update', nextState, status: 'active' }
    }
    return { action: 'notify', threshold: level, nextState, status: !isCategory && level >= top ? 'done' : 'active' }
  }
  if (newPeriod) return { action: 'update', nextState, status: 'active' }
  return { action: 'none' }
}

// ---------------------------------------------------------------------------------------------------------
// Message templates (Spanish, rioplatense, the assistant's voice)

export interface WatchMessage {
  title: string
  body: string
  url: string
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** Argentina is UTC-3 all year (no daylight saving). */
function argentinaDate(nowIso: string): Date {
  return new Date(new Date(nowIso).getTime() - 3 * 60 * 60 * 1000)
}

export function argentinaHourOf(nowIso: string): number {
  return argentinaDate(nowIso).getUTCHours()
}

export function isQuietHour(hour: number): boolean {
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR
}

/** "14:05" in Argentina time. */
export function argentinaClock(nowIso: string): string {
  const d = argentinaDate(nowIso)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/** Days left in the Argentina month, today included (1 on the last day). */
export function daysLeftInMonth(nowIso: string): number {
  const d = argentinaDate(nowIso)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  return last - d.getUTCDate() + 1
}

/** "YYYY-MM-DD" in Argentina time. */
function argentinaIsoDate(nowIso: string): string {
  return argentinaDate(nowIso).toISOString().slice(0, 10)
}

/**
 * Where a trip stands in time, only when it has dates and is under way (today is between its first and last day): the days left
 * counting today (1 = last day, like the app) and what is left to spend per remaining day (null when nothing is left). Pure.
 */
export function tripPacing(
  facts: Pick<WatchFacts, 'startsOn' | 'endsOn' | 'spent' | 'amount'>,
  nowIso: string,
): { daysLeft: number; perDay: number | null } | null {
  if (facts.startsOn === null || facts.endsOn === null) return null
  const today = argentinaIsoDate(nowIso)
  if (today < facts.startsOn || today > facts.endsOn) return null
  const daysLeft = Math.round((Date.parse(facts.endsOn) - Date.parse(today)) / 86_400_000) + 1
  const left = facts.amount - facts.spent
  return { daysLeft, perDay: left > 0 ? Math.floor(left / daysLeft) : null }
}

/** "$1.234.567" or "US$1.234": whole units, dot for thousands (same look as the rest of Moni's pushes). */
export function formatMoney(amount: number, currency: 'ARS' | 'USD'): string {
  const rounded = Math.round(Math.abs(amount))
  const withDots = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${currency === 'USD' ? 'US$' : '$'}${withDots}`
}

function clip(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

function capitalize(text: string): string {
  const chars = Array.from(text)
  return `${(chars[0] ?? '').toUpperCase()}${chars.slice(1).join('')}`
}

function deepLink(facts: WatchFacts): string {
  if (facts.target === 'category') return '/presupuesto'
  if (facts.targetId === null) return '/'
  if (facts.target === 'trip') return `/viajes/${facts.targetId}`
  if (facts.target === 'group') return `/grupos/${facts.targetId}`
  if (facts.target === 'goal') return `/metas/${facts.targetId}`
  return '/'
}

export const GENERIC_TITLE = 'Moni 🐱'
export const GENERIC_BODY = 'Hay novedades en algo que me pediste seguir. Abrí Moni para verlo.'

export interface ComposeInput {
  kind: WatchKind
  threshold: number
  facts: WatchFacts
  firstName: string | null
  hideDetails: boolean
  nowIso: string
}

/**
 * One push in the assistant's voice: the person's first name, what happened with the exact figures (only numbers the database
 * computed), when the figure is from, and ONE practical next step. With hide_details the text says nothing about money or the
 * target (it may be read on a lock screen).
 */
export function composeWatchMessage(input: ComposeInput): WatchMessage {
  const { facts, threshold, kind } = input
  const url = deepLink(facts)
  if (input.hideDetails) return { title: GENERIC_TITLE, body: GENERIC_BODY, url }

  const lead = (text: string) => (input.firstName ? `${input.firstName}, ${text}` : capitalize(text))
  const money = (value: number) => formatMoney(value, facts.currency)
  const name = facts.name || (kind === 'goal_reached' ? 'tu meta' : 'tu presupuesto')
  const at = `(dato de las ${argentinaClock(input.nowIso)})`
  const percent = facts.amount > 0 ? Math.floor((facts.spent * 100) / facts.amount) : 0
  const left = facts.amount - facts.spent
  let title: string
  let body: string

  if (kind === 'trip_budget') {
    const pacing = tripPacing(facts, input.nowIso)
    const daysText = pacing === null ? '' : pacing.daysLeft <= 1 ? 'hoy es el último día' : `faltan ${pacing.daysLeft} días`
    const perDay = pacing?.perDay != null ? `: unos ${money(pacing.perDay)} por día` : ''
    if (threshold >= 100) {
      title = '✈️ Te pasaste del presupuesto del viaje'
      body = lead(
        `te pasaste del presupuesto de «${name}»: llevás ${money(facts.spent)} de ${money(facts.amount)}, ${money(-left)} de más ${at}. ${pacing === null ? 'Si el plan cambió, podés subir el presupuesto desde el viaje.' : `${capitalize(daysText)}; si el plan cambió, podés subir el presupuesto.`}`,
      )
    } else if (threshold >= 80) {
      title = `✈️ Viaje: ${percent}% del presupuesto`
      body = lead(
        `ya usaste el ${percent}% del presupuesto de «${name}»: ${money(facts.spent)} de ${money(facts.amount)} ${at}. Te quedan ${money(left)}${pacing === null ? '; conviene frenar los gastos grandes que no sean imprescindibles.' : ` y ${daysText}${perDay}.`}`,
      )
    } else {
      title = '✈️ Viaje: mitad del presupuesto'
      body = lead(
        `ya usaste el ${percent}% del presupuesto de «${name}»: ${money(facts.spent)} de ${money(facts.amount)} ${at}. Te quedan ${money(left)}${pacing === null ? '; en el viaje ves en qué se fue.' : ` y ${daysText}${perDay}.`}`,
      )
    }
  } else if (kind === 'category_month_limit') {
    const month = facts.period ? MONTHS[Number(facts.period.slice(5, 7)) - 1] ?? 'este mes' : 'este mes'
    if (threshold >= 100) {
      title = `Te pasaste del límite de ${name}`
      body = lead(
        `te pasaste de tu límite de «${name}» de ${month}: llevás ${money(facts.spent)} de ${money(facts.amount)}, ${money(-left)} de más ${at}. Si fue algo puntual, tranqui; si se repite, revisá el límite en Presupuesto.`,
      )
    } else {
      const days = daysLeftInMonth(input.nowIso)
      const rest = days <= 1 ? 'para hoy, último día del mes' : `para los ${days} días que faltan del mes`
      title = `${name}: ${percent}% del límite`
      body = lead(
        `ya usaste el ${percent}% de tu límite de «${name}» de ${month}: ${money(facts.spent)} de ${money(facts.amount)} ${at}. Te quedan ${money(left)} ${rest}.`,
      )
    }
  } else {
    title = '🎉 ¡Meta cumplida!'
    body = lead(
      `llegaste a tu meta «${name}»: juntaste ${money(facts.spent)} de ${money(facts.amount)} ${at}. Cuando quieras, cerrala o ponele un objetivo nuevo desde Metas.`,
    )
  }
  return { title: clip(title, TITLE_MAX), body: clip(body, BODY_MAX), url }
}

// ---------------------------------------------------------------------------------------------------------
// Request: secret and body

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

/** Constant-time comparison of digests (same pattern as push-send / generate-insight-push). Missing values never match. */
export async function verifyWatchSecret(header: string | null, expected: string | undefined): Promise<boolean> {
  if (!header || !expected) return false
  const [a, b] = await Promise.all([sha256(header), sha256(expected)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 1)
  return diff === 0
}

/** True when the header matches ANY of the expected secrets (admin + cron), each one compared. */
export async function verifyAnyWatchSecret(header: string | null, expected: ReadonlyArray<string | undefined>): Promise<boolean> {
  const results = await Promise.all(expected.map((secret) => verifyWatchSecret(header, secret)))
  return results.some(Boolean)
}

/** The body is exactly `{ "job": "evaluate_watches" }`. */
export function parseEvaluateJob(input: unknown): { ok: true } | { ok: false; reason: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, reason: 'invalid_body' }
  const raw = input as Record<string, unknown>
  if (raw.job !== 'evaluate_watches') return { ok: false, reason: 'invalid_job' }
  if (Object.keys(raw).some((key) => key !== 'job')) return { ok: false, reason: 'invalid_body' }
  return { ok: true }
}

// ---------------------------------------------------------------------------------------------------------
// The run

export interface RecordInput {
  watchId: string
  prevState: Record<string, unknown>
  nextState: Record<string, unknown>
  status: WatchStatus
  /** Not null only when a push is being sent now. */
  threshold: number | null
}

export interface EvaluateDeps {
  nowIso: string
  /** One page of public.assistant_watch_batch (raw JSON). Rejects on a database error. */
  loadBatch(after: string | null, limit: number): Promise<unknown>
  /** public.record_assistant_watch_check: false when another run already changed the watch. Rejects on a database error. */
  record(input: RecordInput): Promise<boolean>
  /** Delivers one push to the owner's devices; true when at least one device got it. Never rejects. */
  sendPush(ownerId: string, message: WatchMessage): Promise<boolean>
  /** Milliseconds left of the run budget. */
  timeLeftMs(): number
  log?(label: string): void
}

export interface EvaluateSummary {
  skipped: 'quiet_hours' | null
  checked: number
  notified: number
  delivered: number
  updated: number
  rateLimited: number
  conflicts: number
  failed: number
}

export async function runEvaluation(deps: EvaluateDeps): Promise<EvaluateSummary> {
  const summary: EvaluateSummary = {
    skipped: null,
    checked: 0,
    notified: 0,
    delivered: 0,
    updated: 0,
    rateLimited: 0,
    conflicts: 0,
    failed: 0,
  }
  if (isQuietHour(argentinaHourOf(deps.nowIso))) return { ...summary, skipped: 'quiet_hours' }

  const sentByOwner = new Map<string, number>()
  let after: string | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    if (deps.timeLeftMs() < MIN_TIME_LEFT_MS) break
    let rows: WatchRow[]
    let rawLength: number
    try {
      const raw = await deps.loadBatch(after, PAGE_SIZE)
      rawLength = Array.isArray(raw) ? raw.length : 0
      rows = parseBatch(raw)
      const last = Array.isArray(raw) ? asRecord(raw[raw.length - 1]).id : undefined
      after = typeof last === 'string' ? last : after
    } catch {
      deps.log?.('evaluate-watches: batch failed')
      summary.failed++
      break
    }
    for (const row of rows) {
      summary.checked++
      const decision = decideWatch(row)
      try {
        if (decision.action === 'notify') {
          const sent = sentByOwner.get(row.ownerId) ?? row.sentToday
          if (sent >= MAX_WATCH_PUSHES_PER_DAY) {
            summary.rateLimited++
            continue
          }
          const claimed = await deps.record({
            watchId: row.id,
            prevState: row.lastState,
            nextState: decision.nextState,
            status: decision.status,
            threshold: decision.threshold,
          })
          if (!claimed) {
            summary.conflicts++
            continue
          }
          sentByOwner.set(row.ownerId, sent + 1)
          summary.notified++
          const message = composeWatchMessage({
            kind: row.kind,
            threshold: decision.threshold,
            facts: row.facts,
            firstName: firstNameFrom(row.displayName),
            hideDetails: row.hideDetails,
            nowIso: deps.nowIso,
          })
          if (await deps.sendPush(row.ownerId, message)) summary.delivered++
        } else {
          const nextState = decision.action === 'update' ? decision.nextState : row.lastState
          const status = decision.action === 'update' ? decision.status : 'active'
          const ok = await deps.record({ watchId: row.id, prevState: row.lastState, nextState, status, threshold: null })
          if (!ok) summary.conflicts++
          else if (decision.action === 'update') summary.updated++
        }
      } catch {
        deps.log?.('evaluate-watches: record failed')
        summary.failed++
      }
    }
    if (rawLength < PAGE_SIZE) break
  }
  return summary
}
