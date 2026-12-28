// Executors of the tools of insights-chat: nine READ-ONLY data tools, five planning tools (read-only data gathering
// plus deterministic calculators, see planning.ts), convert_currency (live rates, no Moni data), `remember` /
// `forget_memory` and the encargo tools `create_watch` / `list_watches` / `cancel_watch`. The ONLY writes the function
// performs are those RPCs, limited to the caller's own rows: save_assistant_memory / delete_assistant_memory and
// create_assistant_watch / cancel_assistant_watch. They receive a Supabase client built from the CALLER's JWT and the anon
// key (so RLS isolates the data); the service role is never used. No npm imports here: the client is typed structurally so
// Vitest can drive these with a fake.

import {
  addDays,
  buildDues,
  escapeLike,
  LIMITS,
  MEMORY_LIMIT,
  money,
  monthStartOf,
  parseToolInput,
  serializeToolResult,
  shapeAnts,
  shapeBudgets,
  shapeGoalsAndSavings,
  shapeGroupBalances,
  shapePeriodSummary,
  shapeTransactions,
  summarizeInstallments,
  summarizeSubscriptions,
  toDueItems,
  toNumber,
  cleanText,
  type MemoryRow,
  type ToolArgs,
  type ToolRunResult,
  withCard,
} from './lib.ts'
import {
  buildSnapshotResult,
  runCardMinimumCost,
  runDebtPayoff,
  runInstallmentsVsCash,
  runSalaryDistribution,
  type DebtInputs,
  type SnapshotInput,
} from './planning.ts'
import {
  groupTripSpent,
  personalTripSpent,
  selectTrips,
  shapeTripOptions,
  shapeTripStatus,
  toTripCandidates,
  type SpentResult,
  type TripCandidate,
  type TripSpentInput,
} from './trips.ts'
import { selectGroup, shapeGroupExpenses, shapeGroupOptions, toGroupCandidates } from './groupExpenses.ts'
import { convertFromArs, convertToArs } from '../_shared/currencyConvert.ts'
import { createFxProvider, type FxProvider } from '../_shared/whatsappConvert.ts'
import { WATCH_LIMIT } from '../_shared/assistantWatches.ts'
import type {
  AntExpensesPayload,
  CategoryAmount,
  CreditCardOverviewRow,
  IncomeTransactionRow,
  InstallmentTransactionRow,
  SubscriptionChargeRow,
  SubscriptionRow,
} from '../_shared/finSnapshot.ts'

export interface DbResult {
  data: unknown
  error: { code?: string | null; message?: string | null } | null
  count?: number | null
}

export interface DbQuery extends PromiseLike<DbResult> {
  select(columns: string, options?: { count?: 'exact' }): DbQuery
  eq(column: string, value: unknown): DbQuery
  in(column: string, values: unknown[]): DbQuery
  gt(column: string, value: unknown): DbQuery
  gte(column: string, value: unknown): DbQuery
  lte(column: string, value: unknown): DbQuery
  ilike(column: string, pattern: string): DbQuery
  not(column: string, operator: string, value: unknown): DbQuery
  or(filters: string): DbQuery
  order(column: string, options?: { ascending?: boolean }): DbQuery
  limit(count: number): DbQuery
  range(from: number, to: number): DbQuery
}

export interface Db {
  from(table: string): DbQuery
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<DbResult>
}

export interface ToolContext {
  /** Optional: rates for convert_currency (tests inject a fake; the default fetches live, see whatsappConvert.ts). */
  fx?: FxProvider
  today: string
  /** `sub` of the caller's JWT; only used to mark "me" in group balances. */
  userId: string | null
}

class ToolDbError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

function check(result: DbResult): unknown {
  if (result.error) throw new ToolDbError(result.error.code ?? 'db_error')
  return result.data
}

/**
 * Installment rows still to pay: confirmed ones dated today or later (the app's "still to pay" rule) plus every scheduled
 * one (not confirmed yet, whatever its date: they are committed and an unconfirmed one past its closing is still owed),
 * paged so totals are exact up to
 * installmentPageSize * installmentMaxPages rows. PostgREST caps a response at its max_rows (1000 by default in
 * Supabase), hence the page size. Reaching the ceiling with a full last page reports `truncated`.
 */
