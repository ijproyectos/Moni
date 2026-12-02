/**
 * Keys of the derived events a push can be about, equal to the notice-center keys: a payment due (subscription or fixed expense), a
 * registered charge, a category budget threshold (`budget:<categoryId>:<YYYY-MM>:<warning|over>`) or installments ready to confirm
 * (`installments_due:<count>:<totalCents>`).
 */
export const PUSH_EVENT_KEY =
  /^(?:(?:due|fdue|charged):[0-9a-f-]{36}(?::\d{4}-\d{2}-\d{2})?|budget:[0-9a-f-]{36}:\d{4}-\d{2}:(?:warning|over)|installments_due:\d+:\d+)$/i
