// Web push for "a movement was just logged for you" (Apple Pay via wallet-ingest, WhatsApp via the shared core).
// Pure logic with injected dependencies (web-standard APIs only, so Vitest runs it from Node). The Deno wiring that
// builds the real dependencies (admin client + web-push) lives in pushUserRuntime.ts.
//
// Contract: notifyExpenseLogged NEVER throws or rejects. Logging a movement must never fail because of a push.
// Logs are generic labels: never endpoints, keys or payloads.

import {
  BODY_MAX,
  filterSuspended,
  isRelativePath,
  sendToAll,
  TITLE_MAX,
  type PushSubscriptionRow,
} from '../push-send/lib.ts'

export const EXPENSE_PUSH_KIND = 'expense_logged'
export const EXPENSE_PUSH_TITLE = 'Moni 🐱'
/** Short titles with a voice of their own, like a person writing to you (not the app name). */
const TITLE_EXPENSE = 'Gasto anotado'
const TITLE_INCOME = 'Ingreso anotado'
const TITLE_MANY = 'Movimientos anotados'
const TITLE_APPLE_PAY = 'Apple Pay'
export const EXPENSE_PUSH_URL = '/actividad'
/** Upper bound for the whole notification; the movement is already saved, so we never wait longer than this. */
export const EXPENSE_PUSH_TIMEOUT_MS = 5000

export interface PushUserDeps {
  /** The person's subscriptions, each carrying user_id. Rejects on a database error. */
  loadSubscriptions(userId: string): Promise<PushSubscriptionRow[]>
  /** The subset of `userIds` whose accounts are suspended. Rejects on a database error. */
  loadSuspendedIds(userIds: readonly string[]): Promise<Set<string>>
  /** notification_prefs.hide_details. Implementations must fail closed (true) when it cannot be read. */
  isHideDetails(userId: string): Promise<boolean>
  /** Sends one already-serialized payload. Rejects with an error carrying `statusCode` on push-service failures. */
  send(subscription: PushSubscriptionRow, payload: string): Promise<unknown>
  /** Deletes dead subscriptions (404 / 410). */
  prune(ids: string[]): Promise<void>
  /** Optional: overrides EXPENSE_PUSH_TIMEOUT_MS (tests). */
  timeoutMs?: number
  /** Generic label only. */
  log?(label: string): void
}

export interface ExpensePushInput {
  userId: string
  title: string
  /** Detailed text (amount, category / merchant). */
  body: string
  /** Text used instead of `body` when the person hides details in notifications. */
  genericBody: string
  url: string
}

export interface ExpensePushContent {
  title: string
  body: string
  genericBody: string
  url: string
}

export interface PushedMovement {
  kind: 'expense' | 'income'
  /** Already formatted, e.g. "$2.500". */
  amountText: string
  categoryName: string
  note: string | null
}

