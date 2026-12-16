// "Snapshot financiero": deterministic, read-only calculations describing where a person's money stands right
// now. Fase 1 of a 6-phase plan — this module only builds and tests the math; nothing calls it yet. Fases 3/4
// will import it from `insights-chat` (a new tool) and from a future push-generation function, which is why it
// lives here instead of under `insights-chat/` or `push-send/`.
//
// Pure functions only, no Deno-specific globals and no npm imports (same reason as `_shared/http.ts`): every
// function takes already-fetched plain data — arrays/objects shaped like a Supabase `select()`/`rpc()` result —
// and returns a plain result. Nothing in here talks to a database or to the network, so Vitest runs it from the
// Node project exactly like `insights-chat/lib.ts` and `_shared/http.ts` already do.
//
// Units: amounts are ARS pesos as plain numbers (e.g. 12345.5), the same way Postgres `numeric` columns come
// back through PostgREST/RPC and the same convention `supabase/functions/*/lib.ts` already uses (see their
// `money()`/`toNumber()` helpers). This is NOT `src/shared/lib/money.ts`'s integer-`Cents` convention — that
// type belongs to the client bundle and is intentionally not imported here (no path aliases, no framework
// types in this layer; see the module-level note on each type ported from `src/features/*`).
//
// Interest/TNA/TEA/CFT gap: nothing in `supabase/migrations/*.sql` stores a credit card or installment
// interest rate (`accounts` only has `credit_limit`, `closing_day`, `due_day`; checked across every migration).
// Every field below that would need a rate (`monthlyInterestCostPesos`) is typed as a literal `null` with a
// comment, never a guessed number — see the dedicated section near the bottom.

// ---------------------------------------------------------------------------------------------------------
// Small local helpers (intentionally duplicated rather than imported: this file has zero dependencies on any
// other Edge Function, the same way `_shared/http.ts` keeps its own tiny helpers instead of reaching into
// `parse-movements/lib.ts`).

/** ARS pesos as a plain number, e.g. `12345.5` — see the module header for why this is not integer cents. */
export type Pesos = number

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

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

/** Whole days from `from` to `to` (positive when `to` is later), both "YYYY-MM-DD". */
function daysBetween(from: string, to: string): number {
  const a = parseIsoDate(from)
  const b = parseIsoDate(to)
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000)
}

// ---------------------------------------------------------------------------------------------------------
// 1. Income / payday
//
// There is no "salary" or "payday" table in the schema: income is just `transactions.kind = 'income'`. The
// estimate below only ever looks at amounts and dates the person already recorded — it never invents a figure,
// only a *date pattern* inferred from history, and every result says how many months it is based on.

export interface IncomeTransactionRow {
  /** "YYYY-MM-DD". Caller passes only posted income transactions (same pre-filtering convention as the rest of
   *  this module and of `insights-chat/tools.ts`: the DB query applies `.eq('status','posted')`, not this fn). */
  occurred_on: string
  amount: Pesos
}

export interface PaydayEstimate {
  /** Date of the largest income transaction in the most recent month that has one; null without any income. */
  lastPaydayOn: string | null
  /** Day-of-month (1-31) the estimate is based on, averaged over up to the last 3 months with income. */
  estimatedDayOfMonth: number | null
  /** Projected date of the next payday on or after `today`; null without enough history to estimate one. */
  nextPaydayOn: string | null
  /** How many distinct months the estimate is based on (1-3). 0 means no income was found at all. */
  monthsObserved: number
}

/**
 * Picks, per calendar month, the single largest income transaction (the salary, not a small refund), then
 * averages its day-of-month over the last up to 3 such months to project the next one. A lone month still
 * yields an estimate (`monthsObserved: 1`); callers can use that count as a confidence signal.
 */
export function estimatePayday(incomeRows: readonly IncomeTransactionRow[], today: string): PaydayEstimate {
  const byMonth = new Map<string, IncomeTransactionRow>()
  for (const row of incomeRows) {
    const month = row.occurred_on.slice(0, 7)
    const current = byMonth.get(month)
    if (!current || row.amount > current.amount) byMonth.set(month, row)
  }
  const candidates = [...byMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([, row]) => row)
  if (candidates.length === 0) {
    return { lastPaydayOn: null, estimatedDayOfMonth: null, nextPaydayOn: null, monthsObserved: 0 }
  }
  const last = candidates[candidates.length - 1] as IncomeTransactionRow
  const recent = candidates.slice(-3)
  const days = recent.map((c) => parseIsoDate(c.occurred_on).day)
  const estimatedDayOfMonth = Math.round(days.reduce((s, d) => s + d, 0) / days.length)
  const nextPaydayOn = projectNextMonthlyDate(today, estimatedDayOfMonth)
  return { lastPaydayOn: last.occurred_on, estimatedDayOfMonth, nextPaydayOn, monthsObserved: candidates.length }
}

