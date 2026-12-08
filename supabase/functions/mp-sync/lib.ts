// Pure sync core of the mp-sync Edge Function (no Deno / npm imports: fetch, database and crypto are injected, so
// Vitest runs it from Node). index.ts wires Supabase, the key ring and Mercado Pago around it.
//
// Rules (design D9-D13, D18): window = [cursor - 2d, run_end]; the cursor advances ONLY when the whole run completed
// (a partial run is re-read next time, which dedupe on payment_id makes safe); a full page budget halves the window;
// 429 / 5xx back off; 401 refreshes once and persists the ROTATED refresh token before the new access token is used;
// invalid_grant ends the connection as token_invalid. Logs carry labels and classes only, never tokens or payloads.
//
// Every assumption about Mercado Pago's payload shape lives in mpFields.ts (UNVERIFIED, task 0.2).

import {
  MpApiError,
  MpAuthError,
  MpInvalidGrantError,
  MpRateLimitError,
  MpServerError,
  type MpClient,
} from '../_shared/mpApi.ts'
import {
  buildSearchQuery,
  classifyOperation,
  HOME_CURRENCY,
  IMPORT_OPERATION_TYPES,
  isFundTransfer,
  isSkipRunError,
  isWindowTooLarge,
  normalizePayment,
  PAGE_SIZE,
  parseSearchPage,
  RECURRING_OPERATION_TYPES,
  sendsTextToModel,
  SEARCH_PATH,
  STATUS_APPROVED,
  VOID_STATUSES,
  type MpPayment,
} from './mpFields.ts'

export const OVERLAP_DAYS = 2
export const MAX_PAGES_PER_WINDOW = 20
export const RUN_BUDGET_MS = 100_000
export const REFRESH_AHEAD_MS = 7 * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const MIN_WINDOW_MS = 60 * 60 * 1000
const RATE_LIMIT_RETRIES = 3
const SERVER_ERROR_RETRIES = 2

export type SyncErrorClass =
  | 'rate_limited'
  | 'mp_unavailable'
  | 'token_invalid'
  | 'account_unavailable'
  | 'category_unavailable'
  | 'config'
  | 'unexpected'

export interface SyncConnection {
  userId: string
  mpUserId: string
  status: string
  accessTokenEnc: string | null
  refreshTokenEnc: string | null
  expiresAt: string | null
  cursorAt: string | null
  importSince: string | null
}

export type DropReason =
  | 'not_payer'
  | 'collector_is_me'
  | 'not_ars'
  | 'status'
  | 'operation_type'
  | 'before_import_since'
  | 'other'

/** Technical fields of a dropped payment (diagnostic only): no merchant, no free text, no counterparty ids. */
export interface DroppedPayment {
  paymentId: string
  reason: DropReason
  operationType: string
  status: string
  poiType: string
  payerIsMe: boolean
  collectorIsMe: boolean
  currency: string
  amount: number
  dateCreated: string | null
}

/** Reasons worth diagnosing; before_import_since and not_ars are expected noise. */
const DIAGNOSTIC_REASONS: ReadonlySet<DropReason> = new Set<DropReason>([
  'operation_type',
  'status',
  'not_payer',
  'collector_is_me',
  'other',
])
export const MAX_DROPPED_PER_CALL = 50

/** Counts only (privacy-safe, never persisted): explains zero-import runs. */
export interface SyncStats {
  fetched: number
  kept: number
  dropped: Record<DropReason, number>
  /** Fund transfers too recent to judge, left for the next run (fetched = kept + dropped + held). */
  held: number
}

export function emptyStats(): SyncStats {
  return {
    fetched: 0,
    kept: 0,
    dropped: {
      not_payer: 0,
      collector_is_me: 0,
      not_ars: 0,
      status: 0,
      operation_type: 0,
      before_import_since: 0,
      other: 0,
    },
    held: 0,
  }
}

export interface SyncOutcome {
  result: 'ok' | 'partial' | 'error'
  errorClass: SyncErrorClass | null
  /** ISO run end when the run completed (ok), else null so the stored cursor stays put. */
  cursor: string | null
  stats: SyncStats
}

export interface ImportSummary {
  posted: number
  voided: number
  skipped: number
  needsReview: number
  failed: number
}

