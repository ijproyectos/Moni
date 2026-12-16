// Supabase Edge Function (Deno): Fase 3 of the AI-push effort. Cron-triggered only (see
// supabase/migrations/20261218000000_insight_push.sql); turns `_shared/finSnapshot.ts`'s pure math into at
// most one relevant, deduplicated push per user per run, then calls the existing push-send function to
// actually deliver it (push-send itself is untouched — this only calls it the same way every other cron job
// in this codebase does).
//
// Security model (same pattern as push-send/index.ts, replicated here for a DIFFERENT endpoint and a
// DIFFERENT shared secret — this function is never meant to be called the way push-send is):
//   * verify_jwt = false (supabase/config.toml): the caller is pg_cron (via pg_net) or the app owner testing
//     with curl, not a Supabase user.
//   * The `x-moni-insight-secret` header is compared in constant time (verifyAnyInsightSecret, lib.ts) against
//     the Edge secrets INSIGHT_PUSH_ADMIN_SECRET (owner) or INSIGHT_PUSH_CRON_SECRET (pg_cron) BEFORE any
//     database work. Any failure answers 401 with no detail.
//   * The body is exactly `{ "job": "daily_insight" }` or `{ "job": "weekly_summary" }`.
//   * All data access uses the service-role client: this function iterates every eligible user, not one
//     signed-in person, so it cannot reuse insights-chat/tools.ts's caller-JWT-scoped queries or any RPC that
//     relies on auth.uid() (get_period_summary, get_budget_status, get_ant_expenses, get_card_overview are all
//     SECURITY INVOKER and only work for the signed-in caller). See the migration header for how this is
//     resolved for the one signal (ant expenses) that genuinely needs non-trivial SQL.
//   * Nothing about a user's finances is logged; only short failure classes are.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import {
  assessPaydayRisk,
  buildSuggestedActions,
  detectSubscriptionIncreases,
  detectUnusualCategorySpending,
  estimatePayday,
  summarizeAntExpenses,
  type AntExpensesPayload,
  type CategoryAmount,
  type IncomeTransactionRow,
  type SubscriptionChargeRow,
  type SubscriptionRow,
} from '../_shared/finSnapshot.ts'
import { callAnthropic, jsonResponse, readBodyCapped } from '../_shared/http.ts'
import { insightPushConfig, personalizationConfig } from './config.ts'
import {
  argentinaHourOf,
  parseInsightJob,
  runDailyInsightJob,
  runWeeklySummaryJob,
  verifyAnyInsightSecret,
  type CandidateBuilderInput,
  type InsightDeepLinks,
  type InsightLogRow,
  type InsightMessage,
  type WeeklySummaryInput,
} from './lib.ts'
import {
  ANTHROPIC_URL,
  ANTHROPIC_VERSION,
  createPersonalizer,
  firstNameFrom,
  resolveModel,
  type MemoryNote,
  type PersonContext,
  type PersonalizationMeta,
  type PersonalizeFn,
  type SavingsGoalFact,
} from './personalize.ts'

const MAX_BODY_BYTES = 256
const PAGE_SIZE = 1000
const LOG_LOOKBACK_DAYS = 14

// Real in-app routes (src/app/router.tsx) — never invented paths.
const DEEP_LINKS: InsightDeepLinks = {
  paydayRisk: '/presupuesto',
  unusualCategory: '/categorias',
  subscriptions: '/recurrentes',
  ants: '/hormigas',
}

type ServiceClient = ReturnType<typeof createClient>

function monthKey(date: string): string {
  return date.slice(0, 7)
}

/** First day ("YYYY-MM-01") of the month `offset` months before `date`'s month (offset 0 = this month). */
function monthStartOffset(date: string, offset: number): string {
  const [y = 0, m = 1] = date.slice(0, 7).split('-').map(Number)
  const total = y * 12 + (m - 1) - offset
  const year = Math.floor(total / 12)
  const month = (total % 12) + 1
  return `${year}-${String(month).padStart(2, '0')}-01`
}