/** The next date on or after `today` whose day-of-month is `day` (clamped to short months). */
function projectNextMonthlyDate(today: string, day: number): string {
  const { year, month } = parseIsoDate(today)
  const thisMonth = isoDate(year, month, day)
  if (thisMonth >= today) return thisMonth
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  return isoDate(nextYear, nextMonth, day)
}

// ---------------------------------------------------------------------------------------------------------
// Monthly income/expense/fixed/variable totals
//
// "Fixed" mirrors `src/features/health/domain/healthInputs.ts`'s `buildHealthInputs`: fixed-expense payments
// plus subscription charges posted in the month (installments are tracked separately, as debt, not as "fixed"
// spending). "Variable" is whatever is left of total expenses once fixed commitments and installments are
// taken out — the person's actual discretionary spending for the month.

export interface MonthActivityInput {
  /** "YYYY-MM", the month being summarized. */
  month: string
  /** Posted income transactions of the month. */
  incomeRows: readonly IncomeTransactionRow[]
  /** Posted expense transactions of the month (every category, including installment and fixed/subscription
   *  charges that post as ordinary expenses — they are not double counted: see `fixedRows`/`installmentRows`
   *  below, which only ever subtract from this same total, never add to it separately). */
  expenseTotalPesos: Pesos
  /** Posted `fixed_expense_payments` of the month. */
  fixedPaymentRows: readonly { amount: Pesos }[]
  /** Posted `subscription_charges` of the month. */
  subscriptionChargeRows: readonly { amount: Pesos }[]
  /** Posted expense transactions of the month that carry an `installment_plan_id`. */
  installmentRows: readonly { amount: Pesos }[]
}

export interface MonthActivity {
  month: string
  incomeTotalPesos: Pesos
  expenseTotalPesos: Pesos
  fixedTotalPesos: Pesos
  installmentsTotalPesos: Pesos
  /** `expenseTotalPesos - fixedTotalPesos - installmentsTotalPesos`, floored at 0. */
  variableTotalPesos: Pesos
}

export function summarizeMonthActivity(input: MonthActivityInput): MonthActivity {
  const incomeTotalPesos = round2(input.incomeRows.reduce((s, r) => s + r.amount, 0))
  const fixedTotalPesos = round2(
    input.fixedPaymentRows.reduce((s, r) => s + r.amount, 0) +
      input.subscriptionChargeRows.reduce((s, r) => s + r.amount, 0),
  )
  const installmentsTotalPesos = round2(input.installmentRows.reduce((s, r) => s + r.amount, 0))
  const variableTotalPesos = Math.max(0, round2(input.expenseTotalPesos - fixedTotalPesos - installmentsTotalPesos))
  return {
    month: input.month,
    incomeTotalPesos,
    expenseTotalPesos: round2(input.expenseTotalPesos),
    fixedTotalPesos,
    installmentsTotalPesos,
    variableTotalPesos,
  }
}

// ---------------------------------------------------------------------------------------------------------
// Free margin and daily available spend until the next payday

export interface PaydayMarginInput {
  today: string
  /** From `estimatePayday().nextPaydayOn`; null when there is not enough history to project one. */
  nextPaydayOn: string | null
  /** Income already counted for the current pay period (e.g. `MonthActivity.incomeTotalPesos`). */
  incomeThisPeriodPesos: Pesos
  /** Fixed expenses + subscriptions + installments still due between today and `nextPaydayOn` (sum already
   *  computed by the caller, e.g. from the same rows `get_upcoming_dues` uses). */
  committedRemainingPesos: Pesos
  /** Expenses already posted so far in the current pay period. */
  spentSoFarPesos: Pesos
}

