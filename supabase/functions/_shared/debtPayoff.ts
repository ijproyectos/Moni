// Debt prioritization ("avalancha" / "bola de nieve") and payoff simulation. Pure functions, no Deno-specific
// globals, no npm imports — same convention as `finSnapshot.ts`, which this file imports types from (its debt
// shapes) without touching any of its existing exports.
//
// This is a PROJECTION to compare strategies, not a contractual repayment schedule: every interest figure
// traces back to `finConfig`'s reference TNA/minimum-payment assumption (see its header) and must be presented
// as an estimate. Installment plans carry no real stored interest (Argentine financed purchases typically fold
// any financing cost into the total price up front, not a separate recurring charge), so their rate is always
// 0 here unless a future schema change records a real one.

import { finConfig } from './finConfig.ts'
import type { CreditCardDebt, InstallmentPlanDebt, Pesos } from './finSnapshot.ts'

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export type DebtStrategy = 'avalanche' | 'snowball'

export interface AmortizableDebt {
  id: string
  name: string
  balancePesos: Pesos
  /** Monthly rate as a plain percent (e.g. `12.5` means 12.5%/month). ESTIMATED for credit cards from
   *  `finConfig.creditCardReferenceTnaPct`; always `0` for installment plans. */
  monthlyRatePercent: number
  /** What the simulation assumes gets paid on this debt every month before any extra payment. */
  minimumPaymentPesos: Pesos
}

/**
 * Converts a snapshot credit-card debt (`finSnapshot.ts`'s `CreditCardDebt`) into the generic shape the
 * simulator needs. The monthly rate is `finConfig.creditCardReferenceTnaPct / 12` — an ESTIMATE, not the
 * card's real rate (none is stored). The minimum payment is `finConfig.creditCardAssumedMinimumPaymentPercent`
 * of the balance — also a reference assumption, not the issuer's real minimum-payment rule. Returns `null`
 * for a card with no outstanding balance (nothing to simulate).
 */
export function creditCardToAmortizableDebt(card: CreditCardDebt): AmortizableDebt | null {
  if (card.balancePesos <= 0) return null
  const minimumPaymentPesos = Math.min(
    card.balancePesos,
    round2(card.balancePesos * finConfig.creditCardAssumedMinimumPaymentPercent),
  )
  return {
    id: card.accountId,
    name: card.accountName,
    balancePesos: card.balancePesos,
    monthlyRatePercent: round2(finConfig.creditCardReferenceTnaPct / 12),
    minimumPaymentPesos,
  }
}

/**
 * Converts a snapshot installment-plan debt (`finSnapshot.ts`'s `InstallmentPlanDebt`) into the generic shape
 * the simulator needs. Rate is always `0` (see module header). The "minimum payment" is the plan's average
 * remaining installment amount — there is no way to pay less without renegotiating the plan itself, so extra
 * payments only ever shorten it. Returns `null` for a plan with nothing left to pay.
 */
export function installmentPlanToAmortizableDebt(plan: InstallmentPlanDebt): AmortizableDebt | null {
  if (plan.remainingBalancePesos <= 0 || plan.installmentsRemaining <= 0) return null
  const minimumPaymentPesos = round2(plan.remainingBalancePesos / plan.installmentsRemaining)
  return {
    id: plan.planId,
    name: plan.description,
    balancePesos: plan.remainingBalancePesos,
    monthlyRatePercent: 0,
    minimumPaymentPesos,
  }
}

/**
 * "Avalancha": highest rate first (ties broken by smaller balance first, so an equal-rate tie still makes
 * visible progress fastest). "Bola de nieve": smallest balance first, regardless of rate — the classic
 * motivation-first ordering.
 */
export function orderDebts(debts: readonly AmortizableDebt[], strategy: DebtStrategy): AmortizableDebt[] {
  const copy = [...debts]
  return strategy === 'avalanche'
    ? copy.sort((a, b) => b.monthlyRatePercent - a.monthlyRatePercent || a.balancePesos - b.balancePesos)
    : copy.sort((a, b) => a.balancePesos - b.balancePesos)
}