/** Row shape accepted by `import_mp_payments` (WU2). `category_id` is optional: the RPC falls back. */
export interface RpcPayment {
  payment_id: string
  status: string
  operation_type: string
  amount: number
  date_approved: string | null
  date_created: string | null
  merchant: string
  category_id?: string
}

/** Row shape accepted by `record_mp_skipped_funds`: a fund transfer the double-count guard decided not to import. */
export interface SkippedFund {
  payment_id: string
  status: string
  amount: number
  date_approved: string | null
  date_created: string | null
}

/** Thrown by the import dependency with a ready-made class (e.g. RPC raised account_unavailable). */
export class SyncStageError extends Error {
  readonly errorClass: SyncErrorClass
  constructor(errorClass: SyncErrorClass) {
    super(`sync_stage:${errorClass}`)
    this.name = 'SyncStageError'
    this.errorClass = errorClass
  }
}

export interface SyncDeps {
  mp: Pick<MpClient, 'get' | 'refreshToken'>
  now(): Date
  sleep(ms: number): Promise<void>
  random(): number
  decrypt(column: 'access_token_enc' | 'refresh_token_enc', ciphertext: string): Promise<string>
  encrypt(column: 'access_token_enc' | 'refresh_token_enc', plaintext: string): Promise<string>
  /** Persists both ciphertexts (index.ts adds key_version) in one write. */
  persistTokens(tokens: { accessTokenEnc: string; refreshTokenEnc: string; expiresAt: string }): Promise<void>
  findSeenIds(paymentIds: string[]): Promise<Set<string>>
  /** Merchant text of purchases only (never a money_transfer's free text). Returns paymentId -> category id (null = let the RPC fall back). Must not throw. */
  categorize(items: { paymentId: string; merchant: string }[]): Promise<Map<string, string | null>>
  importPayments(rows: RpcPayment[]): Promise<ImportSummary>
  /** Persists skipped fund transfers (outcome 'skipped_fund', at most 100 rows). Throws when they were not stored. */
  recordSkippedFunds(rows: SkippedFund[]): Promise<void>
  /** Optional diagnostic sink for dropped payments (technical fields only). Best-effort: callers swallow its failures. */
  recordDropped?(rows: DroppedPayment[]): Promise<void>
}

// ---------------------------------------------------------------------------------------------------------
// Filter (D10, R2.2)

export function filterPayments(
  payments: readonly MpPayment[],
  ctx: {
    mpUserId: string
    importSince: Date | null
    seenIds: ReadonlySet<string>
    stats?: SyncStats
    dropped?: DroppedPayment[]
  },
): MpPayment[] {
  const out: MpPayment[] = []
  const taken = new Set<string>()
  const drop = (reason: DropReason, p?: MpPayment) => {
    if (ctx.stats) ctx.stats.dropped[reason]++
    if (p && ctx.dropped && DIAGNOSTIC_REASONS.has(reason) && ctx.dropped.length < MAX_DROPPED_PER_CALL) {
      ctx.dropped.push({
        paymentId: p.paymentId,
        reason,
        operationType: p.operationType,
        status: p.status,
        poiType: p.poiType,
        payerIsMe: p.payerId === ctx.mpUserId,
        collectorIsMe: p.collectorId === ctx.mpUserId,
        currency: p.currency,
        amount: p.amount,
        dateCreated: p.dateCreated,
      })
    }
  }
  for (const p of payments) {
    if (taken.has(p.paymentId)) {
      // Same payment twice in one list: the kept copy is the real one, so it is not reported.
      drop('other')
      continue
    }
    if (p.payerId !== ctx.mpUserId) {
      drop('not_payer', p)
      continue
    }
    // A fund transfer (payer = collector = owner) is the only collector-is-me row that is kept: it stands for money
    // the owner sent from a bank. Every other collector-is-me row is money the owner received.
    const fund = isFundTransfer(p, ctx.mpUserId)
    if (p.collectorId === ctx.mpUserId && !fund) {
      drop('collector_is_me', p)
      continue
    }
    if (p.currency !== HOME_CURRENCY) {
      drop('not_ars')
      continue
    }
    const kind = fund ? 'import' : classifyOperation(p)
    if (kind === 'other') {
      drop('operation_type', p)
      continue
    }
    if (ctx.importSince && p.dateCreated && new Date(p.dateCreated).getTime() < ctx.importSince.getTime()) {
      drop('before_import_since')
      continue
    }
    const approved = p.status === STATUS_APPROVED
    // An already imported fund transfer passes as a void too: the RPC voids its posted money_transfer row.
    const voidsSeen = kind === 'import' && VOID_STATUSES.includes(p.status) && ctx.seenIds.has(p.paymentId)
    if (!approved && !voidsSeen) {
      drop('status', p)
      continue
    }
    taken.add(p.paymentId)
    out.push(p)
    if (ctx.stats) ctx.stats.kept++
  }
  return out
}