export interface PaydayMargin {
  /** Days from today to `nextPaydayOn`, today included; null without a projected payday. */
  daysUntilPayday: number | null
  /** `incomeThisPeriodPesos - committedRemainingPesos - spentSoFarPesos`; can be negative. Null without a
   *  projected payday (there is no horizon to measure the margin against). */
  marginPesos: Pesos | null
  /** `marginPesos` spread evenly over the remaining days; 0 when the margin is zero or negative. */
  dailyAvailablePesos: Pesos | null
  /** How far spending already is past the margin; 0 when within it. */
  overspentPesos: Pesos | null
}

export function freeMarginUntilPayday(input: PaydayMarginInput): PaydayMargin {
  if (input.nextPaydayOn === null) {
    return { daysUntilPayday: null, marginPesos: null, dailyAvailablePesos: null, overspentPesos: null }
  }
  const daysUntilPayday = Math.max(1, daysBetween(input.today, input.nextPaydayOn) + 1)
  const marginPesos = round2(
    input.incomeThisPeriodPesos - input.committedRemainingPesos - input.spentSoFarPesos,
  )
  return {
    daysUntilPayday,
    marginPesos,
    dailyAvailablePesos: marginPesos > 0 ? round2(marginPesos / daysUntilPayday) : 0,
    overspentPesos: marginPesos < 0 ? round2(-marginPesos) : 0,
  }
}

// ---------------------------------------------------------------------------------------------------------
// 2. Spending pace: this month vs. last month vs. 3-month average, by category.

export interface CategoryAmount {
  category_id: string
  category_name: string
  amount: Pesos
}

export interface CategoryPace {
  categoryId: string
  categoryName: string
  currentPesos: Pesos
  lastMonthPesos: Pesos
  /** Average over whichever of `previousMonths` had spending in this category; 0 without any. */
  threeMonthAveragePesos: Pesos
  /** Null when there was nothing to compare against (division by zero). */
  changeVsLastMonthPercent: number | null
  changeVsAveragePercent: number | null
}

export interface SpendingPace {
  month: string
  currentTotalPesos: Pesos
  lastMonthTotalPesos: Pesos
  threeMonthAverageTotalPesos: Pesos
  changeVsLastMonthPercent: number | null
  changeVsAveragePercent: number | null
  /** Sorted by `currentPesos` descending. */
  categories: CategoryPace[]
}

/**
 * `previousMonths` is the last (up to 3) completed months before `month`, oldest first; its last entry is
 * "last month". Categories present in `current` but not in history still get a pace row (zeros for history).
 */
export function computeSpendingPace(
  month: string,
  current: readonly CategoryAmount[],
  previousMonths: readonly (readonly CategoryAmount[])[],
): SpendingPace {
  const lastMonth = previousMonths[previousMonths.length - 1] ?? []
  const lastMonthByCategory = new Map(lastMonth.map((c) => [c.category_id, c.amount]))
  const categories: CategoryPace[] = current.map((slice) => {
    const history = previousMonths
      .map((m) => m.find((c) => c.category_id === slice.category_id)?.amount ?? 0)
      .filter((a) => a > 0)
    const averagePesos = history.length > 0 ? round2(history.reduce((s, a) => s + a, 0) / history.length) : 0
    const lastMonthPesos = lastMonthByCategory.get(slice.category_id) ?? 0
    return {
      categoryId: slice.category_id,
      categoryName: slice.category_name,
      currentPesos: round2(slice.amount),
      lastMonthPesos: round2(lastMonthPesos),
      threeMonthAveragePesos: averagePesos,
      changeVsLastMonthPercent: percentChange(slice.amount, lastMonthPesos),
      changeVsAveragePercent: percentChange(slice.amount, averagePesos),
    }
  })
  categories.sort((a, b) => b.currentPesos - a.currentPesos)
  const currentTotalPesos = round2(current.reduce((s, c) => s + c.amount, 0))
  const lastMonthTotalPesos = round2(lastMonth.reduce((s, c) => s + c.amount, 0))
  const threeMonthAverageTotalPesos = round2(
    previousMonths.reduce((s, m) => s + m.reduce((s2, c) => s2 + c.amount, 0), 0) /
      Math.max(1, previousMonths.length),
  )
  return {
    month,
    currentTotalPesos,
    lastMonthTotalPesos,
    threeMonthAverageTotalPesos,
    changeVsLastMonthPercent: percentChange(currentTotalPesos, lastMonthTotalPesos),
    changeVsAveragePercent: percentChange(currentTotalPesos, threeMonthAverageTotalPesos),
    categories,
  }
}