async function fetchFutureInstallments(
  db: Db,
  today: string,
): Promise<{ rows: unknown[]; truncated: boolean }> {
  const size = LIMITS.installmentPageSize
  const rows: unknown[] = []
  for (let page = 0; page < LIMITS.installmentMaxPages; page++) {
    const data = check(
      await db
        .from('transactions')
        .select('installment_plan_id, occurred_on, amount, status')
        .in('status', ['posted', 'scheduled'])
        .not('installment_plan_id', 'is', null)
        .or(`status.eq.scheduled,occurred_on.gte.${today}`)
        .order('occurred_on')
        .order('id')
        .range(page * size, page * size + size - 1),
    )
    const batch = Array.isArray(data) ? data : []
    rows.push(...batch)
    if (batch.length < size) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

/** Plans of the future installment rows (not "the latest N plans"), read in chunks. */
async function loadInstallmentInputs(
  db: Db,
  today: string,
): Promise<{ plans: unknown[]; rows: unknown[]; truncated: boolean }> {
  const { rows, truncated: rowsCut } = await fetchFutureInstallments(db, today)
  const allIds = [
    ...new Set(
      rows
        .map((r) => (r as { installment_plan_id?: unknown }).installment_plan_id)
        .filter((id): id is string => typeof id === 'string'),
    ),
  ]
  const plansCut = allIds.length > LIMITS.installmentMaxPlans
  const ids = allIds.slice(0, LIMITS.installmentMaxPlans)
  const plans: unknown[] = []
  for (let i = 0; i < ids.length; i += LIMITS.installmentPlanChunk) {
    const chunk = ids.slice(i, i + LIMITS.installmentPlanChunk)
    const data = check(
      await db
        .from('installment_plans')
        .select('id, description, installments_count, purchase_on, account_id')
        .eq('status', 'posted')
        .in('id', chunk),
    )
    if (Array.isArray(data)) plans.push(...data)
  }
  return { plans, rows, truncated: rowsCut || plansCut }
}

const MAX_CARDS = 10

/** The caller's credit cards (via get_card_overview) and, optionally, the liquid balance of their other ARS accounts. */
async function loadCardData(
  db: Db,
  today: string,
  withBalance: boolean,
): Promise<{ cards: CreditCardOverviewRow[]; liquidBalance: number | null }> {
  const accounts = check(
    await db.from('accounts').select('id, name, kind, archived_at').eq('kind', 'credit_card').limit(50),
  )
  const cardRows = (Array.isArray(accounts) ? accounts : []) as { id?: unknown; name?: unknown; archived_at?: unknown }[]
  const active = cardRows.filter((c) => typeof c.id === 'string' && c.archived_at == null).slice(0, MAX_CARDS)
  const overviews = await Promise.all(
    active.map(async (card) => {
      const data = check(await db.rpc('get_card_overview', { p_account: card.id, p_today: today })) as {
        debt_total?: unknown
        credit_limit?: unknown
        next_due_on?: unknown
      } | null
      return {
        account_id: card.id as string,
        account_name: cleanText(card.name),
        debt_total: money(data?.debt_total),
        credit_limit: data?.credit_limit == null ? null : money(data.credit_limit),
        next_due_on: typeof data?.next_due_on === 'string' ? data.next_due_on.slice(0, 10) : null,
      } satisfies CreditCardOverviewRow
    }),
  )
  let liquidBalance: number | null = null
  if (withBalance) {
    try {
      const cardIds = new Set(cardRows.map((c) => c.id))
      const balances = check(
        await db.from('account_balances').select('account_id, balance, currency, archived_at').limit(500),
      )
      liquidBalance = money(
        (Array.isArray(balances) ? balances : [])
          .map((b) => b as { account_id?: unknown; balance?: unknown; currency?: unknown; archived_at?: unknown })
          .filter((b) => b.currency === 'ARS' && b.archived_at == null && !cardIds.has(b.account_id))
          .reduce((sum, b) => sum + toNumber(b.balance), 0),
      )
    } catch {
      liquidBalance = null
    }
  }
  return { cards: overviews, liquidBalance }
}

function toDebtInputs(
  cards: CreditCardOverviewRow[],
  inst: { plans: unknown[]; rows: unknown[]; truncated: boolean },
): DebtInputs {
  return {
    cards,
    plans: inst.plans.map((p) => {
      const r = p as { id?: unknown; description?: unknown; installments_count?: unknown; purchase_on?: unknown; account_id?: unknown }
      return {
        id: String(r.id ?? ''),
        description: cleanText(r.description),
        installments_count: toNumber(r.installments_count),
        purchase_on: String(r.purchase_on ?? '').slice(0, 10),
        account_id: typeof r.account_id === 'string' ? r.account_id : null,
      }
    }),
    installmentRows: inst.rows.map((row): InstallmentTransactionRow => {
      const r = row as { installment_plan_id?: unknown; occurred_on?: unknown; amount?: unknown; status?: unknown }
      return {
        installment_plan_id: String(r.installment_plan_id ?? ''),
        occurred_on: String(r.occurred_on ?? '').slice(0, 10),
        amount: money(r.amount),
        status: r.status === 'scheduled' ? 'scheduled' : 'posted',
      }
    }),
    truncated: inst.truncated,
  }
}

async function loadDebtInputs(db: Db, today: string): Promise<DebtInputs> {
  const [{ cards }, inst] = await Promise.all([loadCardData(db, today, false), loadInstallmentInputs(db, today)])
  return toDebtInputs(cards, inst)
}

/** First day of the month `delta` months from `monthStart` ("YYYY-MM-01"). */
function shiftMonth(monthStart: string, delta: number): string {
  const [y = 0, m = 1] = monthStart.split('-').map(Number)
  const total = y * 12 + (m - 1) + delta
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`
}

/** One failed section must not sink the whole snapshot: it becomes null and is reported as unavailable. */
async function settle<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work()
  } catch {
    return null
  }
}

function categoryAmounts(summary: unknown): CategoryAmount[] {
  const list = (summary as { by_category?: unknown } | null)?.by_category
  const out: CategoryAmount[] = []
  for (const row of Array.isArray(list) ? list : []) {
    const r = row as { category_id?: unknown; name?: unknown; amount?: unknown }
    // Money moved to savings is not spending: it must never be suggested as an unusual category to cut.
    if (typeof r.category_id !== 'string' || r.category_id === 'savings:out') continue
    out.push({ category_id: r.category_id, category_name: cleanText(r.name), amount: money(r.amount) })
  }
  return out
}

/** Everything get_financial_snapshot needs, read with the caller's JWT only (RLS applies). */
async function gatherSnapshot(db: Db, today: string): Promise<SnapshotInput> {
  const monthStart = monthStartOf(today)
  const summaryOf = async (from: string, toExclusive: string) =>
    check(await db.rpc('get_period_summary', { p_from: from, p_to: toExclusive }))
  const [incomeRows, current, previous, cardData, inst, ants, subs] = await Promise.all([
    settle(async () => {
      const data = check(
        await db
          .from('transactions')
          .select('occurred_on, amount')
          .eq('status', 'posted')
          .eq('kind', 'income')
          .gte('occurred_on', shiftMonth(monthStart, -2))
          .lte('occurred_on', today)
          .order('occurred_on', { ascending: false })
          .limit(400),
      )
      return (Array.isArray(data) ? data : []).map((r): IncomeTransactionRow => {
        const row = r as { occurred_on?: unknown; amount?: unknown }
        return { occurred_on: String(row.occurred_on ?? '').slice(0, 10), amount: money(row.amount) }
      })
    }),
    settle(() => summaryOf(monthStart, addDays(today, 1))),
    settle(() =>
      Promise.all([-3, -2, -1].map((n) => summaryOf(shiftMonth(monthStart, n), shiftMonth(monthStart, n + 1)))),
    ),
    settle(() => loadCardData(db, today, true)),
    settle(() => loadInstallmentInputs(db, today)),
    settle(async () => {
      const data = check(await db.rpc('get_ant_expenses', { p_month: monthStart, p_max_amount: null })) as {
        month_total?: unknown
        share_of_expenses?: unknown
        groups?: unknown
      } | null
      if (data === null) return null
      return {
        month_total: money(data.month_total),
        share_of_expenses: data.share_of_expenses == null ? null : toNumber(data.share_of_expenses),
        groups: (Array.isArray(data.groups) ? data.groups : []).map((g) => {
          const r = g as { label?: unknown; total?: unknown }
          return { label: cleanText(r.label), total: money(r.total) }
        }),
      } satisfies AntExpensesPayload
    }),
    settle(async () => {
      const rows = check(
        await db.from('subscriptions').select('id, status, name, period').eq('status', 'active').limit(100),
      )
      const subscriptions = (Array.isArray(rows) ? rows : []) as SubscriptionRow[]
      let charges: SubscriptionChargeRow[] = []
      if (subscriptions.length > 0) {
        const data = check(
          await db
            .from('subscription_charges')
            .select('subscription_id, due_on, amount, original_amount')
            .eq('status', 'posted')
            .in('subscription_id', subscriptions.map((x) => x.id))
            .order('due_on')
            .limit(400),
        )
        charges = (Array.isArray(data) ? data : []).map((c) => {
          const r = c as { subscription_id?: unknown; due_on?: unknown; amount?: unknown; original_amount?: unknown }
          return {
            subscription_id: String(r.subscription_id ?? ''),
            due_on: String(r.due_on ?? '').slice(0, 10),
            amount: money(r.amount),
            original_amount: r.original_amount === null || r.original_amount === undefined ? null : money(r.original_amount),
          }
        })
      }
      return { subscriptions, charges }
    }),
  ])
  const currentRecord = current as { income?: unknown; expense?: unknown; savings_out?: unknown } | null
  return {
    today,
    incomeRows,
    // Consumption: the summary's expense includes money moved to savings, which is not spent.
    monthToDate:
      currentRecord === null
        ? null
        : {
            income: money(currentRecord.income),
            expense: Math.max(0, money(money(currentRecord.expense) - money(currentRecord.savings_out))),
          },
    categoryMonths: current === null || previous === null ? null : [...previous.map(categoryAmounts), categoryAmounts(current)],
    liquidBalance: cardData?.liquidBalance ?? null,
    debt: cardData === null || inst === null ? null : toDebtInputs(cardData.cards, inst),
    ants,
    subscriptions: subs?.subscriptions ?? null,
    subscriptionCharges: subs?.charges ?? [],
  }
}

/**
 * The caller's saved memories (one query, bounded by the cap, oldest first so the block is stable between turns).
 * Never throws: on any failure the turn simply runs without memories.
 */
export async function loadMemories(db: Db): Promise<MemoryRow[]> {
  try {
    const result = await db
      .from('assistant_memories')
      .select('id, kind, content')
      .order('created_at', { ascending: true })
      .limit(MEMORY_LIMIT)
    if (result.error || !Array.isArray(result.data)) return []
    return result.data as MemoryRow[]
  } catch {
    return []
  }
}

/**
 * The caller's profile display name (RLS: only their own row), for the "Person" block of the prompt. Never throws: on any
 * failure the turn runs without a name.
 */
export async function loadDisplayName(db: Db, userId: string | null): Promise<string | null> {
  if (userId === null) return null
  try {
    const result = await db.from('profiles').select('display_name').eq('id', userId).limit(1)
    if (result.error || !Array.isArray(result.data)) return null
    const name = (result.data[0] as { display_name?: unknown } | undefined)?.display_name
    return typeof name === 'string' ? name : null
  } catch {
    return null
  }
}

const WATCH_STATUSES = [
  'created',
  'already_watching',
  'ambiguous',
  'not_found',
  'no_budget',
  'unsupported_currency',
  'already_reached',
  'missing',
] as const

/** What create_assistant_watch returned, without ids (the model never needs the id of a new watch). */
export function shapeWatchResult(raw: unknown): Record<string, unknown> {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const status = (WATCH_STATUSES as readonly string[]).includes(String(r.status)) ? String(r.status) : 'not_found'
  const facts = (typeof r.facts === 'object' && r.facts !== null ? r.facts : null) as Record<string, unknown> | null
  const options = Array.isArray(r.options) ? r.options.map((o) => cleanText(o)).filter((o) => o !== '').slice(0, 8) : null
  return {
    status: status === 'missing' ? 'not_found' : status,
    ...(typeof r.target_name === 'string' ? { target_name: cleanText(r.target_name) } : {}),
    ...(options ? { options } : {}),
    ...(facts
      ? {
          facts: {
            name: cleanText(facts.name),
            currency: facts.currency === 'USD' ? 'USD' : 'ARS',
            spent: money(facts.spent),
            amount: money(facts.amount),
            ...(typeof facts.period === 'string' ? { period: facts.period } : {}),
          },
        }
      : {}),
    ...(typeof r.level === 'number' ? { level: r.level } : {}),
    ...(typeof r.push_enabled === 'boolean' ? { push_enabled: r.push_enabled } : {}),
  }
}

/** list_assistant_watches(): ids stay (cancel_watch needs them), names are cleaned. */
export function shapeWatchList(raw: unknown): Record<string, unknown> {
  const rows = Array.isArray(raw) ? raw : []
  const watches = rows.map((row) => {
    const r = (typeof row === 'object' && row !== null ? row : {}) as Record<string, unknown>
    return {
      id: String(r.id ?? ''),
      kind: String(r.kind ?? ''),
      target_name: cleanText(r.target_name) || 'sin nombre',
      level: toNumber(r.level),
      created_on: typeof r.created_on === 'string' ? r.created_on.slice(0, 10) : null,
    }
  })
  return { count: watches.length, limit: WATCH_LIMIT, watches }
}

// --- convert_currency (slice 2: the assistant answers conversions with the same policy as the app and WhatsApp) ---
// The caller's client can not read fx_rates_daily (server only), so this tool uses the live rates and has no table
// fallback: when they are down it says so. Never throws.
async function runConvertCurrency(
  args: Extract<ToolArgs, { name: 'convert_currency' }>,
  fx: FxProvider,
): Promise<ToolRunResult> {
  let rates
  try {
    rates = await fx.getRates()
  } catch {
    rates = { reference: null, card: null }
  }
  const input = { currency: args.currency, referenceRates: rates.reference, dollarCardRate: rates.card }
  const result =
    args.direction === 'to_ars'
      ? convertToArs({ ...input, amount: args.amount })
      : convertFromArs({ ...input, arsAmount: args.amount })
  if (result.kind === 'unavailable') {
    return {
      content:
        result.reason === 'unknown-currency'
          ? `rate_not_available: no rate for ${args.currency}; tell the person you do not have it`
          : 'rates_unavailable: could not fetch the rates right now; tell the person to try again later and do not invent a number',
      isError: true,
    }
  }
  return serializeToolResult({
    direction: args.direction,
    input: { amount: args.amount, currency: args.currency },
    result: args.direction === 'to_ars' ? { pesos: result.amount } : { amount: result.amount, currency: args.currency },
    method: result.method,
    ars_per_unit: result.arsPerUnit,
    ...(result.usdPerUnit === undefined ? {} : { usd_per_unit: result.usdPerUnit }),
    ...(result.cardUpdatedAt === undefined ? {} : { card_rate_updated_at: result.cardUpdatedAt }),
    note:
      result.method === 'reference'
        ? 'Dólar tarjeta not available: this uses the plain reference rate, so it can differ from what the card charges. Estimate.'
        : 'Estimate at the dólar tarjeta, taxes not included.',
  })
}

const TRIP_PAGE_SIZE = 1000
const TRIP_MAX_PAGES = 5

/** Rows of one trip's expenses, paged under PostgREST's max_rows; reaching the ceiling with a full page reports `truncated`. */
async function fetchTripRows(build: () => DbQuery, tieBreaker = 'id'): Promise<{ rows: unknown[]; truncated: boolean }> {
  const rows: unknown[] = []
  for (let page = 0; page < TRIP_MAX_PAGES; page++) {
    const data = check(await build().order(tieBreaker).range(page * TRIP_PAGE_SIZE, page * TRIP_PAGE_SIZE + TRIP_PAGE_SIZE - 1))
    const batch = Array.isArray(data) ? data : []
    rows.push(...batch)
    if (batch.length < TRIP_PAGE_SIZE) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

/** What one trip has spent, with the same definitions as the app and the encargos evaluator (see trips.ts). */
async function loadTripSpent(db: Db, c: TripCandidate): Promise<TripSpentInput> {
  if (c.kind === 'group') {
    // Shared expenses are in pesos: a budget in dollars has nothing to be compared with.
    if (c.currency !== 'ARS') return { spent: null, reason: 'group_trip_in_usd', notValued: 0, truncated: false }
    const { rows, truncated } = await fetchTripRows(() =>
      db.from('shared_expenses').select('amount').eq('group_id', c.id).eq('status', 'posted'),
    )
    const r: SpentResult = groupTripSpent(rows)
    return { spent: r.spent, reason: null, notValued: 0, truncated }
  }
  const [tx, side] = await Promise.all([
    fetchTripRows(() =>
      db
        .from('transactions')
        .select('amount, trip_amount, original_amount, original_currency')
        .eq('trip_id', c.id)
        .eq('kind', 'expense')
        .eq('status', 'posted'),
    ),
    fetchTripRows(() =>
      db.from('trip_side_expenses').select('amount, currency, fx_rate, trip_amount').eq('trip_id', c.id).eq('status', 'posted'),
    ),
  ])
  const r = personalTripSpent(c.currency, tx.rows, side.rows)
  return { spent: r.spent, reason: null, notValued: r.notValued, truncated: tx.truncated || side.truncated }
}

/** get_trip_status: the caller's personal trips and the group trips of their groups (RLS), one answer per matching trip. */
async function runGetTripStatus(db: Db, tripName: string | null, today: string): Promise<ToolRunResult> {
  const [personal, groupTrips] = await Promise.all([
    db.from('trips').select('id, name, destination, starts_on, ends_on, budget, currency, archived_at').order('starts_on').limit(100),
    db.from('group_trips').select('group_id, starts_on, ends_on, budget, currency, destination').limit(100),
  ])
  const personalRows = check(personal)
  const groupTripRows = check(groupTrips)
  const ids = (Array.isArray(groupTripRows) ? groupTripRows : [])
    .map((r) => (r as { group_id?: unknown }).group_id)
    .filter((id): id is string => typeof id === 'string')
  const groupRows = ids.length === 0 ? [] : check(await db.from('groups').select('id, name, archived_at').in('id', ids))
  const selection = selectTrips(toTripCandidates(personalRows, groupTripRows, groupRows), tripName, today)
  if (selection.status !== 'ok') {
    return serializeToolResult({ status: selection.status, options: shapeTripOptions(selection.options) })
  }
  const trips = await Promise.all(
    selection.picked.map(async (c) => shapeTripStatus(c, await loadTripSpent(db, c), today)),
  )
  return serializeToolResult({ status: 'ok', trips })
}

/**
 * get_group_expenses: the shared expenses (members and guests) of one of the caller's active groups. Everything is read with the caller's JWT:
 * RLS only lets an active member see the rows of their groups. Member names come from get_group_balances (already used by
 * get_group_balances), so no extra RPC is needed.
 */
async function runGetGroupExpenses(
  db: Db,
  args: { groupName: string | null; from: string | null; to: string | null; limit: number },
  userId: string | null,
): Promise<ToolRunResult> {
  const groups = toGroupCandidates(check(await db.rpc('get_my_groups')))
  const selection = selectGroup(groups, args.groupName)
  if (selection.status !== 'ok') {
    return serializeToolResult({ status: selection.status, options: shapeGroupOptions(selection.options) })
  }
  const group = selection.picked
  const dated = (q: DbQuery): DbQuery => {
    let out = q
    if (args.from !== null) out = out.gte('occurred_on', args.from)
    if (args.to !== null) out = out.lte('occurred_on', args.to)
    return out
  }
  const [expenses, splits, guestExpenses, guestParts, guests, balances, categories] = await Promise.all([
    fetchTripRows(() =>
      dated(
        db.from('shared_expenses').select('id, paid_by, amount, description, template_slug, occurred_on, status, created_at').eq('group_id', group.id),
      )
        .order('occurred_on', { ascending: false })
        .order('created_at', { ascending: false }),
    ),
    userId === null
      ? Promise.resolve({ rows: [] as unknown[], truncated: false })
      : fetchTripRows(() => db.from('shared_expense_splits').select('expense_id, share_amount').eq('group_id', group.id).eq('user_id', userId), 'expense_id'),
    // People without an account: the app only shows their posted expenses.
    fetchTripRows(() =>
      dated(
        db.from('group_guest_expenses').select('id, amount, description, template_slug, occurred_on, status, created_at').eq('group_id', group.id).eq('status', 'posted'),
      )
        .order('occurred_on', { ascending: false })
        .order('created_at', { ascending: false }),
    ),
    fetchTripRows(
      () => db.from('group_guest_expense_parts').select('expense_id, person_id, role, amount').eq('group_id', group.id).order('expense_id').order('person_id'),
      'role',
    ),
    fetchTripRows(() => db.from('group_guests').select('id, name, linked_user_id').eq('group_id', group.id)),
    db.rpc('get_group_balances', { p_group: group.id }),
    db.from('category_templates').select('slug, name'),
  ])
  const categoryRows = check(categories)
  return serializeToolResult(
    shapeGroupExpenses(
      group,
      {
        expenses: expenses.rows,
        mySplits: splits.rows,
        guestExpenses: guestExpenses.rows,
        guestParts: guestParts.rows,
        guests: guests.rows,
        balances: check(balances),
        categories: Array.isArray(categoryRows) ? categoryRows : [],
        truncated: expenses.truncated || splits.truncated || guestExpenses.truncated || guestParts.truncated,
      },
      userId,
      args.limit,
      { from: args.from, to: args.to },
    ),
  )
}

/** Runs one tool call. Never throws and never returns raw database messages: the model gets short codes only. */
export async function executeTool(
  db: Db,
  name: string,
  rawInput: unknown,
  ctx: ToolContext,
): Promise<ToolRunResult> {
  const parsed = parseToolInput(name, rawInput, ctx.today)
  if (!parsed.ok) return { content: parsed.error, isError: true }
  try {
    const args = parsed.args
    switch (args.name) {
      case 'get_period_summary': {
        // The RPC takes an exclusive end date.
        const data = check(
          await db.rpc('get_period_summary', { p_from: args.from, p_to: addDays(args.to, 1) }),
        )
        return serializeToolResult(shapePeriodSummary(data, args.from, args.to))
      }
      case 'list_transactions': {
        const filtered = args.category !== null
        let query = db
          .from('transactions')
          .select(
            `occurred_on, kind, amount, note, ${filtered ? 'categories!inner(name)' : 'categories(name)'}, accounts(name)`,
            { count: 'exact' },
          )
          .eq('status', 'posted')
          .in('kind', args.type ? [args.type] : ['expense', 'income'])
          .gte('occurred_on', args.from)
          .lte('occurred_on', args.to)
        if (args.category !== null) {
          query = query.ilike('categories.name', `%${escapeLike(args.category)}%`)
        }
        if (args.minAmount !== null) query = query.gte('amount', args.minAmount)
        if (args.maxAmount !== null) query = query.lte('amount', args.maxAmount)
        const result = await query
          .order('occurred_on', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(args.limit)
        const data = check(result)
        return serializeToolResult(shapeTransactions(data, result.count ?? null, args.limit, ctx.today))
      }
      case 'get_upcoming_dues': {
        const horizon = addDays(ctx.today, args.days)
        const overdueFrom = addDays(ctx.today, -LIMITS.overdueWindowDays)
        const [occurrences, fixed, subs, installments, unconfirmed] = await Promise.all([
          db
            .from('fixed_expense_occurrences')
            // !inner + parent filter: pausing a fixed expense keeps its pending occurrences, they are not due.
            .select('due_on, rescheduled_to, expected_amount, fixed_expenses!inner(name, status)')
            .eq('status', 'pending')
            .eq('fixed_expenses.status', 'active')
            // Effective date (rescheduled_to if set, else due_on) inside [overdueFrom, horizon]; the limit comes after.
            .or(
              `and(rescheduled_to.is.null,due_on.gte.${overdueFrom},due_on.lte.${horizon}),and(rescheduled_to.gte.${overdueFrom},rescheduled_to.lte.${horizon})`,
            )
            .order('due_on')
            .limit(200),
          db
            .from('fixed_expenses')
            .select('name, amount, next_due_on, period')
            .eq('status', 'active')
            .gte('next_due_on', overdueFrom)
            .lte('next_due_on', horizon)
            .order('next_due_on')
            .limit(60),
          db
            .from('subscriptions')
            .select('name, amount, next_charge_on, period')
            .eq('status', 'active')
            .gte('next_charge_on', overdueFrom)
            .lte('next_charge_on', horizon)
            .order('next_charge_on')
            .limit(60),
          db
            .from('transactions')
            .select('occurred_on, amount, installment_number, installments_total, installment_plan_id, status')
            .in('status', ['posted', 'scheduled'])
            .eq('kind', 'expense')
            .not('installment_plan_id', 'is', null)
            .gte('occurred_on', ctx.today) // dated today = not yet charged (same rule as the app)
            .lte('occurred_on', horizon)
            .order('occurred_on')
            .limit(60),
          // Scheduled installments whose statement already closed and were never confirmed, REGARDLESS of age: they are in the
          // debt totals, so they must be in the list too. Most recent first, bounded.
          db
            .from('transactions')
            .select('occurred_on, amount, installment_number, installments_total, installment_plan_id, status')
            .eq('status', 'scheduled')
            .eq('kind', 'expense')
            .not('installment_plan_id', 'is', null)
            .lte('occurred_on', addDays(ctx.today, -1))
            .order('occurred_on', { ascending: false })
            .limit(60),
        ])
        const listOf = (data: unknown): unknown[] => (Array.isArray(data) ? data : [])
        const installmentRows = [...listOf(check(installments)), ...listOf(check(unconfirmed))]
        const planIds = [
          ...new Set(
            (Array.isArray(installmentRows) ? installmentRows : [])
              .map((r) => (r as { installment_plan_id?: unknown }).installment_plan_id)
              .filter((id): id is string => typeof id === 'string'),
          ),
        ]
        const planNames = new Map<string, string>()
        if (planIds.length > 0) {
          const plans = check(await db.from('installment_plans').select('id, description').in('id', planIds))
          for (const p of Array.isArray(plans) ? plans : []) {
            const { id, description } = p as { id?: unknown; description?: unknown }
            if (typeof id === 'string' && typeof description === 'string') planNames.set(id, description)
          }
        }
        const items = toDueItems({
          occurrences: check(occurrences),
          fixedExpenses: check(fixed),
          subscriptions: check(subs),
          installments: installmentRows,
          planNames,
          horizon,
          overdueFrom,
          today: ctx.today,
        })
        return serializeToolResult(buildDues(items, ctx.today, args.days))
      }
      case 'get_installments': {
        const { plans, rows, truncated } = await loadInstallmentInputs(db, ctx.today)
        return withCard('installments', serializeToolResult(summarizeInstallments(plans, rows, ctx.today, { truncated })))
      }
      case 'get_subscriptions': {
        const data = check(
          await db
            .from('subscriptions')
            .select('name, plan, amount, currency, usd_amount, period, next_charge_on, status')
            .in('status', ['active', 'paused'])
            .order('next_charge_on')
            .limit(60),
        )
        return serializeToolResult(summarizeSubscriptions(data))
      }
      case 'get_group_balances': {
        const groups = check(await db.rpc('get_my_groups'))
        const list = (Array.isArray(groups) ? groups : []).slice(0, LIMITS.maxGroups)
        const balances = new Map<string, unknown>()
        await Promise.all(
          list.map(async (g) => {
            const id = (g as { id?: unknown }).id
            if (typeof id !== 'string') return
            balances.set(id, check(await db.rpc('get_group_balances', { p_group: id })))
          }),
        )
        return serializeToolResult(shapeGroupBalances(list, balances, ctx.userId))
      }
      case 'get_group_expenses':
        return await runGetGroupExpenses(db, args, ctx.userId)
      case 'get_small_expenses': {
        const data = check(
          await db.rpc('get_ant_expenses', { p_month: args.month, p_max_amount: args.threshold }),
        )
        return serializeToolResult(shapeAnts(data))
      }
      case 'get_budgets': {
        const data = check(await db.rpc('get_budget_status', { p_month: args.month }))
        return withCard('budgets', serializeToolResult(shapeBudgets(data, args.month)))
      }
      case 'get_financial_snapshot':
        return serializeToolResult(buildSnapshotResult(await gatherSnapshot(db, ctx.today)))
      case 'compare_installments_vs_cash':
        return serializeToolResult(runInstallmentsVsCash(args))
      case 'estimate_card_minimum_payment_cost':
        return serializeToolResult(runCardMinimumCost(args))
      case 'suggest_salary_distribution':
        return serializeToolResult(runSalaryDistribution(args))
      case 'simulate_debt_payoff':
        return serializeToolResult(runDebtPayoff(args, await loadDebtInputs(db, ctx.today)))
      case 'convert_currency':
        return await runConvertCurrency(args, ctx.fx ?? createFxProvider(undefined))
      case 'remember': {
        const res = await db.rpc('save_assistant_memory', { p_kind: args.kind, p_content: args.content })
        if (res.error) {
          // The typed error of the database: the model must tell the person how to free space.
          if (res.error.message?.includes('memory_limit_reached')) {
            return {
              content: `memory_limit_reached: ${MEMORY_LIMIT} notes saved; tell the person they can delete some in Configuración → Lo que Moni sabe de vos`,
              isError: true,
            }
          }
          throw new ToolDbError(res.error.code ?? 'db_error')
        }
        const already = (res.data as { already_saved?: unknown } | null)?.already_saved === true
        return {
          content: already ? 'already_saved: that note already existed' : 'saved',
          isError: false,
          ...(already ? {} : { memoryEffect: 'saved' as const }),
        }
      }
      case 'forget_memory': {
        const deleted = check(await db.rpc('delete_assistant_memory', { p_id: args.id }))
        if (deleted !== true) return { content: 'memory_not_found: no saved memory has that id', isError: true }
        return { content: 'forgotten', isError: false, memoryEffect: 'forgotten' }
      }
      case 'create_watch': {
        const res = await db.rpc('create_assistant_watch', { p_kind: args.kind, p_target: args.targetName })
        if (res.error) {
          if (res.error.message?.includes('watch_limit_reached')) {
            return {
              content: `watch_limit_reached: ${WATCH_LIMIT} active encargos; tell the person to cancel one first (you can list them with list_watches)`,
              isError: true,
            }
          }
          throw new ToolDbError(res.error.code ?? 'db_error')
        }
        return serializeToolResult(shapeWatchResult(res.data))
      }
      case 'list_watches':
        return serializeToolResult(shapeWatchList(check(await db.rpc('list_assistant_watches'))))
      case 'cancel_watch': {
        const cancelled = check(await db.rpc('cancel_assistant_watch', { p_id: args.id }))
        if (cancelled !== true) return { content: 'watch_not_found: no active encargo has that id', isError: true }
        return { content: 'cancelled', isError: false }
      }
      case 'get_trip_status':
        return await runGetTripStatus(db, args.tripName, ctx.today)
      case 'get_goals_and_savings': {
        const [overview, ahorros] = await Promise.all([
          db.rpc('get_savings_overview'),
          db.from('ahorro_entries').select('currency, kind, amount, status'),
        ])
        const goals = (check(overview) as { goals?: unknown } | null)?.goals
        return withCard('savings', serializeToolResult(shapeGoalsAndSavings(goals, check(ahorros))))
      }
    }
  } catch (error) {
    // Only a short code: database messages could carry data and are never shown to the model or the client.
    console.error('insights-chat: tool failed', name, error instanceof ToolDbError ? error.code : 'unknown')
    if (name === 'remember' || name === 'forget_memory') {
      return { content: 'write_failed: the change was NOT made; do not tell the person it was saved or forgotten', isError: true }
    }
    if (name === 'create_watch' || name === 'cancel_watch') {
      return { content: 'write_failed: the encargo was NOT changed; do not tell the person it was created or cancelled', isError: true }
    }
    return { content: 'tool_failed: could not read that data right now', isError: true }
  }
}