function toRpcPayment(p: MpPayment, categoryId: string | null | undefined): RpcPayment {
  const row: RpcPayment = {
    payment_id: p.paymentId,
    status: p.status,
    operation_type: p.operationType,
    amount: p.amount,
    date_approved: p.dateApproved,
    date_created: p.dateCreated,
    merchant: p.merchant,
  }
  if (categoryId) row.category_id = categoryId
  return row
}

// ---------------------------------------------------------------------------------------------------------
// Fund transfers (operation_fund, payer = collector = owner)
//
// A fund transfer is imported as an expense UNLESS it only topped up the MP account to pay for something that is
// already imported. Double-count guard (one-to-one):
//   * A "spend" is a payment by the owner that is imported: regular_payment, money_transfer or recurring_payment,
//     approved, payer = owner, collector != owner. Spends are indexed for the whole run (every page of every window).
//   * A fund and a spend match when they have the SAME amount and, for some pair of their date_created /
//     date_approved, the fund is at most 15 minutes BEFORE the spend or at most 2 minutes after it (a top-up
//     precedes what it pays).
//   * Each spend neutralizes at most ONE fund: pairs are assigned greedily, nearest in time first. Already-imported
//     (seen) approved funds take part in the assignment so a spend that neutralized a fund in an earlier run is not
//     reused, but they are never judged again (no record, no diagnostic, no import beyond the usual RPC replay).
//   * Funds are judged once the window's last page is read, so the guard holds whichever of the two comes first.
//   * A matched fund is SKIPPED: first persisted as outcome 'skipped_fund' (record_mp_skipped_funds) so no later run
//     can import it; if that write fails the fund is not imported and the run does not complete (cursor kept). Then it
//     goes to the dropped diagnostic with reason 'other' (best-effort).
//   * An unmatched fund dated within 15 minutes of the window end is HELD for the next run (its 2-day overlap reads it
//     again) because its spend may not exist yet.
// Known limit: a spend that MP indexes more than 15 minutes after its fund (so after the fund was already judged and
// imported) can still double count.

export const FUND_BEFORE_SPEND_MS = 15 * 60 * 1000
export const FUND_AFTER_SPEND_MS = 2 * 60 * 1000
export const FUND_HOLD_MS = 15 * 60 * 1000
export const FUND_TRANSFER_MERCHANT = 'Transferencia enviada'
/** record_mp_skipped_funds accepts at most this many rows per call. */
export const MAX_SKIPPED_FUNDS_PER_CALL = 100
/** import_mp_payments accepts at most 200 rows per call; funds are sent in page-sized chunks. */
const FUND_IMPORT_CHUNK = PAGE_SIZE

function paymentTimes(p: Pick<MpPayment, 'dateCreated' | 'dateApproved'>): number[] {
  return [p.dateCreated, p.dateApproved]
    .map((d) => (d ? new Date(d).getTime() : Number.NaN))
    .filter((t) => Number.isFinite(t))
}

const cents = (amount: number) => Math.round(amount * 100)

function isOwnerSpend(p: MpPayment, mpUserId: string): boolean {
  return (
    p.status === STATUS_APPROVED &&
    (IMPORT_OPERATION_TYPES.includes(p.operationType) || RECURRING_OPERATION_TYPES.includes(p.operationType)) &&
    p.payerId === mpUserId &&
    p.collectorId !== mpUserId
  )
}

