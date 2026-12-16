// Pure, testable logic for generate-insight-push (Fase 3 of the AI-push effort): turns the already-computed
// `_shared/finSnapshot.ts` signals into AT MOST ONE ranked, deduplicated, templated push per user per run.
// Web-standard APIs only (no Deno imports), so Vitest runs this from the Node project exactly like
// `push-send/lib.ts` and `finSnapshot.test.ts` already do. index.ts does all the Supabase/HTTP plumbing and
// injects it here as plain functions (same dependency-injection shape as push-send/lib.ts's `runPlusExpiryJob`).

import type {
  AntExpensesSummary,
  PaydayRiskFlag,
  SubscriptionIncrease,
  SuggestedAction,
  UnusualCategorySpending,
} from '../_shared/finSnapshot.ts'
import { insightPushConfig, type InsightPushConfig } from './config.ts'
import {
  buildCandidateFacts,
  buildWeeklyFacts,
  type PersonalizationMeta,
  type PersonalizeFn,
  type PersonalizeOutcome,
  type PushFacts,
} from './personalize.ts'

// ---------------------------------------------------------------------------------------------------------
// Small local date/format helpers (intentionally duplicated rather than imported from finSnapshot.ts, which
// does not export them — same "zero cross-module coupling" convention _shared/http.ts and finSnapshot.ts
// already document for themselves).

function parseIsoDate(date: string): { year: number; month: number; day: number } {
  const [y = 0, m = 1, d = 1] = date.slice(0, 10).split('-').map(Number)
  return { year: y, month: m, day: d }
}

/** Whole days from `from` to `to` (positive when `to` is later), both "YYYY-MM-DD". */
export function daysBetween(from: string, to: string): number {
  const a = parseIsoDate(from)
  const b = parseIsoDate(to)
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000)
}