async function loadSuspendedUserIds(admin: ServiceClient): Promise<Set<string> | null> {
  const ids = new Set<string>()
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from('account_suspensions')
      .select('user_id')
      .order('user_id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) return null
    for (const row of data as Array<{ user_id: string }>) ids.add(row.user_id)
    if (data.length < PAGE_SIZE) break
  }
  return ids
}

/** Everyone with at least one push subscription and no account suspension — same eligibility rule
 *  private.run_weekly_digest_cron() already uses in SQL, done here in TS since the rest of this job needs TS
 *  anyway. */
async function listEligibleUserIds(admin: ServiceClient): Promise<string[]> {
  const suspended = await loadSuspendedUserIds(admin)
  if (suspended === null) return []
  const ids = new Set<string>()
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from('push_subscriptions')
      .select('user_id')
      .order('user_id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) return []
    for (const row of data as Array<{ user_id: string }>) {
      if (!suspended.has(row.user_id)) ids.add(row.user_id)
    }
    if (data.length < PAGE_SIZE) break
  }
  return [...ids]
}

/** Days after `remind_on` a reminder can still go out (a quiet-hours or frequency-cap day pushes it back). Must stay below the
 *  dedup window so the log keeps covering it: the reminder is sent once, never again. */
const REMINDER_CATCH_UP_DAYS = 3