export interface DebtPayoffSimulation {
  strategy: DebtStrategy
  /** Months until every debt reaches 0, paying minimums plus `extraPerMonthPesos` poured into `strategy`'s
   *  order. `null` when it does not happen within the simulation's safety cap (the minimum payments do not
   *  outpace accruing interest closely enough for this projection to resolve). */
  monthsToPayoff: number | null
  totalInterestPesos: Pesos
  /** Same simulation with no extra payment at all, for comparison. */
  baselineMonthsToPayoff: number | null
  baselineTotalInterestPesos: Pesos
  /** `baselineMonthsToPayoff - monthsToPayoff`; `null` when either side did not resolve. */
  monthsSaved: number | null
  /** `baselineTotalInterestPesos - totalInterestPesos`. */
  interestSavedPesos: Pesos
}

/** Safety cap for the amortization loop (50 years) — not a realistic horizon, just a guard against an
 *  infinite loop when a debt's minimum payment does not cover its own accruing interest. */
const MAX_SIMULATION_MONTHS = 600

/**
 * Straightforward monthly amortization, same idea as any "debt avalanche/snowball calculator": every month,
 * each debt accrues `monthlyRatePercent` interest, then pays its minimum (capped at its own balance); whatever
 * is left of `extraPerMonthPesos` after every minimum payment is poured into the debts in `strategy` order,
 * moving to the next debt once the current one hits 0. This is a projection to compare strategies against a
 * minimum-only baseline, NOT a contractual repayment schedule — every interest figure inherits the estimate
 * caveat from `finConfig` (see its header).
 */
export function simulateDebtPayoff(
  debts: readonly AmortizableDebt[],
  strategy: DebtStrategy,
  extraPerMonthPesos: Pesos,
): DebtPayoffSimulation {
  const order = orderDebts(debts, strategy)
  const withExtra = runAmortization(order, Math.max(0, extraPerMonthPesos))
  const baseline = runAmortization(order, 0)
  return {
    strategy,
    monthsToPayoff: withExtra.months,
    totalInterestPesos: withExtra.totalInterestPesos,
    baselineMonthsToPayoff: baseline.months,
    baselineTotalInterestPesos: baseline.totalInterestPesos,
    monthsSaved:
      withExtra.months !== null && baseline.months !== null ? baseline.months - withExtra.months : null,
    interestSavedPesos: round2(baseline.totalInterestPesos - withExtra.totalInterestPesos),
  }
}

function runAmortization(
  orderedDebts: readonly AmortizableDebt[],
  extraPerMonthPesos: Pesos,
): { months: number | null; totalInterestPesos: Pesos } {
  const balances = orderedDebts.map((d) => d.balancePesos)
  let totalInterestPesos = 0
  let months = 0
  while (balances.some((b) => b > 0.005) && months < MAX_SIMULATION_MONTHS) {
    months++
    for (let i = 0; i < orderedDebts.length; i++) {
      const debt = orderedDebts[i]
      let balance = balances[i]
      if (debt === undefined || balance === undefined || balance <= 0) continue
      const interest = round2((balance * debt.monthlyRatePercent) / 100)
      totalInterestPesos = round2(totalInterestPesos + interest)
      balance = round2(balance + interest)
      const minimumPayment = Math.min(debt.minimumPaymentPesos, balance)
      balances[i] = round2(balance - minimumPayment)
    }
    let extraPool = extraPerMonthPesos
    for (let i = 0; i < orderedDebts.length && extraPool > 0; i++) {
      const balance = balances[i]
      if (balance === undefined || balance <= 0) continue
      const payment = Math.min(extraPool, balance)
      balances[i] = round2(balance - payment)
      extraPool = round2(extraPool - payment)
    }
  }
  const paidOff = balances.every((b) => b <= 0.005)
  return { months: paidOff ? months : null, totalInterestPesos }
}