function percentChange(current: number, base: number): number | null {
  if (base <= 0) return null
  return Math.round(((current - base) / base) * 100)
}

// ---------------------------------------------------------------------------------------------------------
// 3. Debt: credit cards and installment plans.
//
// INTEREST-RATE GAP (confirmed, not guessed): `supabase/migrations/*.sql` has no TNA/TEA/CFT/interest column
// anywhere — `accounts` only stores `credit_limit`, `closing_day`, `due_day` for a credit card, and
// `installment_plans` only stores the total amount and the installment count. A monthly interest cost cannot
// be derived without a rate the app never records, so `monthlyInterestCostPesos` is always `null` below. Do
// not fill it in with an assumed/"typical" Argentine card rate — that would misinform exactly the kind of
// decision this module exists to support. This needs a product decision (add a rate field, or accept the gap).

/** Shape this module needs from `public.get_card_overview()` (see `20261033000000_credit_card_statements_and_installments.sql`); pass its JSON output straight through after picking these fields. */
export interface CreditCardOverviewRow {
  account_id: string
  account_name: string
  /** `billed + open + future` from `get_card_overview`. */
  debt_total: Pesos
  credit_limit: Pesos | null
  next_due_on: string | null
}

export interface CreditCardDebt {
  accountId: string
  accountName: string
  balancePesos: Pesos
  creditLimitPesos: Pesos | null
  /** `balance / limit * 100`; null without a configured limit. */
  utilizationPercent: number | null
  dueOn: string | null
  /** Moni does not record a card's actual minimum-payment rule (issuer-specific, not in the schema), so this is
   *  the full statement balance — the only "amount owed" figure the app actually has. Null when there is no debt. */
  minimumPaymentEquivalentPesos: Pesos | null
  /** Always `null`: no interest rate is stored anywhere in the schema. See the section header above. */
  monthlyInterestCostPesos: null
}

export function summarizeCreditCardDebt(row: CreditCardOverviewRow): CreditCardDebt {
  const utilizationPercent =
    row.credit_limit !== null && row.credit_limit > 0
      ? round2((row.debt_total / row.credit_limit) * 100)
      : null
  return {
    accountId: row.account_id,
    accountName: row.account_name,
    balancePesos: round2(row.debt_total),
    creditLimitPesos: row.credit_limit,
    utilizationPercent,
    dueOn: row.next_due_on,
    minimumPaymentEquivalentPesos: row.debt_total > 0 ? round2(row.debt_total) : null,
    monthlyInterestCostPesos: null,
  }
}

export interface InstallmentPlanRow {
  id: string
  description: string
  installments_count: number
  purchase_on: string
}

export interface InstallmentTransactionRow {
  installment_plan_id: string
  /** Scheduled date of this installment. Caller passes only rows dated today or later (same convention as
   *  `insights-chat/tools.ts`'s `fetchFutureInstallments`/`get_installments`). */
  occurred_on: string
  amount: Pesos
  /** 'scheduled' = a later installment the person has not confirmed yet: committed, but not posted (not spent, and NOT
   *  inside the card balance). Absent or 'posted' = confirmed (inside the card balance). */
  status?: 'posted' | 'scheduled'
}

export interface InstallmentPlanDebt {
  planId: string
  description: string
  installmentsTotal: number
  installmentsRemaining: number
  remainingBalancePesos: Pesos
  nextDueOn: string | null
  nextInstallmentAmountPesos: Pesos | null
  /** Whether the next installment is confirmed (posted); null without a next installment. */
  nextInstallmentConfirmed: boolean | null
  /** Remaining installments already confirmed: they are inside the card balance. */
  confirmedRemainingPesos: Pesos
  /** Remaining installments still waiting for the person's confirmation ("por confirmar"): not in the card balance. */
  unconfirmedRemainingPesos: Pesos
  unconfirmedInstallments: number
  /** Always `null`: no interest rate is stored anywhere in the schema. See the section header above. */
  monthlyInterestCostPesos: null
}