/** Smallest time distance between a fund and a spend that satisfies the matching rule, or null when none does. */
function fundSpendDistance(fund: MpPayment, spend: MpPayment): number | null {
  if (cents(fund.amount) !== cents(spend.amount)) return null
  let best: number | null = null
  for (const f of paymentTimes(fund)) {
    for (const s of paymentTimes(spend)) {
      const lead = s - f // > 0: the fund came first
      if (lead > FUND_BEFORE_SPEND_MS || lead < -FUND_AFTER_SPEND_MS) continue
      const distance = Math.abs(lead)
      if (best === null || distance < best) best = distance
    }
  }
  return best
}

/**
 * One-to-one assignment, nearest pairs first (ties by ids, deterministic). `funds` may include seen funds: they
 * consume their spend like any other fund. Returns the ids of the funds that got a spend; `usedSpends` is updated.
 */
export function matchFundsToSpends(
  funds: readonly MpPayment[],
  spends: readonly MpPayment[],
  usedSpends: Set<string>,
): Set<string> {
  const pairs: { fund: string; spend: string; distance: number }[] = []
  for (const fund of funds) {
    for (const spend of spends) {
      if (usedSpends.has(spend.paymentId)) continue
      const distance = fundSpendDistance(fund, spend)
      if (distance !== null) pairs.push({ fund: fund.paymentId, spend: spend.paymentId, distance })
    }
  }
  pairs.sort(
    (a, b) => a.distance - b.distance || a.fund.localeCompare(b.fund) || a.spend.localeCompare(b.spend),
  )
  const matched = new Set<string>()
  for (const pair of pairs) {
    if (matched.has(pair.fund) || usedSpends.has(pair.spend)) continue
    matched.add(pair.fund)
    usedSpends.add(pair.spend)
  }
  return matched
}

/**
 * The import RPC only knows regular_payment / money_transfer. A fund transfer is sent as a money_transfer so the RPC
 * treats it exactly like a sent transfer (expense, fallback category, no push, voided on refund), with a fixed
 * merchant text: the MP description of a fund is never used.
 */
function toFundRpcPayment(p: MpPayment): RpcPayment {
  return {
    payment_id: p.paymentId,
    status: p.status,
    operation_type: 'money_transfer',
    amount: p.amount,
    date_approved: p.dateApproved,
    date_created: p.dateCreated,
    merchant: FUND_TRANSFER_MERCHANT,
  }
}

function toSkippedFund(p: MpPayment): SkippedFund {
  return {
    payment_id: p.paymentId,
    status: p.status,
    amount: p.amount,
    date_approved: p.dateApproved,
    date_created: p.dateCreated,
  }
}

function toDroppedFund(p: MpPayment): DroppedPayment {
  return {
    paymentId: p.paymentId,
    reason: 'other',
    operationType: p.operationType,
    status: p.status,
    poiType: p.poiType,
    payerIsMe: true,
    collectorIsMe: true,
    currency: p.currency,
    amount: p.amount,
    dateCreated: p.dateCreated,
  }
}

function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ---------------------------------------------------------------------------------------------------------
// Run

class StopRun extends Error {
  readonly outcome: SyncOutcome
  constructor(result: SyncOutcome['result'], errorClass: SyncErrorClass | null) {
    super('stop_run')
    this.outcome = { result, errorClass, cursor: null, stats: emptyStats() }
  }
}

function classify(error: unknown): StopRun {
  if (error instanceof StopRun) return error
  if (error instanceof SyncStageError) return new StopRun('error', error.errorClass)
  if (error instanceof MpInvalidGrantError) return new StopRun('error', 'token_invalid')
  if (error instanceof MpAuthError) return new StopRun('error', 'token_invalid')
  if (error instanceof MpRateLimitError) return new StopRun('partial', 'rate_limited')
  if (error instanceof MpServerError || isSkipRunError(error)) return new StopRun('partial', 'mp_unavailable')
  if (error instanceof MpApiError) return new StopRun('error', 'unexpected')
  return new StopRun('error', 'unexpected')
}

