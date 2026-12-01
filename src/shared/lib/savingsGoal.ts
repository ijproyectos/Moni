// The savings-rate goal of the app, defined once. Salud financiera scores against it (as a fraction) and anything
// that needs to print it derives the percentage from this same value: never type the number again elsewhere.

/** Savings over income that counts as "in goal" (0.15 = 15%). */
export const SAVINGS_GOAL = 0.15

/** The same goal as a whole percentage, for copy ("meta 15%"). */
export const SAVINGS_GOAL_PERCENT = Math.round(SAVINGS_GOAL * 100)
