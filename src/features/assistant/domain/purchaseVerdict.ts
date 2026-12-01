import { looksLikeMovement } from '@/features/transactions/domain/talkIntent'
import type { Cents } from '@/shared/lib/money'

// "¿Me conviene?": a deterministic verdict for a purchase mentioned in the user's message. Everything here is a pure
// local rule over numbers the app already has (daily allowance, card statements): no model call, nothing invented.

export interface PurchaseRequest {
  amountCents: Cents
  /** 1 = contado / one payment. */
  installments: number
}

const MAX_INSTALLMENTS = 48

/** "180.000", "180000", "1.250,50": es-AR number (dot = thousands, comma = decimals) to a plain number, or null. */
function parseArNumber(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d[\d.]*(,\d{1,2})?$/.test(text)) return null
  const [whole = '', decimals] = text.split(',')
  if (whole.includes('.') && !/^\d{1,3}(\.\d{3})+$/.test(whole)) return null
  const value = Number(`${whole.replaceAll('.', '')}${decimals ? `.${decimals}` : ''}`)
  return Number.isFinite(value) ? value : null
}

const NUMBER = String.raw`\d[\d.]*(?:,\d{1,2})?`
const AMOUNT_RE = new RegExp(
  String.raw`(\$\s*)?(${NUMBER})(?:\s*(mil\b|k\b|lucas\b|palos?\b|millón\b|millones\b))?`,
  'gi',
)
const INSTALLMENTS_RE = /(\d{1,2})\s*(?:cuotas?|pagos)\b/i

/** Every amount in the text that can be a price (the number of "N cuotas" is hidden first), in pesos. */
function qualifyingAmounts(text: string): number[] {
  const rest = text.replace(INSTALLMENTS_RE, ' ')
  const values: number[] = []
  for (const match of rest.matchAll(AMOUNT_RE)) {
    const [, dollar, digits = '', suffix] = match
    const base = parseArNumber(digits)
    if (base === null) continue
    const word = suffix?.toLowerCase()
    const multiplier =
      word === undefined
        ? 1
        : word.startsWith('mill')
          ? 1_000_000
          : word === 'mil' || word === 'k' || word === 'lucas'
            ? 1_000
            : word.startsWith('palo')
              ? 1_000_000
              : 1
    const value = base * multiplier
    const qualifies = Boolean(dollar) || word !== undefined || value >= 1_000
    if (qualifies && value > 0) values.push(value)
  }
  return values
}

function installmentsOf(text: string): number {
  const match = INSTALLMENTS_RE.exec(text)
  return match ? Number(match[1]) : 1
}

/**
 * Reads a purchase from free text: an amount ("$180.000", "180 mil", "180k") and, optionally, "3 cuotas". The amount
 * needs a "$" or a suffix ("mil", "k"), or at least 1.000 as a plain number; the number that belongs to "N cuotas" is
 * never taken as the price. Returns null when there is no amount. It does not check intent: see
 * `parsePurchaseQuestion`.
 */
export function parsePurchaseMessage(text: string): PurchaseRequest | null {
  const installments = installmentsOf(text)
  if (installments < 1 || installments > MAX_INSTALLMENTS) return null
  const amounts = qualifyingAmounts(text)
  if (amounts.length === 0) return null
  return { amountCents: Math.round(Math.max(...amounts) * 100), installments }
}

// Prospective-purchase phrases, matched on lowercase text without accents. Past tense ("compré", "gasté") and plain
// amounts never match.
const PURCHASE_INTENT = new RegExp(
  [
    String.raw`\bme conviene\b`,
    String.raw`\bconviene (?:comprar|pagar|gastar|sacar|financiar)\b`,
    String.raw`\b(?:puedo|podria) (?:comprar|pagar|gastar|darme|permitirme)\b`,
    String.raw`\b(?:quiero|quisiera|queria) (?:comprar|comprarme|gastar)\b`,
    String.raw`\bestoy por (?:comprar|comprarme|gastar)\b`,
    String.raw`\bpensando en (?:comprar|comprarme|gastar)\b`,
    String.raw`\bsi (?:compro|me compro|gasto|pago)\b`,
    String.raw`\bme alcanza (?:para|la plata)\b`,
    String.raw`\blo compro\b`,
  ].join('|'),
)