export async function runUserSync(
  deps: SyncDeps,
  conn: SyncConnection,
  options: { deadlineAt: number },
): Promise<SyncOutcome> {
  const startedAt = deps.now()
  const stats = emptyStats()
  const importSince = conn.importSince ? new Date(conn.importSince) : null
  let accessToken: string | null = null
  let refreshToken: string | null = null
  let refreshedThisRun = false

  const overDeadline = () => deps.now().getTime() >= options.deadlineAt

  /** A ciphertext we cannot open is a configuration problem (missing/rotated key), not a dead MP token. */
  async function open(column: 'access_token_enc' | 'refresh_token_enc', ciphertext: string): Promise<string> {
    try {
      return await deps.decrypt(column, ciphertext)
    } catch {
      throw new StopRun('error', 'config')
    }
  }

  async function loadAccessToken(): Promise<string> {
    if (accessToken !== null) return accessToken
    if (!conn.accessTokenEnc) throw new StopRun('error', 'token_invalid')
    accessToken = await open('access_token_enc', conn.accessTokenEnc)
    return accessToken
  }

  async function withRetry<T>(call: () => Promise<T>): Promise<T> {
    let rateRetries = 0
    let serverRetries = 0
    for (;;) {
      try {
        return await call()
      } catch (error) {
        let wait: number
        if (error instanceof MpRateLimitError && rateRetries < RATE_LIMIT_RETRIES) {
          wait = 1000 * 2 ** rateRetries++
        } else if (error instanceof MpServerError && serverRetries < SERVER_ERROR_RETRIES) {
          wait = 1000 * 2 ** serverRetries++
        } else {
          throw error
        }
        wait += Math.floor(deps.random() * 250)
        if (deps.now().getTime() + wait >= options.deadlineAt) throw new StopRun('partial', null)
        await deps.sleep(wait)
      }
    }
  }

  /** D13: the rotated refresh token is persisted BEFORE the new access token is used. */
  async function refresh(): Promise<void> {
    if (!conn.refreshTokenEnc) throw new StopRun('error', 'token_invalid')
    const current = refreshToken ?? (await open('refresh_token_enc', conn.refreshTokenEnc))
    const tokens = await withRetry(() => deps.mp.refreshToken(current))
    await deps.persistTokens({
      accessTokenEnc: await deps.encrypt('access_token_enc', tokens.accessToken),
      refreshTokenEnc: await deps.encrypt('refresh_token_enc', tokens.refreshToken),
      expiresAt: new Date(deps.now().getTime() + tokens.expiresInSeconds * 1000).toISOString(),
    })
    accessToken = tokens.accessToken
    refreshToken = tokens.refreshToken
    refreshedThisRun = true
  }

  async function search(query: Record<string, string>): Promise<unknown> {
    const call = async () => deps.mp.get(SEARCH_PATH, await loadAccessToken(), query)
    try {
      return await withRetry(call)
    } catch (error) {
      if (!(error instanceof MpAuthError) || refreshedThisRun) throw error
      await refresh()
      return await withRetry(call)
    }
  }

  async function reportDropped(dropped: DroppedPayment[]): Promise<void> {
    if (dropped.length > 0 && deps.recordDropped) {
      try {
        await deps.recordDropped(dropped)
      } catch {
        console.error('mp-sync: dropped diagnostic failed')
      }
    }
  }

  /** Run-level index of the owner's spends (every page of every window, by id): feeds the fund guard. */
  const ownerSpends = new Map<string, MpPayment>()
  /** Spends already paired with a fund during this run (one-to-one). */
  const usedSpends = new Set<string>()

  /** Fund transfers of the window being read, judged by importFunds once the window is complete. */
  interface WindowFunds {
    /** Not yet in mp_imported_payments: judged. */
    fresh: Map<string, MpPayment>
    /** Already in mp_imported_payments and approved: only consume their spend in the assignment. */
    seen: Map<string, MpPayment>
  }

  /**
   * Filters, categorizes new payments (names only) and imports one page. New fund transfers are not imported here:
   * they are parked in `funds` and judged by importFunds once the window is complete. Already-seen funds are replayed
   * to the RPC like any seen row (a void reaches its posted row). Returns true when every row succeeded.
   */
  async function importPage(results: unknown[], funds: WindowFunds): Promise<boolean> {
    const normalized = results.map(normalizePayment).filter((p): p is MpPayment => p !== null)
    stats.fetched += results.length
    stats.dropped.other += results.length - normalized.length
    if (normalized.length === 0) return true
    const seen = await deps.findSeenIds(normalized.map((p) => p.paymentId))
    const dropped: DroppedPayment[] = []
    const filtered = filterPayments(normalized, { mpUserId: conn.mpUserId, importSince, seenIds: seen, stats, dropped })
    await reportDropped(dropped)
    const candidates: MpPayment[] = []
    for (const p of filtered) {
      if (isFundTransfer(p, conn.mpUserId)) {
        if (!seen.has(p.paymentId)) {
          funds.fresh.set(p.paymentId, p)
          continue
        }
        if (p.status === STATUS_APPROVED) funds.seen.set(p.paymentId, p)
      } else if (isOwnerSpend(p, conn.mpUserId)) {
        ownerSpends.set(p.paymentId, p)
      }
      candidates.push(p)
    }
    if (candidates.length === 0) return true
    const fresh = candidates.filter(
      (p) =>
        !seen.has(p.paymentId) &&
        p.status === STATUS_APPROVED &&
        classifyOperation(p) === 'import' &&
        sendsTextToModel(p),
    )
    let categories = new Map<string, string | null>()
    if (fresh.length > 0) {
      try {
        categories = await deps.categorize(fresh.map((p) => ({ paymentId: p.paymentId, merchant: p.merchant })))
      } catch {
        console.error('mp-sync: categorize failed, using fallback')
      }
    }
    // A category is only honoured for payments whose text was actually sent; the rest use the RPC fallback.
    const sent = new Set(fresh.map((p) => p.paymentId))
    const summary = await deps.importPayments(
      candidates.map((p) =>
        isFundTransfer(p, conn.mpUserId)
          ? toFundRpcPayment(p)
          : toRpcPayment(p, sent.has(p.paymentId) ? categories.get(p.paymentId) : null),
      ),
    )
    return summary.failed === 0
  }

  /** Applies the fund guard (see "Fund transfers" above) to a complete window. Returns true when every row succeeded. */
  async function importFunds(funds: WindowFunds, windowEndMs: number): Promise<boolean> {
    if (funds.fresh.size === 0) return true
    const matched = matchFundsToSpends(
      [...funds.seen.values(), ...funds.fresh.values()],
      [...ownerSpends.values()],
      usedSpends,
    )
    const accepted: MpPayment[] = []
    const skipped: MpPayment[] = []
    for (const fund of funds.fresh.values()) {
      if (matched.has(fund.paymentId)) {
        skipped.push(fund)
      } else if (paymentTimes(fund).some((t) => t > windowEndMs - FUND_HOLD_MS)) {
        // Too recent to judge: the next run's overlap reads it again.
        stats.kept--
        stats.held++
      } else {
        accepted.push(fund)
      }
    }
    let allOk = true
    // The skip decision is persisted first; a fund whose decision could not be stored is neither imported nor
    // reported, and the run does not complete (cursor kept), so the next run judges it again.
    for (const rows of chunk(skipped, MAX_SKIPPED_FUNDS_PER_CALL)) {
      try {
        await deps.recordSkippedFunds(rows.map(toSkippedFund))
      } catch {
        console.error('mp-sync: skipped fund record failed')
        allOk = false
        continue
      }
      stats.kept -= rows.length
      stats.dropped.other += rows.length
      await reportDropped(rows.slice(0, MAX_DROPPED_PER_CALL).map(toDroppedFund))
    }
    // Fund rows never reach the categorizer: their text is not sent anywhere.
    for (const rows of chunk(accepted, FUND_IMPORT_CHUNK)) {
      const summary = await deps.importPayments(rows.map(toFundRpcPayment))
      if (summary.failed !== 0) allOk = false
    }
    return allOk
  }

  type WindowResult = 'done' | 'too_large'
  async function fetchWindow(beginIso: string, endIso: string): Promise<WindowResult> {
    const funds: WindowFunds = { fresh: new Map(), seen: new Map() }
    let allRowsOk = true
    for (let pageNo = 0; pageNo < MAX_PAGES_PER_WINDOW; pageNo++) {
      if (overDeadline()) throw new StopRun('partial', null)
      const offset = pageNo * PAGE_SIZE
      let body: unknown
      try {
        body = await search(buildSearchQuery(beginIso, endIso, offset))
      } catch (error) {
        if (isWindowTooLarge(error)) return 'too_large'
        throw error
      }
      const parsed = parseSearchPage(body)
      if (!parsed) throw new StopRun('partial', 'mp_unavailable')
      if (!(await importPage(parsed.results, funds))) allRowsOk = false
      const exhausted =
        parsed.results.length === 0 ||
        (parsed.total !== null ? offset + parsed.results.length >= parsed.total : parsed.results.length < PAGE_SIZE)
      if (exhausted) {
        if (!(await importFunds(funds, new Date(endIso).getTime()))) allRowsOk = false
        if (!allRowsOk) throw new StopRun('partial', 'unexpected')
        return 'done'
      }
    }
    return 'too_large'
  }

  try {
    if (conn.expiresAt && new Date(conn.expiresAt).getTime() < startedAt.getTime() + REFRESH_AHEAD_MS) {
      await refresh()
    }
    const cursorMs = new Date(conn.cursorAt ?? conn.importSince ?? startedAt.toISOString()).getTime()
    let fromMs = cursorMs - OVERLAP_DAYS * DAY_MS
    let endMs = startedAt.getTime()
    for (;;) {
      const state = await fetchWindow(new Date(fromMs).toISOString(), new Date(endMs).toISOString())
      if (state === 'done') {
        return { result: 'ok', errorClass: null, cursor: new Date(endMs).toISOString(), stats }
      }
      const half = Math.floor((endMs - fromMs) / 2)
      const nextEnd = fromMs + half
      if (half < MIN_WINDOW_MS) throw new StopRun('partial', null)
      if (nextEnd <= cursorMs) {
        // D9: a window this dense inside the overlap could never move the cursor (the end would land behind it). The
        // overlap is only a safety margin for late-indexed payments, so give it up for this run and read forward
        // from the cursor; later runs shrink the window as needed. The cursor never moves backwards.
        if (fromMs >= cursorMs) throw new StopRun('partial', null)
        fromMs = cursorMs
        continue
      }
      // D9: shrink run_end so a smaller window completes.
      endMs = nextEnd
    }
  } catch (error) {
    const stop = classify(error)
    console.error('mp-sync: run stopped', stop.outcome.result, stop.outcome.errorClass ?? 'none')
    return { ...stop.outcome, stats }
  }
}

