// Pure "installments vs. cash" comparison for a HYPOTHETICAL purchase. Not wired to any stored transaction —
// there is no "cash price" alternative recorded anywhere for a real purchase in the schema, so this takes
// plain numeric inputs the caller already has (e.g. from a chat message), never a DB read. Kept deliberately
// simple and self-contained (plain numbers in, plain numbers out) so Fase 4 can expose it as a chat tool with
// this same signature.
//
// The implied rate below is derived purely from the two prices given — it is NOT one of `finConfig`'s
// reference values, and it is not an estimate of anything external: it is the exact rate the annuity formula
// implies for this specific hypothetical, same as any "costo financiero total" calculator.

import type { Pesos } from './finSnapshot.ts'

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export interface InstallmentsVsCashInput {
  cashPricePesos: Pesos
  installmentTotalPricePesos: Pesos
  installmentsCount: number
}

export type CheaperOption = 'cash' | 'installments' | 'equal'

export interface InstallmentsVsCashComparison {
  installmentAmountPesos: Pesos
  /** `installmentTotalPricePesos - cashPricePesos`. Negative means installments are actually cheaper. */
  surchargePesos: Pesos
  /** `surchargePesos` as a percent of `cashPricePesos`; `0` when `cashPricePesos` is `0`. */
  surchargePercent: number
  /** The monthly rate that would make `installmentsCount` equal payments of `installmentAmountPesos` worth
   *  exactly `cashPricePesos` today (the standard annuity present-value rate implied by the price
   *  difference). `0` when installments cost the same as cash or less — there is no financing cost to imply. */
  impliedMonthlyRatePercent: number
  cheaperOption: CheaperOption
}

export function compareInstallmentsToCash(input: InstallmentsVsCashInput): InstallmentsVsCashComparison {
  const installmentAmountPesos = round2(input.installmentTotalPricePesos / input.installmentsCount)
  const surchargePesos = round2(input.installmentTotalPricePesos - input.cashPricePesos)
  const surchargePercent =
    input.cashPricePesos > 0 ? round2((surchargePesos / input.cashPricePesos) * 100) : 0
  const impliedMonthlyRatePercent =
    surchargePesos <= 0
      ? 0
      : round2(
          solveImpliedMonthlyRate(input.cashPricePesos, installmentAmountPesos, input.installmentsCount) * 100,
        )
  return {
    installmentAmountPesos,
    surchargePesos,
    surchargePercent,
    impliedMonthlyRatePercent,
    cheaperOption: surchargePesos < 0 ? 'installments' : surchargePesos > 0 ? 'cash' : 'equal',
  }
}

/**
 * Solves for the monthly rate `r` such that `cashPricePesos = installmentAmountPesos * (1 - (1+r)^-n) / r`
 * (the standard annuity present-value formula), via bisection between 0% and a 100%/month ceiling — simple
 * and dependency-free, more than precise enough for this use. The present value is strictly decreasing in
 * `r`, so a single bisection converges on the unique root.
 */
function solveImpliedMonthlyRate(cashPricePesos: Pesos, installmentAmountPesos: Pesos, n: number): number {
  if (n <= 0 || installmentAmountPesos <= 0 || cashPricePesos <= 0) return 0
  const presentValue = (rate: number): number =>
    rate === 0 ? installmentAmountPesos * n : (installmentAmountPesos * (1 - Math.pow(1 + rate, -n))) / rate

  let low = 0
  let high = 1 // 100%/month — comfortably above any real Argentine installment rate
  if (presentValue(high) > cashPricePesos) return high // rate is at least the ceiling; report it capped
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2
    if (presentValue(mid) > cashPricePesos) low = mid
    else high = mid
  }
  return (low + high) / 2
}