/** Same grouping idea as `insights-chat/lib.ts`'s `summarizeInstallments`, reused here for the snapshot. */
export function summarizeInstallmentPlansDebt(
  plans: readonly InstallmentPlanRow[],
  futureInstallments: readonly InstallmentTransactionRow[],
): InstallmentPlanDebt[] {
  const byPlan = new Map<string, InstallmentTransactionRow[]>()
  for (const row of futureInstallments) {
    const list = byPlan.get(row.installment_plan_id) ?? []
    list.push(row)
    byPlan.set(row.installment_plan_id, list)
  }
  const out: InstallmentPlanDebt[] = []
  for (const plan of plans) {
    const rest = (byPlan.get(plan.id) ?? []).slice().sort((a, b) => (a.occurred_on < b.occurred_on ? -1 : 1))
    if (rest.length === 0) continue
    const remainingBalancePesos = round2(rest.reduce((s, r) => s + r.amount, 0))
    const unconfirmed = rest.filter((r) => r.status === 'scheduled')
    const unconfirmedRemainingPesos = round2(unconfirmed.reduce((s, r) => s + r.amount, 0))
    out.push({
      planId: plan.id,
      description: plan.description,
      installmentsTotal: plan.installments_count,
      installmentsRemaining: rest.length,
      remainingBalancePesos,
      nextDueOn: rest[0]?.occurred_on ?? null,
      nextInstallmentAmountPesos: rest[0] ? round2(rest[0].amount) : null,
      nextInstallmentConfirmed: rest[0] ? rest[0].status !== 'scheduled' : null,
      confirmedRemainingPesos: round2(remainingBalancePesos - unconfirmedRemainingPesos),
      unconfirmedRemainingPesos,
      unconfirmedInstallments: unconfirmed.length,
      monthlyInterestCostPesos: null,
    })
  }
  return out.sort((a, b) => ((a.nextDueOn ?? '') < (b.nextDueOn ?? '') ? -1 : 1))
}

export interface DebtSnapshot {
  creditCards: CreditCardDebt[]
  installmentPlans: InstallmentPlanDebt[]
  totalCardBalancePesos: Pesos
  totalInstallmentBalancePesos: Pesos
  /** Installments waiting for confirmation (all plans): committed, but in no card balance. */
  totalUnconfirmedInstallmentPesos: Pesos
  /** Everything owed or committed on cards, each peso once: the card balances (they already contain the CONFIRMED installments)
   *  plus the installments still waiting for confirmation (not posted, so outside the balances). Never add
   *  `totalInstallmentBalancePesos` to the balances. Before scheduled installments existed every installment was posted, so
   *  the old `cards + installments` formula counted all of them twice. */
  totalDebtPesos: Pesos
}

export function buildDebtSnapshot(
  cards: readonly CreditCardOverviewRow[],
  plans: readonly InstallmentPlanRow[],
  futureInstallments: readonly InstallmentTransactionRow[],
): DebtSnapshot {
  const creditCards = cards.map(summarizeCreditCardDebt)
  const installmentPlans = summarizeInstallmentPlansDebt(plans, futureInstallments)
  const totalCardBalancePesos = round2(creditCards.reduce((s, c) => s + c.balancePesos, 0))
  const totalInstallmentBalancePesos = round2(installmentPlans.reduce((s, p) => s + p.remainingBalancePesos, 0))
  const totalUnconfirmedInstallmentPesos = round2(installmentPlans.reduce((s, p) => s + p.unconfirmedRemainingPesos, 0))
  return {
    creditCards,
    installmentPlans,
    totalCardBalancePesos,
    totalInstallmentBalancePesos,
    totalUnconfirmedInstallmentPesos,
    totalDebtPesos: round2(totalCardBalancePesos + totalUnconfirmedInstallmentPesos),
  }
}

// ---------------------------------------------------------------------------------------------------------
// 4. Ant expenses / subscription price increases / unusual category spending.
//
// Ant-expense detection itself stays in Postgres (`public.get_ant_expenses`, already consumed by
// `insights-chat/tools.ts`'s `get_small_expenses` via `shapeAnts`): this module reuses that computed result
// rather than re-deriving the grouping in TypeScript. The other two detectors below ARE pure TypeScript in the
// client (`src/features/insights/domain/insights.ts`'s `subscriptionInsights`/`unusualInsights`) with no
// framework or path-alias dependency beyond a `Cents` type alias, so their exact algorithm and thresholds are
// ported here verbatim against plain, snake_case row shapes instead of the client's `Cents`/`CategorySlice`/
// `Subscription` types (same `UNUSUAL_RATIO`/`UNUSUAL_MIN_HISTORY`; the $10.000 floor is expressed in pesos
// here instead of the client's cents).