function shiftDay(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** user id -> event key of the reminder the person ASKED for whose day has arrived (one per user, the oldest first), for
 *  subscriptions that are still active. One query for the whole run. Any error returns an empty map: with no reminder (or with
 *  the table not deployed yet) this feature sends nothing new. */
async function loadDueReminders(admin: ServiceClient, today: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  try {
    const { data, error } = await admin
      .from('subscription_increase_notices')
      .select('owner_id, event_key, subscription_id, remind_on')
      .eq('status', 'reminder_set')
      .gte('remind_on', shiftDay(today, -REMINDER_CATCH_UP_DAYS))
      .lte('remind_on', today)
      .order('remind_on', { ascending: true })
      .limit(PAGE_SIZE)
    if (error || !data || data.length === 0) return out
    const rows = data as Array<{ owner_id: string; event_key: string; subscription_id: string }>
    const { data: active, error: subsError } = await admin
      .from('subscriptions')
      .select('id')
      .eq('status', 'active')
      .in('id', [...new Set(rows.map((r) => r.subscription_id))])
    if (subsError || !active) return out
    const activeIds = new Set((active as Array<{ id: string }>).map((r) => r.id))
    for (const row of rows) {
      if (activeIds.has(row.subscription_id) && !out.has(row.owner_id)) out.set(row.owner_id, row.event_key)
    }
  } catch {
    return new Map()
  }
  return out
}

async function loadRecentLog(admin: ServiceClient, userId: string, nowIso: string): Promise<InsightLogRow[]> {
  const since = new Date(nowIso)
  since.setUTCDate(since.getUTCDate() - LOG_LOOKBACK_DAYS)
  const { data, error } = await admin
    .from('insight_push_log')
    .select('insight_kind, dedup_key, sent_at, template_index')
    .eq('user_id', userId)
    .gte('sent_at', since.toISOString())
    .order('sent_at', { ascending: false })
    .limit(100)
  if (error) return []
  return data as InsightLogRow[]
}

interface CategoryJoinRow {
  occurred_on: string
  amount: number
  category_id: string | null
  categories: { name: string } | { name: string }[] | null
}

function categoryNameOf(row: CategoryJoinRow): string {
  const cat = Array.isArray(row.categories) ? row.categories[0] : row.categories
  return cat?.name ?? 'Otros'
}

/** Groups a flat row list into one CategoryAmount[] per month, oldest first, for `monthsBack` previous
 *  months plus the current one (so the result has `monthsBack + 1` entries). */
function groupByMonthAndCategory(
  rows: readonly CategoryJoinRow[],
  today: string,
  monthsBack: number,
): CategoryAmount[][] {
  const byMonth = new Map<string, Map<string, CategoryAmount>>()
  for (const row of rows) {
    if (!row.category_id) continue
    const key = monthKey(row.occurred_on)
    const perCategory = byMonth.get(key) ?? new Map<string, CategoryAmount>()
    const existing = perCategory.get(row.category_id)
    const amount = (existing?.amount ?? 0) + row.amount
    perCategory.set(row.category_id, {
      category_id: row.category_id,
      category_name: categoryNameOf(row),
      amount,
    })
    byMonth.set(key, perCategory)
  }
  const months: CategoryAmount[][] = []
  for (let offset = monthsBack; offset >= 0; offset--) {
    const key = monthKey(monthStartOffset(today, offset))
    months.push([...(byMonth.get(key)?.values() ?? [])])
  }
  return months
}

/** Everything buildInsightCandidates() needs for one user, fetched directly as the service role (bypassing
 *  RLS by explicit user id — see the module header for why the per-user RPCs cannot be used here) plus the
 *  one RPC that genuinely needs non-trivial SQL (ant-expense grouping). Returns null on any fetch failure so
 *  the caller skips this user without failing the whole run. */
async function fetchCandidateInput(
  admin: ServiceClient,
  userId: string,
  today: string,
  dueReminders: ReadonlyMap<string, string>,
): Promise<CandidateBuilderInput | null> {
  try {
    const fourMonthsAgo = monthStartOffset(today, 3)

    const [incomeRes, categoryRes, subsRes, antsRes, weeklyDigestRes] = await Promise.all([
      admin
        .from('transactions')
        .select('occurred_on, amount')
        .eq('owner_id', userId)
        .eq('status', 'posted')
        .eq('kind', 'income')
        .gte('occurred_on', fourMonthsAgo)
        .lte('occurred_on', today)
        .order('occurred_on')
        .limit(400),
      admin
        .from('transactions')
        .select('occurred_on, amount, category_id, categories(name)')
        .eq('owner_id', userId)
        .eq('status', 'posted')
        .eq('kind', 'expense')
        .gte('occurred_on', fourMonthsAgo)
        .lte('occurred_on', today)
        .order('occurred_on')
        .limit(4000),
      admin
        .from('subscriptions')
        .select('id, status, name, period')
        .eq('owner_id', userId)
        .eq('status', 'active')
        .limit(100),
      admin.rpc('get_ant_expenses_for_user', { p_user: userId, p_month: monthStartOffset(today, 0) }),
      admin.rpc('get_weekly_digest', { p_owner: userId }),
    ])
    if (incomeRes.error || categoryRes.error || subsRes.error || antsRes.error || weeklyDigestRes.error) return null

    const incomeRows = (incomeRes.data ?? []) as IncomeTransactionRow[]
    const subscriptions = (subsRes.data ?? []) as SubscriptionRow[]

    let charges: SubscriptionChargeRow[] = []
    if (subscriptions.length > 0) {
      const { data, error } = await admin
        .from('subscription_charges')
        .select('subscription_id, due_on, amount, original_amount')
        .eq('owner_id', userId)
        .eq('status', 'posted')
        .in(
          'subscription_id',
          subscriptions.map((s) => s.id),
        )
        .order('due_on')
        .limit(400)
      if (error) return null
      charges = data as SubscriptionChargeRow[]
    }

    const months = groupByMonthAndCategory(categoryRes.data as CategoryJoinRow[], today, 3)
    const current = months[months.length - 1] ?? []
    const previousMonths = months.slice(0, -1)

    const paydayEstimate = estimatePayday(incomeRows, today)
    const digest = weeklyDigestRes.data as {
      weekStart: string
      balanceCents: number
      expenseWeekCents: number
    } | null
    const paydayRisk =
      digest && paydayEstimate.nextPaydayOn
        ? assessPaydayRisk({
            balancePesos: digest.balanceCents / 100,
            spentPesos: digest.expenseWeekCents / 100,
            daysElapsedInWindow: Math.max(
              1,
              Math.round(
                (new Date(today).getTime() - new Date(digest.weekStart).getTime()) / 86_400_000,
              ) + 1,
            ),
            daysUntilPayday: Math.max(
              1,
              Math.round((new Date(paydayEstimate.nextPaydayOn).getTime() - new Date(today).getTime()) / 86_400_000),
            ),
          })
        : null

    const unusual = detectUnusualCategorySpending(current, previousMonths)
    const subscriptionIncreases = detectSubscriptionIncreases(subscriptions, charges)
    const ants = summarizeAntExpenses(antsRes.data as AntExpensesPayload | null)
    const suggestedActions = buildSuggestedActions({ unusual, ants, subscriptionIncreases })

    return {
      today,
      paydayRisk,
      nextPaydayOn: paydayEstimate.nextPaydayOn,
      unusual,
      subscriptionIncreases,
      ants,
      suggestedActions,
      urls: DEEP_LINKS,
      dueReminder: dueReminders.has(userId) ? { eventKey: dueReminders.get(userId) as string } : null,
    }
  } catch {
    return null
  }
}

async function fetchWeeklyInput(admin: ServiceClient, userId: string, today: string): Promise<WeeklySummaryInput | null> {
  try {
    const [digestRes, categoryRes, subsRes] = await Promise.all([
      admin.rpc('get_weekly_digest', { p_owner: userId }),
      admin
        .from('transactions')
        .select('occurred_on, amount, category_id, categories(name)')
        .eq('owner_id', userId)
        .eq('status', 'posted')
        .eq('kind', 'expense')
        .gte('occurred_on', monthStartOffset(today, 3))
        .lte('occurred_on', today)
        .order('occurred_on')
        .limit(4000),
      admin.from('subscriptions').select('id, status, name, period').eq('owner_id', userId).eq('status', 'active').limit(100),
    ])
    if (digestRes.error || categoryRes.error || subsRes.error) return null
    const digest = digestRes.data as { antsTotalCents: number } | null
    if (!digest) return null

    const subscriptions = (subsRes.data ?? []) as SubscriptionRow[]
    let charges: SubscriptionChargeRow[] = []
    if (subscriptions.length > 0) {
      const { data, error } = await admin
        .from('subscription_charges')
        .select('subscription_id, due_on, amount, original_amount')
        .eq('owner_id', userId)
        .eq('status', 'posted')
        .in(
          'subscription_id',
          subscriptions.map((s) => s.id),
        )
        .order('due_on')
        .limit(400)
      if (error) return null
      charges = data as SubscriptionChargeRow[]
    }

    const months = groupByMonthAndCategory(categoryRes.data as CategoryJoinRow[], today, 3)
    const current = months[months.length - 1] ?? []
    const previousMonths = months.slice(0, -1)
    const unusual = detectUnusualCategorySpending(current, previousMonths)
    const subscriptionIncreases = detectSubscriptionIncreases(subscriptions, charges)

    return {
      antsWeekTotalPesos: digest.antsTotalCents / 100,
      unusualExtraPesosThisMonth: unusual.map((u) => u.extraPesos),
      subscriptionMonthlyExtraPesosThisMonth: subscriptionIncreases.map((s) => s.monthlyExtraCostPesos),
    }
  } catch {
    return null
  }
}

async function recordInsightSent(
  admin: ServiceClient,
  userId: string,
  entry: { kind: string; dedupKey: string; templateIndex: number; personalization?: PersonalizationMeta },
): Promise<void> {
  // Only metadata is logged: never the generated text, a note or a goal name.
  const meta = entry.personalization
  const { error } = await admin.from('insight_push_log').insert({
    user_id: userId,
    insight_kind: entry.kind,
    dedup_key: entry.dedupKey,
    template_index: entry.templateIndex,
    ...(meta
      ? {
          text_source: meta.source,
          fallback_reason: meta.fallbackReason,
          model_input_tokens: meta.inputTokens,
          model_output_tokens: meta.outputTokens,
        }
      : {}),
  })
  if (error) console.error('generate-insight-push: could not record the sent insight')
}

const LOG = 'generate-insight-push'

/** Kill switch: config flag AND admin_settings row (`personalizationConfig.killSwitchKey`) set to enabled. A missing
 *  row or a read error means OFF. Read once per run. */
async function personalizationSwitchOn(admin: ServiceClient): Promise<boolean> {
  if (!personalizationConfig.enabled) return false
  const { data, error } = await admin
    .from('admin_settings')
    .select('enabled')
    .eq('key', personalizationConfig.killSwitchKey)
    .maybeSingle()
  return !error && (data as { enabled?: boolean } | null)?.enabled === true
}

/** Wires the pure personalizer to the database and the model. When the switch is off or ANTHROPIC_API_KEY is
 *  missing it is still returned, but disabled: every push is its template and the log says why ('disabled'). */
async function buildPersonalizer(admin: ServiceClient): Promise<PersonalizeFn> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY') ?? ''
  const enabled = apiKey !== '' && (await personalizationSwitchOn(admin))
  const cfg = personalizationConfig
  return createPersonalizer({
    cfg,
    model: resolveModel(Deno.env.get('INSIGHT_PUSH_MODEL'), cfg),
    enabled,
    now: () => Date.now(),
    callModel: (body, timeoutMs) => callAnthropic(ANTHROPIC_URL, ANTHROPIC_VERSION, apiKey, body, timeoutMs, LOG),
    // Fails closed: if the preference cannot be read, the person is treated as having hidden details.
    isHideDetails: (userId) => readHideDetails(admin, userId),
    loadContext: async (userId): Promise<PersonContext | null> => {
      try {
        const [profileRes, memoriesRes, goalsRes] = await Promise.all([
          admin.from('profiles').select('display_name, goals').eq('id', userId).maybeSingle(),
          admin
            .from('assistant_memories')
            .select('kind, content')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(30),
          admin
            .from('savings_goals')
            .select('id, name, target_amount')
            .eq('owner_id', userId)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(cfg.maxSavingsGoals),
        ])
        if (profileRes.error || memoriesRes.error || goalsRes.error) return null
        const profile = profileRes.data as { display_name: string | null; goals: string[] | null } | null
        const goalRows = (goalsRes.data ?? []) as Array<{ id: string; name: string; target_amount: number }>
        const savingsGoals: SavingsGoalFact[] = []
        if (goalRows.length > 0) {
          const { data, error } = await admin
            .from('savings_movements')
            .select('goal_id, kind, amount')
            .eq('owner_id', userId)
            .eq('status', 'posted')
            .in('goal_id', goalRows.map((g) => g.id))
          if (error) return null
          const reserved = new Map<string, number>()
          for (const m of data as Array<{ goal_id: string; kind: string; amount: number }>) {
            reserved.set(m.goal_id, (reserved.get(m.goal_id) ?? 0) + (m.kind === 'deposit' ? m.amount : -m.amount))
          }
          for (const g of goalRows) {
            const target = Number(g.target_amount)
            if (target > 0) savingsGoals.push({ name: g.name, progressPercent: ((reserved.get(g.id) ?? 0) / target) * 100 })
          }
        }
        return {
          firstName: firstNameFrom(profile?.display_name, cfg.maxFirstNameChars),
          memories: (memoriesRes.data ?? []) as MemoryNote[],
          onboardingGoals: profile?.goals ?? [],
          savingsGoals,
        }
      } catch {
        return null
      }
    },
  })
}