function normalizeText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** True when the message asks about, or states, a purchase the person has not made yet. Accent/case-insensitive. */
export function looksLikePurchaseQuestion(text: string): boolean {
  return PURCHASE_INTENT.test(normalizeText(text))
}

/**
 * The purchase to evaluate for a chat message, or null. Needs purchase-evaluation intent, is never a movement report
 * (those go to the movement-draft path), and gives up when several different amounts make the price ambiguous: no
 * verdict is better than one about the wrong number.
 */
export function parsePurchaseQuestion(text: string): PurchaseRequest | null {
  if (looksLikeMovement(text) || !looksLikePurchaseQuestion(text)) return null
  if (new Set(qualifyingAmounts(text)).size > 1) return null
  return parsePurchaseMessage(text)
}

export type Verdict = 'conviene' | 'espera' | 'no-conviene'

export const VERDICT_LABELS: Record<Verdict, string> = {
  conviene: 'Conviene',
  espera: 'Esperá',
  'no-conviene': 'No conviene',
}

/** Share of today's daily allowance that the first payment may eat before the verdict turns to "Esperá". */
export const WAIT_DROP_SHARE = 0.25

export interface VerdictInput {
  request: PurchaseRequest
  /** From the daily allowance; null when there is no income recorded (no verdict is possible). */
  allowance: { dailyCents: Cents; remainingCents: Cents; daysLeft: number } | null
  /** Projected statement total (with the new installments) above the ceiling; null when unknown. */
  statementOverCeiling?: boolean | null
}

export interface VerdictResult {
  verdict: Verdict
  perInstallmentCents: Cents
  /** What can be spent today and each remaining day, before and after the first payment. */
  beforeDailyCents: Cents
  afterDailyCents: Cents
  /** Money left of the month's budget once the first payment is made (negative: not enough). */
  afterRemainingCents: Cents
}

/** Every installment but the first absorbs the rounding leftovers last, so the first one is the largest. */
export function firstInstallmentCents(request: PurchaseRequest): Cents {
  return Math.ceil(request.amountCents / request.installments)
}

/** The verdict, or null when there is nothing to judge it with (no allowance data). */
export function evaluatePurchase(input: VerdictInput): VerdictResult | null {
  const { request, allowance } = input
  if (!allowance) return null
  const first = firstInstallmentCents(request)
  const afterRemaining = allowance.remainingCents - first
  const afterDaily = afterRemaining > 0 ? Math.floor(afterRemaining / allowance.daysLeft) : 0
  const drop =
    allowance.dailyCents > 0 ? (allowance.dailyCents - afterDaily) / allowance.dailyCents : 1
  const verdict: Verdict =
    afterRemaining < 0
      ? 'no-conviene'
      : drop > WAIT_DROP_SHARE || input.statementOverCeiling === true
        ? 'espera'
        : 'conviene'
  return {
    verdict,
    perInstallmentCents: first,
    beforeDailyCents: allowance.dailyCents,
    afterDailyCents: afterDaily,
    afterRemainingCents: afterRemaining,
  }
}

export interface ProjectedBar {
  closingOn: string
  /** What the statement already holds. */
  currentCents: Cents
  /** What this purchase would add to it. */
  addedCents: Cents
}

/**
 * Statement bars with the purchase's installments added from the first one on: installment i lands in the i-th
 * statement. Statements beyond the last installment are unchanged.
 */
export function projectStatements(
  bars: readonly { closingOn: string; totalCents: Cents }[],
  request: PurchaseRequest,
): ProjectedBar[] {
  const base = Math.floor(request.amountCents / request.installments)
  const extra = request.amountCents - base * request.installments
  return bars.map((bar, i) => ({
    closingOn: bar.closingOn,
    currentCents: bar.totalCents,
    addedCents: i < request.installments ? base + (i < extra ? 1 : 0) : 0,
  }))
}

/** True when any projected statement goes past the ceiling. */
export function overCeiling(bars: readonly ProjectedBar[], ceilingCents: Cents | null): boolean | null {
  if (ceilingCents === null || bars.length === 0) return null
  return bars.some((b) => b.currentCents + b.addedCents > ceilingCents)
}