function clip(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

/** WhatsApp: one push per incoming message. One movement shows its detail; several collapse into a count. */
export function buildMovementsPush(items: readonly PushedMovement[]): ExpensePushContent {
  const first = items[0]
  if (!first) {
    return { title: EXPENSE_PUSH_TITLE, body: 'Anoté un gasto nuevo', genericBody: 'Anoté un gasto nuevo', url: EXPENSE_PUSH_URL }
  }
  if (items.length > 1) {
    const text = `Anoté ${items.length} movimientos. Los ves en Actividad.`
    return { title: TITLE_MANY, body: text, genericBody: text, url: EXPENSE_PUSH_URL }
  }
  const note = first.note ? ` (${first.note})` : ''
  const body =
    first.kind === 'expense'
      ? `Anoté ${first.amountText} en ${first.categoryName}${note}. Si me equivoqué, lo deshacés desde WhatsApp.`
      : `Anoté un ingreso de ${first.amountText}${note}. Si me equivoqué, lo deshacés desde WhatsApp.`
  return {
    title: first.kind === 'expense' ? TITLE_EXPENSE : TITLE_INCOME,
    body,
    genericBody: first.kind === 'expense' ? 'Anoté un gasto nuevo' : 'Anoté un ingreso nuevo',
    url: EXPENSE_PUSH_URL,
  }
}

/** Apple Pay: title "Apple Pay", body "Anoté $1.200 en Supermercado.". */
export function buildApplePayPush(amountText: string, merchant: string): ExpensePushContent {
  return {
    title: TITLE_APPLE_PAY,
    body: `Anoté ${amountText} en ${merchant}.`,
    genericBody: 'Anoté un gasto nuevo',
    url: EXPENSE_PUSH_URL,
  }
}

/** Where the app shows the pending "¿Lo pasás a dólares?" prompt (Inicio). */
export const APPLE_PAY_FOREIGN_PUSH_URL = '/'

/** Where the app shows the pending "¿Lo cargamos en una cuenta?" prompt (Inicio). */
export const APPLE_PAY_PENDING_PUSH_URL = '/'

/**
 * Apple Pay charged in another currency, already recorded in pesos: "Pagaste R$ 42,50 en Padaria. Ya lo cargué en pesos
 * ($16.200). ¿Lo pasás a dólares?". With hide_details only a generic line (no amount, merchant or currency).
 */
export function buildApplePayForeignPush(originalText: string, merchant: string, arsText: string): ExpensePushContent {
  return {
    title: TITLE_APPLE_PAY,
    body: `Pagaste ${originalText} en ${merchant}. Ya lo cargué en pesos (${arsText}). ¿Lo pasás a dólares?`,
    genericBody: 'Anoté un gasto nuevo. Abrí Moni para revisarlo.',
    url: APPLE_PAY_FOREIGN_PUSH_URL,
  }
}

/**
 * Apple Pay with no account to post it on: "Pago de $1.200 con Cocos: ¿lo cargamos en una cuenta?". Opens Inicio, where the
 * pending prompt lives. With hide_details only a generic line (no amount, card or merchant).
 */
export function buildApplePayPendingAccountPush(amountText: string, card: string | null): ExpensePushContent {
  return {
    title: TITLE_APPLE_PAY,
    body: card
      ? `Pago de ${amountText} con ${card}: ¿lo cargamos en una cuenta?`
      : `Pago de ${amountText}: ¿lo cargamos en una cuenta?`,
    genericBody: 'Guardé un pago pendiente. Abrí Moni para elegir la cuenta.',
    url: APPLE_PAY_PENDING_PUSH_URL,
  }
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function run(deps: PushUserDeps, input: ExpensePushInput): Promise<void> {
  if (!isRelativePath(input.url)) return
  const loaded = await deps.loadSubscriptions(input.userId)
  if (loaded.length === 0) return
  const suspended = await deps.loadSuspendedIds([input.userId])
  const subscriptions = filterSuspended(
    loaded.map((s) => ({ ...s, user_id: s.user_id ?? input.userId })),
    suspended,
  )
  if (subscriptions.length === 0) return

  let hide = true
  try {
    hide = await deps.isHideDetails(input.userId)
  } catch {
    hide = true // fail closed: an unreadable preference means "hide"
  }
  const payload = JSON.stringify({
    title: clip(input.title, TITLE_MAX),
    body: clip(hide ? input.genericBody : input.body, BODY_MAX),
    url: input.url,
    kind: EXPENSE_PUSH_KIND,
  })
  const outcome = await sendToAll(subscriptions, (s) => deps.send(s, payload))
  if (outcome.removedIds.length > 0) {
    try {
      await deps.prune(outcome.removedIds)
    } catch {
      deps.log?.('push-user: could not prune dead subscriptions')
    }
  }
  if (outcome.sent === 0 && outcome.failed > 0) deps.log?.('push-user: delivery failed')
}

/** Best-effort push to the person's devices. Resolves always; a failure or a timeout only produces a generic log. */
export async function notifyExpenseLogged(deps: PushUserDeps, input: ExpensePushInput): Promise<void> {
  try {
    await withTimeout(run(deps, input), deps.timeoutMs ?? EXPENSE_PUSH_TIMEOUT_MS)
  } catch {
    try {
      deps.log?.('push-user: notification failed')
    } catch {
      // nothing else to do
    }
  }
}