/** Shape this module needs from `public.get_ant_expenses()`; pass its JSON output straight through. */
export interface AntExpensesPayload {
  month_total: Pesos
  share_of_expenses: number | null
  groups: readonly { label: string; total: Pesos }[]
}

export interface AntExpensesSummary {
  monthTotalPesos: Pesos
  shareOfExpensesPercent: number | null
  topLabel: string | null
  /** Half of the month's ant-expense total, going by the same "cut half of it" heuristic already used in
   *  `src/features/insights/domain/ants.ts`'s `buildAntsTip` — not a new ratio invented for this module. */
  potentialMonthlySavingsPesos: Pesos | null
}

export function summarizeAntExpenses(payload: AntExpensesPayload | null): AntExpensesSummary | null {
  if (payload === null || payload.groups.length === 0 || payload.month_total <= 0) return null
  const top = [...payload.groups].sort((a, b) => b.total - a.total)[0]
  return {
    monthTotalPesos: round2(payload.month_total),
    shareOfExpensesPercent: payload.share_of_expenses,
    topLabel: top?.label ?? null,
    potentialMonthlySavingsPesos: round2(payload.month_total / 2),
  }
}

export interface SubscriptionRow {
  id: string
  status: 'active' | 'paused' | 'cancelled'
  name: string
  period: 'weekly' | 'monthly' | 'yearly'
}

export interface SubscriptionChargeRow {
  subscription_id: string
  due_on: string
  amount: Pesos
  /** Dollars of a charge billed in USD (null/absent for a peso subscription). When both consecutive charges carry
   *  it, the comparison is made in dollars, so the dollar moving never shows up as a price increase. */
  original_amount?: number | null
  /** Caller passes only posted, non-voided charges (same convention as `src/features/subscriptions/domain/
   *  subscription.ts`'s `isCountedCharge`: `status === 'posted' && !voidedElsewhere`). */
}

export interface SubscriptionIncrease {
  subscriptionId: string
  name: string
  percent: number
  fromPesos: Pesos
  toPesos: Pesos
  period: 'weekly' | 'monthly' | 'yearly'
  /** `toPesos - fromPesos`, converted to a monthly figure: weekly x 52 / 12, yearly / 12. */
  monthlyExtraCostPesos: Pesos
  /** Present only when the increase was measured in dollars (the service raised its USD price). */
  fromUsd?: number
  toUsd?: number
}

/** An extra cost per charge, as a monthly figure: weekly x 52 / 12, yearly / 12, monthly as is. */
function monthlyExtra(period: SubscriptionRow['period'], extra: Pesos): Pesos {
  return period === 'yearly' ? round2(extra / 12) : period === 'weekly' ? round2((extra * 52) / 12) : extra
}

/** Ported from `insights.ts`'s `subscriptionInsights`: active subscriptions whose last posted charge costs
 *  more than the one before it (needs at least two posted charges). */
export function detectSubscriptionIncreases(
  subscriptions: readonly SubscriptionRow[],
  charges: readonly SubscriptionChargeRow[],
): SubscriptionIncrease[] {
  const out: SubscriptionIncrease[] = []
  for (const sub of subscriptions) {
    if (sub.status !== 'active') continue
    const posted = charges
      .filter((c) => c.subscription_id === sub.id)
      .sort((a, b) => (a.due_on < b.due_on ? -1 : 1))
    const last = posted[posted.length - 1]
    const before = posted[posted.length - 2]
    if (!last || !before) continue
    const lastUsd = last.original_amount ?? null
    const beforeUsd = before.original_amount ?? null
    if ((lastUsd === null) !== (beforeUsd === null)) continue // currency changed between charges: not comparable
    if (lastUsd !== null && beforeUsd !== null) {
      // Billed in dollars: compare the dollars. The extra cost in pesos uses the rate of the latest charge.
      if (beforeUsd <= 0 || lastUsd <= beforeUsd || last.amount <= 0) continue
      const extraUsd = round2(lastUsd - beforeUsd)
      const extraPesos = round2(extraUsd * (last.amount / lastUsd))
      out.push({
        subscriptionId: sub.id,
        name: sub.name,
        percent: Math.round((extraUsd / beforeUsd) * 100),
        fromPesos: round2(before.amount),
        toPesos: round2(last.amount),
        period: sub.period,
        monthlyExtraCostPesos: monthlyExtra(sub.period, extraPesos),
        fromUsd: round2(beforeUsd),
        toUsd: round2(lastUsd),
      })
      continue
    }
    if (before.amount <= 0 || last.amount <= before.amount) continue
    const extra = round2(last.amount - before.amount)
    out.push({
      subscriptionId: sub.id,
      name: sub.name,
      percent: Math.round((extra / before.amount) * 100),
      fromPesos: round2(before.amount),
      toPesos: round2(last.amount),
      period: sub.period,
      monthlyExtraCostPesos: monthlyExtra(sub.period, extra),
    })
  }
  return out.sort((a, b) => b.percent - a.percent)
}