// ---------------------------------------------------------------------------------------------------------
// Batch (D18, R4.1)

export interface BatchDeps {
  run(conn: SyncConnection): Promise<SyncOutcome>
  finish(userId: string, outcome: SyncOutcome): Promise<void>
  nowMs(): number
}

export interface BatchSummary {
  processed: number
  skipped: number
  /** Claimed but not started before the deadline; the 5-minute lease expires and the next cron tick retries. */
  deferred: number
}

export async function runSyncBatch(
  deps: BatchDeps,
  connections: readonly SyncConnection[],
  deadlineAt: number,
): Promise<BatchSummary> {
  const summary: BatchSummary = { processed: 0, skipped: 0, deferred: 0 }
  for (const conn of connections) {
    // Defense in depth: claim_mp_sync_batch already returns only active, Plus, consented rows.
    if (conn.status !== 'active' || !conn.refreshTokenEnc) {
      summary.skipped++
      continue
    }
    if (deps.nowMs() >= deadlineAt) {
      summary.deferred++
      continue
    }
    let outcome: SyncOutcome
    try {
      outcome = await deps.run(conn)
    } catch {
      outcome = { result: 'error', errorClass: 'unexpected', cursor: null, stats: emptyStats() }
    }
    try {
      await deps.finish(conn.userId, outcome)
    } catch {
      console.error('mp-sync: finish failed')
    }
    summary.processed++
  }
  return summary
}

// ---------------------------------------------------------------------------------------------------------
// Cron secret (D7)

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

/** Constant-time comparison (digests of equal length). Missing or empty values never match. */
export async function verifyCronSecret(header: string | null, expected: string | undefined): Promise<boolean> {
  if (!header || !expected) return false
  const [a, b] = await Promise.all([sha256(header), sha256(expected)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 1)
  return diff === 0
}