/** notification_prefs.hide_details. FAILS CLOSED: if the preference cannot be read, the person is treated as having hidden
 *  details. Used for the final payload of every push (see applyHideDetails in lib.ts) and by the personalizer. */
async function readHideDetails(admin: ServiceClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await admin.from('notification_prefs').select('hide_details').eq('user_id', userId).maybeSingle()
    if (error) return true
    return (data as { hide_details?: boolean } | null)?.hide_details === true
  } catch {
    return true
  }
}

/** Calls push-send exactly the way every other cron job in this codebase does (same secret, same shape) —
 *  push-send itself is not modified. */
async function sendViaPushSend(
  supabaseUrl: string,
  pushCronSecret: string,
  userId: string,
  message: InsightMessage,
): Promise<boolean> {
  try {
    const response = await fetch(`${rtrimSlash(supabaseUrl)}/functions/v1/push-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-moni-push-secret': pushCronSecret },
      body: JSON.stringify({
        kind: 'reminder',
        title: message.title,
        body: message.body,
        url: message.url,
        audience: 'user',
        user_id: userId,
      }),
    })
    if (!response.ok) return false
    const result = (await response.json()) as { sent?: number }
    return (result.sent ?? 0) > 0
  } catch {
    return false
  }
}

function rtrimSlash(value: string): string {
  return value.endsWith('/') ? value.slice(0, -1) : value
}

function todayInArgentina(nowIso: string): string {
  // Argentina is a fixed UTC-3 offset year-round — shift first, then take the UTC calendar date.
  const shifted = new Date(new Date(nowIso).getTime() - 3 * 60 * 60 * 1000)
  return shifted.toISOString().slice(0, 10)
}

function mondayOfWeek(dateIso: string): string {
  const d = new Date(`${dateIso}T00:00:00Z`)
  const isoDow = d.getUTCDay() === 0 ? 7 : d.getUTCDay()
  d.setUTCDate(d.getUTCDate() - (isoDow - 1))
  return d.toISOString().slice(0, 10)
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' }, null)
  if (
    !(await verifyAnyInsightSecret(req.headers.get('x-moni-insight-secret'), [
      Deno.env.get('INSIGHT_PUSH_ADMIN_SECRET'),
      Deno.env.get('INSIGHT_PUSH_CRON_SECRET'),
    ]))
  ) {
    return jsonResponse(401, { error: 'unauthorized' }, null)
  }

  const raw = await readBodyCapped(req, MAX_BODY_BYTES)
  if (raw === null) return jsonResponse(413, { error: 'invalid_request' }, null)
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch {
    return jsonResponse(400, { error: 'invalid_request' }, null)
  }
  const job = parseInsightJob(parsedJson)
  if (!job.ok) return jsonResponse(400, { error: 'invalid_request', reason: job.reason }, null)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const pushCronSecret = Deno.env.get('PUSH_CRON_SECRET')
  if (!supabaseUrl || !serviceKey || !pushCronSecret) {
    console.error('generate-insight-push: missing environment configuration')
    return jsonResponse(500, { error: 'server_misconfigured' }, null)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const nowIso = new Date().toISOString()
  const today = todayInArgentina(nowIso)
  const sendPush = (userId: string, message: InsightMessage) =>
    sendViaPushSend(supabaseUrl, pushCronSecret, userId, message)

  try {
    const personalize = await buildPersonalizer(admin)
    if (job.job === 'daily_insight') {
      const dueReminders = await loadDueReminders(admin, today)
      const result = await runDailyInsightJob({
        today,
        nowIso,
        argentinaHour: argentinaHourOf(nowIso),
        cfg: insightPushConfig,
        listEligibleUserIds: () => listEligibleUserIds(admin),
        fetchCandidateInput: (userId) => fetchCandidateInput(admin, userId, today, dueReminders),
        loadRecentLog: (userId) => loadRecentLog(admin, userId, nowIso),
        recordSent: (userId, entry) => recordInsightSent(admin, userId, entry),
        personalize,
        isHideDetails: (userId) => readHideDetails(admin, userId),
        sendPush,
      })
      return jsonResponse(200, result, null)
    }

    const weekStart = mondayOfWeek(today)
    const result = await runWeeklySummaryJob({
      cfg: insightPushConfig,
      weekStart,
      url: '/',
      listEligibleUserIds: () => listEligibleUserIds(admin),
      fetchWeeklyInput: (userId) => fetchWeeklyInput(admin, userId, today),
      loadRecentLog: (userId) => loadRecentLog(admin, userId, nowIso),
      recordSent: (userId, entry) => recordInsightSent(admin, userId, { kind: 'weekly_summary', ...entry }),
      personalize,
      isHideDetails: (userId) => readHideDetails(admin, userId),
      sendPush,
    })
    return jsonResponse(200, result, null)
  } catch {
    console.error('generate-insight-push: the job failed')
    return jsonResponse(500, { error: 'internal_error' }, null)
  }
}

Deno.serve(async (req) => {
  try {
    return await handle(req)
  } catch {
    console.error('generate-insight-push: unexpected error')
    return jsonResponse(500, { error: 'internal_error' }, null)
  }
})