export const UNUSUAL_RATIO = 1.5
/** $10.000 ARS, same floor as `insights.ts`'s `UNUSUAL_MIN_EXTRA_CENTS` (there expressed in cents). */
export const UNUSUAL_MIN_EXTRA_PESOS = 10_000
export const UNUSUAL_MIN_HISTORY = 2

export interface UnusualCategorySpending {
  categoryId: string
  categoryName: string
  currentPesos: Pesos
  averagePesos: Pesos
  extraPesos: Pesos
  percent: number
}

/** Ported from `insights.ts`'s `unusualInsights`. The client also skips categories whose id starts with
 *  `"template:"` — a client-only synthetic id for an empty budget card that never reaches a real DB row, so
 *  it is dropped here on purpose: every `category_id` this module sees is a real category. */
export function detectUnusualCategorySpending(
  current: readonly CategoryAmount[],
  previousMonths: readonly (readonly CategoryAmount[])[],
  limit = 2,
): UnusualCategorySpending[] {
  const out: UnusualCategorySpending[] = []
  for (const slice of current) {
    const history = previousMonths
      .map((m) => m.find((c) => c.category_id === slice.category_id)?.amount ?? 0)
      .filter((a) => a > 0)
    if (history.length < UNUSUAL_MIN_HISTORY) continue
    const average = round2(history.reduce((s, a) => s + a, 0) / history.length)
    const extra = round2(slice.amount - average)
    if (slice.amount < average * UNUSUAL_RATIO || extra < UNUSUAL_MIN_EXTRA_PESOS) continue
    out.push({
      categoryId: slice.category_id,
      categoryName: slice.category_name,
      currentPesos: round2(slice.amount),
      averagePesos: average,
      extraPesos: extra,
      percent: Math.round((extra / average) * 100),
    })
  }
  return out.sort((a, b) => b.extraPesos - a.extraPesos).slice(0, limit)
}

// ---------------------------------------------------------------------------------------------------------
// 5. End-of-month projection and payday risk flag.
//
// Same spirit as `get_weekly_digest`'s "poco saldo" warning (`supabase/migrations/20261125000000_weekly_
// digest_push.sql`): project the current pace forward and flag it when the balance will not cover it, as a
// reusable pure function instead of SQL.

export interface EndOfMonthProjectionInput {
  /** "YYYY-MM-01" of the month being projected. */
  monthStart: string
  today: string
  spentSoFarPesos: Pesos
  /** Null when there is no income recorded for the month at all. */
  incomeThisMonthPesos: Pesos | null
}

export interface EndOfMonthProjection {
  daysElapsed: number
  daysInMonth: number
  daysLeft: number
  /** `spentSoFar / daysElapsed * daysInMonth` — the simple run-rate projection, same idea `get_weekly_digest`
   *  uses for its daily pace, just carried to the end of the month instead of the end of the week. */
  projectedExpenseTotalPesos: Pesos
  /** `incomeThisMonthPesos - projectedExpenseTotalPesos`; null without income to measure against. */
  projectedSavingsPesos: Pesos | null
}

export function projectEndOfMonth(input: EndOfMonthProjectionInput): EndOfMonthProjection {
  const { year, month } = parseIsoDate(input.monthStart)
  const daysInMonth = daysInMonthUtc(year, month)
  const daysElapsed = Math.max(1, daysBetween(input.monthStart, input.today) + 1)
  const daysLeft = Math.max(0, daysInMonth - daysElapsed)
  const dailyPace = input.spentSoFarPesos / daysElapsed
  const projectedExpenseTotalPesos = round2(dailyPace * daysInMonth)
  return {
    daysElapsed,
    daysInMonth,
    daysLeft,
    projectedExpenseTotalPesos,
    projectedSavingsPesos:
      input.incomeThisMonthPesos === null ? null : round2(input.incomeThisMonthPesos - projectedExpenseTotalPesos),
  }
}

