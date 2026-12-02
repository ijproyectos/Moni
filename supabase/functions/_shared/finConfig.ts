// Single source of the economic parameters Fase 2 needs (debt payoff simulation, credit-card financing cost,
// salary-distribution suggestion). The product brief for this phase is explicit: "Parametrizá los valores
// económicos (inflación, tasas de referencia) en configuración, no hardcodeados." This file is that
// configuration object — the resolution to the gap documented in `finSnapshot.ts`'s module header: no
// migration stores a real per-card/per-plan interest rate (TNA/TEA/CFT) or an issuer's minimum-payment rule,
// so every rate used below is a single configurable REFERENCE value, not a real contracted one.
//
// These numbers are plain editable defaults a maintainer updates by hand (e.g. when Argentina's typical card
// rates move meaningfully) — nothing here is fetched from BCRA, INDEC, or any issuer/market-rate API, and
// nothing in this module talks to a database or the network (same zero-dependency convention as the rest of
// `_shared/*`). Every consumer that derives an interest or inflation figure from these values MUST present it
// as an ESTIMATE (e.g. "con una tasa de referencia del X%..."), never as if it were the person's actual
// contracted rate — that number does not exist in Moni's data model and must not be invented.

export interface AguinaldoWindow {
  /** Month (1-12) this aguinaldo half is due by. */
  dueMonth: number
  /** Day of that month `dueMonth` is due by (clamped to the month's last day by callers, same convention as
   *  `finSnapshot.ts`'s internal `isoDate` helper) — kept as month/day only since the year varies with `today`. */
  dueDay: number
}

export interface FinConfig {
  /** Reference annual nominal rate (TNA) for carrying a revolving credit-card balance, as a plain percent
   *  number (e.g. `150` means 150%/year). Used ONLY to estimate the cost of NOT paying a card in full — never
   *  a real per-card rate, since none is stored (see `finSnapshot.ts`'s module header). */
  creditCardReferenceTnaPct: number
  /** Assumed minimum-payment percent of a card's statement balance (e.g. `0.2` = 20%), used only to make a
   *  "what if I only pay the minimum" projection possible. Moni does not store a card's real minimum-payment
   *  rule (it is issuer-specific and not in the schema) — this is a reference assumption, not the person's
   *  actual contract term, and callers may override it per call when better information exists. */
  creditCardAssumedMinimumPaymentPercent: number
  /** Reference monthly inflation estimate, as a plain percent number (e.g. `3` means 3%/month). Used only to
   *  frame purchasing-power comparisons (e.g. in the salary-distribution heuristic) — not fetched from any
   *  index, edited by hand. */
  monthlyInflationPct: number
  /** The two Argentine "aguinaldo" (mandatory half-year bonus, SAC) payment windows, due by law each year —
   *  month/day only, since the year varies. */
  aguinaldoWindows: {
    /** First half: due by June 30. */
    first: AguinaldoWindow
    /** Second half: due by December 18. */
    second: AguinaldoWindow
  }
}

export const finConfig: FinConfig = {
  creditCardReferenceTnaPct: 150,
  creditCardAssumedMinimumPaymentPercent: 0.2,
  monthlyInflationPct: 3,
  aguinaldoWindows: {
    first: { dueMonth: 6, dueDay: 30 },
    second: { dueMonth: 12, dueDay: 18 },
  },
}

/**
 * VALIDATION BOUNDS for inputs the assistant's planning tools accept from a conversation. These are sanity
 * limits that reject absurd or typo'd values before a calculator runs; they are NOT economic assumptions and
 * never feed a result.
 */
export const finValidationBounds = {
  /** Highest installment count a planning tool accepts (whole number). */
  maxInstallments: 120,
  /** Highest monthly percent rate a tool accepts; matches the 100%/month ceiling of the implied-rate solver in `installmentsVsCash.ts`. */
  maxMonthlyRatePercent: 100,
  /** Highest annual (TNA) percent rate a tool accepts. */
  maxAnnualRatePercent: 1_000,
  /** Longest horizon, in months, a tool accepts; mirrors the 50-year safety cap inside `debtPayoff.ts`. */
  maxSimulationMonths: 600,
  /**
   * Numerical tolerance, in pesos, under which a simulated card balance counts as paid off. A minimum payment that
   * is a percentage of the balance (see `cardFinancing.ts`) shrinks the balance geometrically and rounding to cents
   * leaves it stuck at a cent, so it never reaches exactly 0. Not an economic assumption.
   */
  residualBalanceTolerancePesos: 1,
} as const