/** Adds (or subtracts, with a negative count) whole days to an ISO-8601 timestamp or date string. */
export function addDaysToIso(iso: string, days: number): string {
  const d = new Date(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString()
}

/** Argentina has a fixed UTC-3 offset year-round (no daylight saving), so this needs no timezone database. */
export function argentinaHourOf(nowIso: string): number {
  const utcHour = new Date(nowIso).getUTCHours()
  return (utcHour + 24 - 3) % 24
}

/** "$15.000" — integer pesos with a thousands separator, no decimals (push copy only needs the rounded figure;
 *  `finSnapshot.ts`'s numbers are already `round2`-ed pesos). */
export function formatPesosShort(amount: number): string {
  const rounded = Math.round(Math.abs(amount))
  const withDots = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `$${withDots}`
}

// ---------------------------------------------------------------------------------------------------------
// 1. Insight candidates — an easily-extensible array of small builder functions, one per signal.
//
// Add debt-strategy candidates here once Fase 2 ships (e.g. "pagando primero la tarjeta X ahorrás $Y de
// interés este año", sourced from the new debt-payoff module) — append one more entry to `candidateBuilders`
// below, each follows the exact same `CandidateBuilder` shape. Do not build one yet: Fase 2 is still in
// progress and its module does not exist at the time this file was written.

export type InsightKind =
  | 'payday_risk'
  | 'unusual_category'
  | 'subscription_increase'
  | 'ant_expenses'
  | 'savings_opportunity'
  | 'subscription_reminder'

export interface InsightCandidateBase {
  dedupKey: string
  /** Estimated monthly pesos this candidate is worth to the person; the main input to `scoreCandidate`. */
  estimatedValuePesos: number
  /** 0-100 secondary signal (how severe / how far from normal), folded into the score via
   *  `InsightPushConfig.severityPesosPerPoint`. */
  severityScore: number
  /** A real in-app route (see src/app/router.tsx), not an invented path. */
  url: string
}

export type InsightCandidate =
  | (InsightCandidateBase & {
      kind: 'payday_risk'
      ctx: { shortfallPesos: number; daysUntilPayday: number }
    })
  | (InsightCandidateBase & {
      kind: 'unusual_category'
      ctx: { categoryName: string; extraPesos: number; percent: number }
    })
  | (InsightCandidateBase & {
      kind: 'subscription_increase'
      ctx: { subscriptionName: string; percent: number; extraPesos: number }
    })
  | (InsightCandidateBase & { kind: 'ant_expenses'; ctx: { topLabel: string; savingsPesos: number } })
  | (InsightCandidateBase & { kind: 'savings_opportunity'; ctx: { amountPesos: number } })
  /** A reminder the person ASKED for ("Recordarme antes de renovar"). Carries no figure, name or merchant: its text is
   *  always generic. The only subscription push that exists. */
  | (InsightCandidateBase & { kind: 'subscription_reminder'; ctx: Record<string, never> })

export interface InsightDeepLinks {
  paydayRisk: string
  unusualCategory: string
  subscriptions: string
  ants: string
}

export interface CandidateBuilderInput {
  today: string
  /** From `assessPaydayRisk`, paired with the projected payday date it was measured against (from
   *  `estimatePayday().nextPaydayOn`). Either null when there is not enough income history to project one. */
  paydayRisk: PaydayRiskFlag | null
  nextPaydayOn: string | null
  /** From `detectUnusualCategorySpending`, already ranked (largest extra first). */
  unusual: readonly UnusualCategorySpending[]
  /** From `detectSubscriptionIncreases`. */
  subscriptionIncreases: readonly SubscriptionIncrease[]
  /** From `summarizeAntExpenses`. */
  ants: AntExpensesSummary | null
  /** From `buildSuggestedActions`, already ranked (largest saving first). */
  suggestedActions: readonly SuggestedAction[]
  urls: InsightDeepLinks
  /** A reminder the person requested whose day has arrived (already checked against an active subscription). Absent or
   *  null means there is none: with no reminder this feature sends nothing new. */
  dueReminder?: { eventKey: string } | null
}

/** In-app path a reminder push opens. The event key rides along so the app can look the reminder up AFTER authenticating
 *  (it holds only opaque ids, never an amount or a name); an unknown event or another account lands on the generic center. */
export const REMINDER_PUSH_PATH = '/'
export function reminderPushUrl(eventKey: string): string {
  return `${REMINDER_PUSH_PATH}?aviso=${eventKey}`
}

type CandidateBuilder = (input: CandidateBuilderInput) => InsightCandidate | null

const PAYDAY_RISK_SEVERITY: Record<PaydayRiskFlag['severity'], number> = { none: 0, watch: 55, risk: 100 }

const candidateBuilders: readonly CandidateBuilder[] = [
  // 1. Payday risk: at the current pace, will the balance last until the next projected payday?
  (input) => {
    if (input.paydayRisk === null || input.nextPaydayOn === null) return null
    if (input.paydayRisk.severity === 'none') return null
    const daysUntilPayday = Math.max(1, daysBetween(input.today, input.nextPaydayOn))
    return {
      kind: 'payday_risk',
      dedupKey: `payday:${input.nextPaydayOn}`,
      estimatedValuePesos: input.paydayRisk.projectedShortfallPesos,
      severityScore: PAYDAY_RISK_SEVERITY[input.paydayRisk.severity],
      url: input.urls.paydayRisk,
      ctx: { shortfallPesos: input.paydayRisk.projectedShortfallPesos, daysUntilPayday },
    }
  },
  // 2. Unusual spending: the single biggest anomaly this month (already ranked by detectUnusualCategorySpending).
  (input) => {
    const top = input.unusual[0]
    if (!top) return null
    return {
      kind: 'unusual_category',
      dedupKey: `unusual:${top.categoryId}`,
      estimatedValuePesos: top.extraPesos,
      severityScore: Math.min(100, top.percent),
      url: input.urls.unusualCategory,
      ctx: { categoryName: top.categoryName, extraPesos: top.extraPesos, percent: top.percent },
    }
  },
  // 3. (Removed on purpose.) A subscription price increase is NO LONGER pushed on its own: it lives in the app (Inicio and the
  // notice center). The only subscription push is the reminder the person asked for (builder 6).
  // 4. Ant expenses: small recurring purchases worth trimming.
  (input) => {
    if (input.ants === null || input.ants.potentialMonthlySavingsPesos === null) return null
    return {
      kind: 'ant_expenses',
      dedupKey: `ants:${input.today.slice(0, 7)}`,
      estimatedValuePesos: input.ants.potentialMonthlySavingsPesos,
      severityScore: Math.min(100, input.ants.shareOfExpensesPercent ?? 0),
      url: input.urls.ants,
      ctx: { topLabel: input.ants.topLabel ?? 'compras chicas', savingsPesos: input.ants.potentialMonthlySavingsPesos },
    }
  },
  // 5. Generic savings opportunity: the single biggest item buildSuggestedActions found, whatever kind it is.
  // Because only ONE candidate ever ships per run (see pickSendableCandidate), this deliberately overlaps with
  // #2/#3/#4 above (buildSuggestedActions is literally derived from those same three detectors) — there is no
  // duplicate-push risk from that overlap. Its real purpose is forward-compatibility: it is the generic landing
  // spot for any FUTURE SuggestedActionKind that does not yet have its own dedicated candidate above (e.g. once
  // Fase 2's debt-strategy actions start feeding buildSuggestedActions, they will surface here automatically,
  // generically, before anyone writes a dedicated candidate builder for them).
  (input) => {
    // A subscription increase is not pushed unless the person asked for a reminder, so it is not a push candidate here.
    const top = input.suggestedActions.find((a) => a.kind !== 'review_subscription_increase')
    if (!top) return null
    const url =
      top.kind === 'reduce_ant_expenses'
        ? input.urls.ants
        : input.urls.unusualCategory
    return {
      kind: 'savings_opportunity',
      dedupKey: `savings:${top.kind}:${top.targetId}`,
      estimatedValuePesos: top.potentialMonthlySavingsPesos,
      severityScore: 0,
      url,
      ctx: { amountPesos: top.potentialMonthlySavingsPesos },
    }
  },
  // 6. A reminder the person requested, whose day has arrived. Inert without one.
  (input) => {
    const reminder = input.dueReminder
    if (!reminder) return null
    return {
      kind: 'subscription_reminder',
      dedupKey: reminder.eventKey,
      estimatedValuePesos: 0,
      severityScore: 0,
      url: reminderPushUrl(reminder.eventKey),
      ctx: {},
    }
  },
]

export function buildInsightCandidates(input: CandidateBuilderInput): InsightCandidate[] {
  const out: InsightCandidate[] = []
  for (const build of candidateBuilders) {
    const candidate = build(input)
    if (candidate) out.push(candidate)
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------
// 2. Relevance scoring, dedup, frequency caps and quiet hours.

/** Blends estimated monthly pesos with the 0-100 severity signal onto one comparable scale. */
export function scoreCandidate(candidate: InsightCandidate, cfg: InsightPushConfig = insightPushConfig): number {
  // A requested reminder is not a "value" judgement: it always clears the threshold and goes first.
  if (candidate.kind === 'subscription_reminder') return Number.MAX_SAFE_INTEGER
  return candidate.estimatedValuePesos + candidate.severityScore * cfg.severityPesosPerPoint
}

export interface InsightLogRow {
  insight_kind: string
  dedup_key: string
  sent_at: string
  template_index: number
}

/** True when the same (kind, dedup_key) was already logged within `dedupWindowDays` of `nowIso`. */
export function isDeduped(
  logRows: readonly InsightLogRow[],
  candidate: InsightCandidate,
  nowIso: string,
  dedupWindowDays: number,
): boolean {
  const cutoff = addDaysToIso(nowIso, -dedupWindowDays)
  return logRows.some(
    (r) => r.insight_kind === candidate.kind && r.dedup_key === candidate.dedupKey && r.sent_at >= cutoff,
  )
}

/** Highest-scoring candidate that both clears `minValueThresholdPesos` and is not currently deduped; null when
 *  nothing qualifies — "mejor 1 push excelente que 3 mediocres", so at most one candidate is ever returned. */
export function pickSendableCandidate(
  candidates: readonly InsightCandidate[],
  logRows: readonly InsightLogRow[],
  nowIso: string,
  cfg: InsightPushConfig = insightPushConfig,
): InsightCandidate | null {
  const eligible = candidates
    .filter((c) => !isDeduped(logRows, c, nowIso, cfg.dedupWindowDays))
    .map((c) => ({ candidate: c, score: scoreCandidate(c, cfg) }))
    .filter((x) => x.score >= cfg.minValueThresholdPesos)
    .sort((a, b) => b.score - a.score)
  return eligible[0]?.candidate ?? null
}

/** True while the Argentina local hour falls in the configured quiet-hours window (handles wraparound past
 *  midnight, e.g. 22 -> 9). */
export function isWithinQuietHours(
  argentinaHour: number,
  cfg: Pick<InsightPushConfig, 'quietHoursStartHour' | 'quietHoursEndHour'> = insightPushConfig,
): boolean {
  const { quietHoursStartHour: start, quietHoursEndHour: end } = cfg
  if (start === end) return false
  return start < end ? argentinaHour >= start && argentinaHour < end : argentinaHour >= start || argentinaHour < end
}

/** True once this stream (independent of Moni's other scheduled pushes) has already hit its per-day or
 *  per-week cap, counting every logged insight_kind (any kind — the cap is on how many pushes this stream
 *  sends in total, not per kind). */
export function isOverFrequencyCap(
  logRows: readonly InsightLogRow[],
  nowIso: string,
  cfg: Pick<InsightPushConfig, 'maxPerDay' | 'maxPerWeek'> = insightPushConfig,
): boolean {
  const oneDayAgo = addDaysToIso(nowIso, -1)
  const sevenDaysAgo = addDaysToIso(nowIso, -7)
  const perDay = logRows.filter((r) => r.sent_at >= oneDayAgo).length
  const perWeek = logRows.filter((r) => r.sent_at >= sevenDaysAgo).length
  return perDay >= cfg.maxPerDay || perWeek >= cfg.maxPerWeek
}

export type InsightDecision =
  | { send: true; candidate: InsightCandidate }
  | { send: false; reason: 'quiet_hours' | 'frequency_cap' | 'no_eligible_candidate' }

export function decideInsightPush(args: {
  candidates: readonly InsightCandidate[]
  logRows: readonly InsightLogRow[]
  nowIso: string
  argentinaHour: number
  cfg?: InsightPushConfig
}): InsightDecision {
  const cfg = args.cfg ?? insightPushConfig
  if (isWithinQuietHours(args.argentinaHour, cfg)) return { send: false, reason: 'quiet_hours' }
  if (isOverFrequencyCap(args.logRows, args.nowIso, cfg)) return { send: false, reason: 'frequency_cap' }
  const candidate = pickSendableCandidate(args.candidates, args.logRows, args.nowIso, cfg)
  if (!candidate) return { send: false, reason: 'no_eligible_candidate' }
  return { send: true, candidate }
}

/** The most recent logged `template_index` for this kind, or null when it has never been sent — used to rotate
 *  to a different phrasing next time instead of repeating the last one. */
export function lastTemplateIndexFor(logRows: readonly InsightLogRow[], kind: string): number | null {
  const matching = logRows.filter((r) => r.insight_kind === kind).sort((a, b) => (a.sent_at < b.sent_at ? 1 : -1))
  return matching[0]?.template_index ?? null
}

/** By-last-used round robin (not random, so it stays testable/deterministic): the template after whichever was
 *  used last, wrapping back to the first. */
export function pickNextTemplateIndex(lastUsedIndex: number | null, templateCount: number): number {
  if (templateCount <= 0) return 0
  if (lastUsedIndex === null) return 0
  return (lastUsedIndex + 1) % templateCount
}

// ---------------------------------------------------------------------------------------------------------
// 3. Message templates — Spanish rioplatense, Moni's warm cat personality (same register as
// `push_debt_reminder`'s "🐱 Moni te recuerda" / "Tenés $X pendientes con {name}", 20261123000000_debt_
// reminder_push.sql). Always names a concrete number, the reason it matters, and the push opens `url` on tap
// (same convention as every other push in this codebase — the body text never spells out the link itself).
// At least 2 variants per kind, rotated by `pickNextTemplateIndex` so the copy does not feel robotic.

export interface InsightMessage {
  title: string
  body: string
  url: string
}

type TemplateOf<K extends InsightCandidate['kind']> = (
  ctx: Extract<InsightCandidate, { kind: K }>['ctx'],
) => { title: string; body: string }

const PAYDAY_RISK_TEMPLATES: readonly TemplateOf<'payday_risk'>[] = [
  (ctx) => ({
    title: '🐱 Moni te avisa',
    body: `Al ritmo actual podrías quedar ${formatPesosShort(ctx.shortfallPesos)} corto antes de cobrar, en ${ctx.daysUntilPayday} días. Un vistazo a tu presupuesto puede ayudarte a llegar.`,
  }),
  (ctx) => ({
    title: '🐱 Ojo con el bolsillo',
    body: `Faltan ${ctx.daysUntilPayday} días para cobrar y el gasto viene fuerte: así seguís, podrías faltarte ${formatPesosShort(ctx.shortfallPesos)}. Revisá en qué frenar.`,
  }),
]

const UNUSUAL_CATEGORY_TEMPLATES: readonly TemplateOf<'unusual_category'>[] = [
  (ctx) => ({
    title: '🐱 Moni notó algo',
    body: `Gastaste ${formatPesosShort(ctx.extraPesos)} más de lo normal en ${ctx.categoryName} (+${ctx.percent}%). Un vistazo rápido puede ayudarte a cortarlo a tiempo.`,
  }),
  (ctx) => ({
    title: `🐱 Se movió ${ctx.categoryName}`,
    body: `Vas ${ctx.percent}% arriba de tu promedio ahí: unos ${formatPesosShort(ctx.extraPesos)} extra este mes. Echale un ojo.`,
  }),
]

const SUBSCRIPTION_INCREASE_TEMPLATES: readonly TemplateOf<'subscription_increase'>[] = [
  (ctx) => ({
    title: '🐱 Subió una suscripción',
    body: `${ctx.subscriptionName} te subió ${ctx.percent}%, unos ${formatPesosShort(ctx.extraPesos)} más por mes. Capaz vale la pena revisarla.`,
  }),
  (ctx) => ({
    title: '🐱 Moni te cuenta',
    body: `¿Viste que ${ctx.subscriptionName} ahora cuesta ${ctx.percent}% más (${formatPesosShort(ctx.extraPesos)} extra al mes)? Buen momento para decidir si la seguís.`,
  }),
]

const ANT_EXPENSES_TEMPLATES: readonly TemplateOf<'ant_expenses'>[] = [
  (ctx) => ({
    title: '🐱 Gastos hormiga',
    body: `Entre compras chicas como "${ctx.topLabel}" podrías liberar unos ${formatPesosShort(ctx.savingsPesos)} por mes si les bajás un poco.`,
  }),
  (ctx) => ({
    title: '🐱 Un hormiguero activo',
    body: `Las compras chiquitas (como "${ctx.topLabel}") suman bastante: cortando la mitad ahorrarías ${formatPesosShort(ctx.savingsPesos)} este mes.`,
  }),
]

const SAVINGS_OPPORTUNITY_TEMPLATES: readonly TemplateOf<'savings_opportunity'>[] = [
  (ctx) => ({
    title: '🐱 Moni encontró algo',
    body: `Hay hasta ${formatPesosShort(ctx.amountPesos)} por mes para ahorrar ajustando esto. Dale un vistazo cuando puedas.`,
  }),
  (ctx) => ({
    title: '🐱 Un ahorro posible',
    body: `Detecté algo que podría liberarte ${formatPesosShort(ctx.amountPesos)} al mes. Vale la pena mirarlo.`,
  }),
]

/** Generic by construction: no amount, name or merchant ever goes in a reminder. */
const SUBSCRIPTION_REMINDER_TEMPLATES: readonly TemplateOf<'subscription_reminder'>[] = [
  () => ({ title: 'Tenés un recordatorio pendiente', body: 'Abrí Moni para revisarlo' }),
]

const TEMPLATES: { [K in InsightCandidate['kind']]: readonly TemplateOf<K>[] } = {
  payday_risk: PAYDAY_RISK_TEMPLATES,
  unusual_category: UNUSUAL_CATEGORY_TEMPLATES,
  subscription_increase: SUBSCRIPTION_INCREASE_TEMPLATES,
  ant_expenses: ANT_EXPENSES_TEMPLATES,
  savings_opportunity: SAVINGS_OPPORTUNITY_TEMPLATES,
  subscription_reminder: SUBSCRIPTION_REMINDER_TEMPLATES,
}

export function templateCountFor(kind: InsightKind): number {
  return TEMPLATES[kind].length
}

export function composeMessage(candidate: InsightCandidate, templateIndex: number): InsightMessage {
  const templates = TEMPLATES[candidate.kind] as readonly TemplateOf<typeof candidate.kind>[]
  const index = ((templateIndex % templates.length) + templates.length) % templates.length
  const { title, body } = (templates[index] as TemplateOf<typeof candidate.kind>)(candidate.ctx as never)
  return { title, body, url: candidate.url }
}

// ---------------------------------------------------------------------------------------------------------
// 4. Weekly value summary ("Esta semana Moni te ayudó a ahorrar/evitar $X").
//
// HONESTY NOTE: this is a rough, DOCUMENTED-AS-APPROXIMATE heuristic, not a verified, realized saving — Moni
// never confirms the person actually acted on a suggestion, it only knows what it flagged. Treat the resulting
// number as a motivational estimate for push copy, never as a financial claim.

const WEEKS_PER_MONTH = 4.33

export interface WeeklySummaryInput {
  /** This week's ant-expense total (e.g. `get_weekly_digest(p_owner).antsTotalCents / 100`). */
  antsWeekTotalPesos: number
  /** `extraPesos` of every unusual-category hit detected so far this month (monthly detector, spread below). */
  unusualExtraPesosThisMonth: readonly number[]
  /** `monthlyExtraCostPesos` of every subscription increase detected so far this month (monthly detector). */
  subscriptionMonthlyExtraPesosThisMonth: readonly number[]
}

/** Half of the week's ant total (same "cut half of it" heuristic as `summarizeAntExpenses`) plus the monthly
 *  detectors' totals spread evenly over an average month's ~4.33 weeks, since those run on monthly data. */
export function estimateWeeklyValuePesos(input: WeeklySummaryInput): number {
  const antsShare = Math.max(0, input.antsWeekTotalPesos) / 2
  const monthlySpread = (amounts: readonly number[]) =>
    amounts.reduce((sum, a) => sum + Math.max(0, a), 0) / WEEKS_PER_MONTH
  return Math.round(
    antsShare +
      monthlySpread(input.unusualExtraPesosThisMonth) +
      monthlySpread(input.subscriptionMonthlyExtraPesosThisMonth),
  )
}

const WEEKLY_SUMMARY_TEMPLATES: readonly ((ctx: { amountPesos: number }) => { title: string; body: string })[] = [
  (ctx) => ({
    title: '🐱 Tu semana con Moni',
    body: `Esta semana te ayudé a identificar cerca de ${formatPesosShort(ctx.amountPesos)} en ahorros posibles. ¡Vamos por más la próxima!`,
  }),
  (ctx) => ({
    title: '🐱 Resumen semanal',
    body: `Entre hormigas y gastos fuera de lo normal, esta semana rondaste ${formatPesosShort(ctx.amountPesos)} de ahorro potencial. Seguimos así.`,
  }),
]

export function weeklySummaryTemplateCount(): number {
  return WEEKLY_SUMMARY_TEMPLATES.length
}

export function composeWeeklySummaryMessage(amountPesos: number, templateIndex: number, url: string): InsightMessage {
  const templates = WEEKLY_SUMMARY_TEMPLATES
  const index = ((templateIndex % templates.length) + templates.length) % templates.length
  const { title, body } = templates[index]({ amountPesos })
  return { title, body, url }
}

// ---------------------------------------------------------------------------------------------------------
// 5. Secret check and job-body parsing for index.ts (same constant-time pattern as push-send/lib.ts's
// verifyPushSecret/verifyAnyPushSecret and parsePushJob — intentionally duplicated rather than imported: this
// function has its own endpoint and its own secret, never push-send's, and push-send is explicitly off-limits
// to touch in this change).

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

/** Constant-time comparison (digests of equal length). Missing or empty values never match. */
export async function verifyInsightSecret(header: string | null, expected: string | undefined): Promise<boolean> {
  if (!header || !expected) return false
  const [a, b] = await Promise.all([sha256(header), sha256(expected)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 1)
  return diff === 0
}

/** True when the header matches ANY of the expected secrets (admin + cron), each compared so timing never
 *  reveals which one matched. Missing secrets never match. */
export async function verifyAnyInsightSecret(
  header: string | null,
  expected: ReadonlyArray<string | undefined>,
): Promise<boolean> {
  const results = await Promise.all(expected.map((secret) => verifyInsightSecret(header, secret)))
  return results.some(Boolean)
}

export const INSIGHT_JOBS = ['daily_insight', 'weekly_summary'] as const
export type InsightJob = (typeof INSIGHT_JOBS)[number]

export type ParseInsightJobResult = { ok: true; job: InsightJob } | { ok: false; reason: string }

/** The body of a scheduled call: exactly `{ "job": "daily_insight" }` or `{ "job": "weekly_summary" }`. */
export function parseInsightJob(input: unknown): ParseInsightJobResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, reason: 'invalid_body' }
  }
  const raw = input as Record<string, unknown>
  if (typeof raw.job !== 'string' || !(INSIGHT_JOBS as readonly string[]).includes(raw.job)) {
    return { ok: false, reason: 'invalid_job' }
  }
  if (Object.keys(raw).some((key) => key !== 'job')) return { ok: false, reason: 'invalid_body' }
  return { ok: true, job: raw.job as InsightJob }
}

// ---------------------------------------------------------------------------------------------------------
// 5b. Privacy gate on the FINAL payload. "Ocultar detalles en la notificación" must hold for whatever text is about to be
// sent, whether it came from a template or from the model: the gate runs last and replaces the whole text, so nothing
// the earlier steps wrote (amount, category, merchant, name, group) can reach the lock screen.

export const GENERIC_PUSH_TITLE = 'Moni tiene un aviso'
export const GENERIC_PUSH_BODY = 'Abrí Moni para ver el detalle'

/** Fixed lock-screen text: it says nothing about the content; the detail loads in the app after authenticating. */
export function genericMessage(url: string): InsightMessage {
  return { title: GENERIC_PUSH_TITLE, body: GENERIC_PUSH_BODY, url }
}

/** Fails closed: a missing reader, a rejection or anything that is not a literal `false` counts as "hide". */
export async function resolveHideDetails(
  isHideDetails: ((userId: string) => Promise<boolean>) | undefined,
  userId: string,
): Promise<boolean> {
  if (!isHideDetails) return true
  try {
    return (await isHideDetails(userId)) !== false
  } catch {
    return true
  }
}

/** The text that is actually sent. A requested subscription reminder is generic whatever the preference says. */
export function applyHideDetails(message: InsightMessage, hide: boolean): InsightMessage {
  return hide ? genericMessage(message.url) : message
}

// ---------------------------------------------------------------------------------------------------------
// 6. Job runners (dependency-injected, same shape as push-send/lib.ts's `runPlusExpiryJob`): index.ts wires
// real Supabase/HTTP calls into these; tests wire fakes. One failing user never blocks the rest, same
// error-isolation rule every other per-user cron in this codebase already follows (e.g.
// private.run_weekly_digest_cron's "una persona que falla no frena a las demás").

/** Runs the personalizer when there is one; ANY problem (it throwing included) yields the template unchanged. */
export async function personalizeOrTemplate(
  personalize: PersonalizeFn | undefined,
  userId: string,
  facts: PushFacts,
  fallback: InsightMessage,
): Promise<{ message: InsightMessage; personalization?: PersonalizationMeta }> {
  if (!personalize) return { message: fallback }
  try {
    const out: PersonalizeOutcome = await personalize(userId, facts, fallback)
    return { message: out.message, personalization: out.meta }
  } catch {
    return {
      message: fallback,
      personalization: { source: 'template', fallbackReason: 'model_error', inputTokens: null, outputTokens: null },
    }
  }
}

export interface InsightPushDeps {
  today: string
  nowIso: string
  argentinaHour: number
  cfg?: InsightPushConfig
  listEligibleUserIds: () => Promise<string[]>
  /** Returns null to skip a user (no data yet, or the fetch itself failed) without counting it as a failure. */
  fetchCandidateInput: (userId: string) => Promise<CandidateBuilderInput | null>
  /** Rows from the last ~14 days are enough to cover both the dedup window and the frequency caps. */
  loadRecentLog: (userId: string) => Promise<InsightLogRow[]>
  recordSent: (
    userId: string,
    entry: { kind: InsightKind; dedupKey: string; templateIndex: number; personalization?: PersonalizationMeta },
  ) => Promise<void>
  /** Optional wording personalizer (see personalize.ts). Absent = the template is sent, as before. */
  personalize?: PersonalizeFn
  /** notification_prefs.hide_details. Must fail closed (true) when it cannot be read; if it is missing or throws, the
   *  text is generic anyway (see `resolveHideDetails`). */
  isHideDetails: (userId: string) => Promise<boolean>
  /** Resolves true once push-send reports at least one successful delivery. */
  sendPush: (userId: string, message: InsightMessage) => Promise<boolean>
}

export interface DailyInsightResult {
  eligible: number
  sent: number
  skipped_quiet_hours: number
  skipped_frequency_cap: number
  skipped_no_candidate: number
  failed: number
}

export async function runDailyInsightJob(deps: InsightPushDeps): Promise<DailyInsightResult> {
  const cfg = deps.cfg ?? insightPushConfig
  const userIds = await deps.listEligibleUserIds()
  const result: DailyInsightResult = {
    eligible: userIds.length,
    sent: 0,
    skipped_quiet_hours: 0,
    skipped_frequency_cap: 0,
    skipped_no_candidate: 0,
    failed: 0,
  }
  for (const userId of userIds.slice(0, cfg.maxUsersPerRun)) {
    try {
      const input = await deps.fetchCandidateInput(userId)
      if (!input) {
        result.skipped_no_candidate++
        continue
      }
      const candidates = buildInsightCandidates(input)
      const logRows = await deps.loadRecentLog(userId)
      const decision = decideInsightPush({
        candidates,
        logRows,
        nowIso: deps.nowIso,
        argentinaHour: deps.argentinaHour,
        cfg,
      })
      if (!decision.send) {
        if (decision.reason === 'quiet_hours') result.skipped_quiet_hours++
        else if (decision.reason === 'frequency_cap') result.skipped_frequency_cap++
        else result.skipped_no_candidate++
        continue
      }
      const lastIndex = lastTemplateIndexFor(logRows, decision.candidate.kind)
      const templateIndex = pickNextTemplateIndex(lastIndex, templateCountFor(decision.candidate.kind))
      const template = composeMessage(decision.candidate, templateIndex)
      // A requested reminder is generic text and never goes through the model.
      const personalized =
        decision.candidate.kind === 'subscription_reminder'
          ? { message: template }
          : await personalizeOrTemplate(deps.personalize, userId, buildCandidateFacts(decision.candidate), template)
      const { personalization } = personalized
      const hide = await resolveHideDetails(deps.isHideDetails, userId)
      const message = applyHideDetails(personalized.message, hide)
      const delivered = await deps.sendPush(userId, message)
      if (delivered) {
        await deps.recordSent(userId, {
          kind: decision.candidate.kind,
          dedupKey: decision.candidate.dedupKey,
          templateIndex,
          ...(personalization ? { personalization } : {}),
        })
        result.sent++
      } else {
        result.failed++
      }
    } catch {
      result.failed++
    }
  }
  return result
}

export interface WeeklySummaryDeps {
  cfg?: InsightPushConfig
  /** "YYYY-MM-DD" of the Monday this run is summarizing — also used as the dedup key, so a re-run of the same
   *  week (e.g. a retried cron call) never double-sends. */
  weekStart: string
  url: string
  listEligibleUserIds: () => Promise<string[]>
  fetchWeeklyInput: (userId: string) => Promise<WeeklySummaryInput | null>
  loadRecentLog: (userId: string) => Promise<InsightLogRow[]>
  recordSent: (
    userId: string,
    entry: { dedupKey: string; templateIndex: number; personalization?: PersonalizationMeta },
  ) => Promise<void>
  personalize?: PersonalizeFn
  isHideDetails: (userId: string) => Promise<boolean>
  sendPush: (userId: string, message: InsightMessage) => Promise<boolean>
}

export interface WeeklySummaryResult {
  eligible: number
  sent: number
  skipped_below_threshold: number
  skipped_deduped: number
  failed: number
}

export const WEEKLY_SUMMARY_KIND = 'weekly_summary'

export async function runWeeklySummaryJob(deps: WeeklySummaryDeps): Promise<WeeklySummaryResult> {
  const cfg = deps.cfg ?? insightPushConfig
  const userIds = await deps.listEligibleUserIds()
  const dedupKey = `week:${deps.weekStart}`
  const result: WeeklySummaryResult = {
    eligible: userIds.length,
    sent: 0,
    skipped_below_threshold: 0,
    skipped_deduped: 0,
    failed: 0,
  }
  for (const userId of userIds.slice(0, cfg.maxUsersPerRun)) {
    try {
      const input = await deps.fetchWeeklyInput(userId)
      if (!input) {
        result.skipped_below_threshold++
        continue
      }
      const amountPesos = estimateWeeklyValuePesos(input)
      if (amountPesos < cfg.weeklySummaryMinValuePesos) {
        result.skipped_below_threshold++
        continue
      }
      const logRows = await deps.loadRecentLog(userId)
      if (logRows.some((r) => r.insight_kind === WEEKLY_SUMMARY_KIND && r.dedup_key === dedupKey)) {
        result.skipped_deduped++
        continue
      }
      const lastIndex = lastTemplateIndexFor(logRows, WEEKLY_SUMMARY_KIND)
      const templateIndex = pickNextTemplateIndex(lastIndex, weeklySummaryTemplateCount())
      const template = composeWeeklySummaryMessage(amountPesos, templateIndex, deps.url)
      const personalized = await personalizeOrTemplate(deps.personalize, userId, buildWeeklyFacts(amountPesos), template)
      const { personalization } = personalized
      const message = applyHideDetails(personalized.message, await resolveHideDetails(deps.isHideDetails, userId))
      const delivered = await deps.sendPush(userId, message)
      if (delivered) {
        await deps.recordSent(userId, { dedupKey, templateIndex, ...(personalization ? { personalization } : {}) })
        result.sent++
      } else {
        result.failed++
      }
    } catch {
      result.failed++
    }
  }
  return result
}