export type PaceRiskSeverity = 'none' | 'watch' | 'risk'

export interface PaydayRiskInput {
  /** Cash/bank/wallet balance, excluding credit cards (same rule `get_weekly_digest` uses). */
  balancePesos: Pesos
  /** Expenses already posted in the current pace window (e.g. this week, or since the last payday). */
  spentPesos: Pesos
  /** Days elapsed in that same window, at least 1. */
  daysElapsedInWindow: number
  /** Days from today to the next payday, at least 1. */
  daysUntilPayday: number
}

export interface PaydayRiskFlag {
  severity: PaceRiskSeverity
  dailyPaceSoFarPesos: Pesos
  /** What the balance allows to spend per day to reach the payday; can be negative. */
  dailyBudgetPesos: Pesos
  /** `dailyPaceSoFar * daysUntilPayday - balance`, floored at 0: how much short the balance falls if the
   *  current pace continues. */
  projectedShortfallPesos: Pesos
}

/** Same comparison `get_weekly_digest` makes in SQL ("¿el saldo alcanza para llegar a fin de mes?"), as a
 *  reusable pure function with a horizon of any length (a payday, not just the end of the month). */
export function assessPaydayRisk(input: PaydayRiskInput): PaydayRiskFlag {
  const daysElapsed = Math.max(1, input.daysElapsedInWindow)
  const daysUntilPayday = Math.max(1, input.daysUntilPayday)
  const dailyPaceSoFarPesos = round2(input.spentPesos / daysElapsed)
  const dailyBudgetPesos = round2(input.balancePesos / daysUntilPayday)
  const projectedShortfallPesos = Math.max(
    0,
    round2(dailyPaceSoFarPesos * daysUntilPayday - input.balancePesos),
  )
  let severity: PaceRiskSeverity = 'none'
  if (input.balancePesos < 0) severity = 'risk'
  else if (dailyPaceSoFarPesos > 0 && projectedShortfallPesos > 0) {
    severity = projectedShortfallPesos >= input.balancePesos ? 'risk' : 'watch'
  }
  return { severity, dailyPaceSoFarPesos, dailyBudgetPesos, projectedShortfallPesos }
}

// ---------------------------------------------------------------------------------------------------------
// 6. Potential-savings estimate per suggested action.

export type SuggestedActionKind = 'cut_unusual_category' | 'reduce_ant_expenses' | 'review_subscription_increase'

export interface SuggestedAction {
  kind: SuggestedActionKind
  /** A category id, a subscription id, or `'ants'` — whatever the action targets. No free text: this data
   *  layer has no user-facing copy to translate (see the module header). */
  targetId: string
  potentialMonthlySavingsPesos: Pesos
}

/**
 * One action per detected signal, each with the potential monthly saving a future UI/push/chat layer can turn
 * into copy: cutting an unusual category back to its 3-month average frees up `current - average`; the ant
 * figure reuses `summarizeAntExpenses`'s "half of it" heuristic; a subscription increase's saving is reverting
 * to the price before the increase. Sorted by potential saving, largest first.
 */
export function buildSuggestedActions(input: {
  unusual: readonly UnusualCategorySpending[]
  ants: AntExpensesSummary | null
  subscriptionIncreases: readonly SubscriptionIncrease[]
}): SuggestedAction[] {
  const actions: SuggestedAction[] = []
  for (const u of input.unusual) {
    actions.push({ kind: 'cut_unusual_category', targetId: u.categoryId, potentialMonthlySavingsPesos: u.extraPesos })
  }
  if (input.ants && input.ants.potentialMonthlySavingsPesos !== null) {
    actions.push({
      kind: 'reduce_ant_expenses',
      targetId: 'ants',
      potentialMonthlySavingsPesos: input.ants.potentialMonthlySavingsPesos,
    })
  }
  for (const s of input.subscriptionIncreases) {
    actions.push({
      kind: 'review_subscription_increase',
      targetId: s.subscriptionId,
      potentialMonthlySavingsPesos: s.monthlyExtraCostPesos,
    })
  }
  return actions.sort((a, b) => b.potentialMonthlySavingsPesos - a.potentialMonthlySavingsPesos)
}
