/**
 * Keys of the derived events a push can be about, equal to the notice-center keys: a payment due (subscription or fixed expense), a
 * registered charge, a category budget threshold (`budget:<categoryId>:<YYYY-MM>:<warning|over>`) or installments ready to confirm
 * (`installments_due:<count>:<totalCents>`).
 */
export const PUSH_EVENT_KEY =
  /^(?:(?:due|fdue|charged):[0-9a-f-]{36}(?::\d{4}-\d{2}-\d{2})?|budget:[0-9a-f-]{36}:\d{4}-\d{2}:(?:warning|over)|installments_due:\d+:\d+)$/i

/**
 * A push about a subscription reminder the person asked for: `subinc:<subscription>:<previous charge>:<last charge>`. It is only an
 * opaque key (no amount or name): the app looks it up AFTER authenticating, with the person's own permissions.
 */
export const SUBSCRIPTION_REMINDER_EVENT_KEY = /^subinc:[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}$/i

/** Where an unknown event, one that no longer exists or another account's lands: Inicio, the center, with nothing about the event. */
export const GENERIC_CENTER_PATH = '/'

/** The record a reminder push opens, or the generic center when it cannot be resolved. */
export function reminderTarget(subscriptionId: string | null): string {
  return subscriptionId ? `/recurrentes?suscripcion=${subscriptionId}` : GENERIC_CENTER_PATH
}
