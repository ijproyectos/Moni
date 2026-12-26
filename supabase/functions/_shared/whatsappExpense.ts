// Transport-agnostic core of "load an expense/income by texting Moni". Both supabase/functions/whatsapp-webhook
// (Meta WhatsApp Cloud API) and supabase/functions/twilio-whatsapp-webhook (Twilio's WhatsApp Sandbox/API) call
// processInboundMessage with the same shape: this is the one place that decides what a linked number's message
// means, so the two transports can never drift into two different answers for the same text. Each transport
// supplies its own `sendReply` (how a reply actually leaves this server) and parses its own wire format into
// ExpenseMessage before calling in.
//
// Reuses the already-shipped parse-movements engine (prompt, schema, Argentine-slang amount parsing, category/
// account matching) instead of a second copy of it. What parse-movements does NOT do — because it only returns a
// draft for a human to confirm — is covered here: picking a guaranteed non-null category/account before insert,
// the whatsapp_expense_log idempotency/undo trail, and reply wording.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { callAnthropic } from './http.ts'
import {
  ANTHROPIC_URL,
  ANTHROPIC_VERSION,
  buildRequestBody,
  classifyQuotaError,
  extractToolInput,
  normalizeName,
  serverToday,
  validateModelOutput,
  type AccountRef,
  type CategoryRef,
  type Kind,
  type ParsedMovement,
} from '../parse-movements/lib.ts'
import { escapeForPrompt } from '../parse-movements/lib.ts'
import { classifyRecurring, routeIntent } from './routeIntent.ts'
import { parseConversionRequest } from './currencyConvertParse.ts'
import { formatConversionReply } from './currencyConvertReply.ts'
import { createFxProvider, type FxProvider, type FxRateTable } from './whatsappConvert.ts'
import { type UserScopedDeps } from './userScopedClient.ts'
import {
  handleRecurringButton,
  handleRecurringText,
  isRecurringButton,
  REPLY_RECURRING_PLUS_REQUIRED,
  type ConfirmButton,
  type FixedExpenseRef,
  type PendingKind,
  type RecurringDb,
  type RecurringDeps,
  type RecurringStore,
} from './whatsappRecurring.ts'
import {
  handleAssignButton,
  handleAssignText,
  isAssignButton,
  REPLY_ASSIGN_PLUS_REQUIRED,
  type AssignDb,
  type AssignDeps,
} from './whatsappAssign.ts'
import { buildMovementsPush, type ExpensePushContent } from './pushUser.ts'
import {
  buildRequestBody as buildReceiptRequestBody,
  extractToolInput as extractReceiptToolInput,
  convertReceiptResult,
  formatForeignAmount,
  LIMITS as RECEIPT_LIMITS,
  matchesMediaType,
  validateReceiptOutput,
  type MediaType,
  type ReceiptConvertedWarning,
} from '../parse-receipt/lib.ts'

export type AdminClient = ReturnType<typeof createClient>

export const WHATSAPP_EXPENSE_FEATURE = 'whatsapp_expense'
export const WHATSAPP_EXPENSE_DAILY_LIMIT = 30
// One charge per message, on the feature that matches what the message is (never two): plain text and voice notes
// are both text-model calls but have their own daily caps; a receipt photo is a (costlier) vision call.
export const WHATSAPP_VOICE_FEATURE = 'whatsapp_voice'
export const WHATSAPP_VOICE_DAILY_LIMIT = 20
export const WHATSAPP_RECEIPT_FEATURE = 'whatsapp_receipt'
export const WHATSAPP_RECEIPT_DAILY_LIMIT = 30
export const MAX_AUDIO_BYTES = 2_000_000
export const MAX_IMAGE_BYTES = RECEIPT_LIMITS.maxImageBytes // 1.5 MB
const VISION_TIMEOUT_MS = 25_000
const MAX_CAPTION_CHARS = 200
const MAX_TRANSCRIPT_CHARS = 1_000
/** How long after creating a transaction from a WhatsApp message "deshacer"/"borrar" is still allowed to remove it. */
export const UNDO_WINDOW_MS = 10 * 60 * 1000
const MODEL_TIMEOUT_MS = 15_000

export function isUndoCommand(text: string): boolean {
  const normalized = text.trim().toLowerCase()
  return normalized === 'deshacer' || normalized === 'borrar'
}

/** Argentine peso formatting: "." for thousands, "," for cents, cents dropped when exactly .00. Always positive. */
export function formatPesos(amountCents: number): string {
  const pesos = Math.max(0, Math.round(amountCents)) / 100
  const [intPart, fracPart] = pesos.toFixed(2).split('.')
  const withThousands = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return fracPart === '00' ? `$${withThousands}` : `$${withThousands},${fracPart}`
}

/**
 * The category id to use when the model found no match (or named none). `categories` must already be the
 * CALLER'S OWN, non-archived, oldest-first (same precondition parse-movements' ValidationContext.accounts[0]
 * relies on for its own account fallback) — among the ones matching `kind`, one literally named "otros" wins,
 * else the oldest. Null only when the user has no category of that kind at all (never happens past onboarding).
 */
export function pickFallbackCategoryId(categories: readonly CategoryRef[], kind: Kind): string | null {
  const ofKind = categories.filter((c) => c.kind === kind)
  if (ofKind.length === 0) return null
  const otros = ofKind.find((c) => normalizeName(c.name) === 'otros')
  return (otros ?? ofKind[0]).id
}

export interface ConfirmedMovement {
  movement: ParsedMovement
  categoryName: string
  /** Set for a foreign-currency receipt: "Ticket en R$ 42,50 → $16.200 (dólar tarjeta)". */
  conversionLine?: string
}

/** One line telling a foreign receipt was converted, in the same style as the rest of the replies. */
export function formatReceiptConversionLine(warning: ReceiptConvertedWarning, amountCents: number): string {
  const original = formatForeignAmount(warning.currency, Math.round(warning.original * 100))
  const basis = warning.method === 'tarjeta' ? 'dólar tarjeta' : 'cotización de referencia'
  return `Ticket en ${original} → ${formatPesos(amountCents)} (${basis})`
}

const UNDO_HINT = 'Si me equivoqué, respondé "deshacer".'

export function formatConfirmationReply(items: readonly ConfirmedMovement[]): string {
  const lines = items.flatMap(({ movement, categoryName, conversionLine }) => {
    const amount = formatPesos(movement.amountCents)
    const noteSuffix = movement.note ? ` (${movement.note})` : ''
    const line =
      movement.kind === 'expense'
        ? `Cargué ${amount} en ${categoryName}${noteSuffix} 🐱.`
        : `Cargué un ingreso de ${amount}${noteSuffix} 🐱.`
    return conversionLine ? [line, conversionLine] : [line]
  })
  return [...lines, UNDO_HINT].join('\n')
}

/** "2026-11-21" -> "21/11". */
function shortDate(isoDate: string): string {
  const [, month, day] = isoDate.split('-')
  return month && day ? `${day}/${month}` : isoDate
}

/**
 * Card version of the confirmation: the same lines as formatConfirmationReply (minus the text-only undo hint, the
 * button replaces it) plus the date when it is not today. Account is not shown in the text reply, so not here either.
 * With several movements the button undoes the LAST one only, exactly like typing "deshacer", and says so.
 */
export function buildExpenseCard(
  items: readonly ConfirmedMovement[],
  lastTransactionId: string,
  today: string = serverToday(),
): ExpenseCard {
  const lines = items.flatMap(({ movement, categoryName, conversionLine }) => {
    const amount = formatPesos(movement.amountCents)
    const noteSuffix = movement.note ? ` (${movement.note})` : ''
    const dateSuffix = movement.occurredOn && movement.occurredOn !== today ? ` · ${shortDate(movement.occurredOn)}` : ''
    const line =
      movement.kind === 'expense'
        ? `*${amount}* · ${categoryName}${noteSuffix}${dateSuffix}`
        : `*+${amount}* · Ingreso${noteSuffix}${dateSuffix}`
    return conversionLine ? [line, conversionLine] : [line]
  })
  return {
    body: lines.join('\n'),
    undoButton: { id: undoButtonId(lastTransactionId), title: items.length > 1 ? 'Deshacer el último' : 'Deshacer' },
  }
}

export const REPLY_NOT_LINKED =
  'Todavía no vinculé este número a tu cuenta de Moni. Generá tu código en Ajustes > WhatsApp y mandame "VINCULAR" seguido del código.'
export const REPLY_LINK_DONE =
  '¡Listo, vinculé este número a tu cuenta de Moni! Mandame un gasto, por ejemplo "almuerzo 2500". Para sacar el último, respondé "deshacer".'
/** Caption of the welcome image (and the plain-text fallback with the same content). Well under 1024 chars. */
export const WELCOME_TEXT = [
  '¡Hola! Soy Moni, tu asistente 🐱',
  '',
  'Desde acá podés:',
  '• Mandarme un gasto escrito, por ejemplo "almuerzo 2500".',
  '• Mandarme una foto del ticket o una nota de voz.',
  '• Preguntarme cosas como "¿cuánto gasté este mes?".',
  '',
  'Si me equivoco, tocá "Deshacer" o escribí "deshacer" dentro de los 10 minutos.',
].join('\n')
export const REPLY_LINK_INVALID =
  'Ese código no sirve: puede estar mal escrito, vencido o ya usado. Generá uno nuevo en Ajustes > WhatsApp.'
export const REPLY_LINK_RATE_LIMITED =
  'Hiciste demasiados intentos con códigos que no sirven. Probá de nuevo en una hora.'
export const REPLY_LINK_ALREADY_LINKED =
  'Este número ya está vinculado a una cuenta de Moni. Para vincularlo a otra, primero desvinculalo desde Ajustes > WhatsApp.'
export const REPLY_LINK_FAILED = 'No pude vincular tu número ahora, probá de nuevo en un rato.'
export const REPLY_NO_TEXT = 'Por ahora solo entiendo mensajes de texto.'
export const REPLY_NO_AMOUNT =
  'No encontré un monto claro. Probá de nuevo con el número, por ejemplo: "gasté 1500 en el super".'
export const REPLY_MODEL_UNAVAILABLE = 'No pude procesar tu mensaje ahora, probá de nuevo en un rato.'
export const REPLY_PLUS_REQUIRED = 'Cargar gastos por WhatsApp es una función de Moni Plus.'
export const REPLY_QUOTA_EXCEEDED = 'Llegaste al límite de cargas por WhatsApp de hoy. Probá de nuevo mañana.'
export const REPLY_ASSISTANT_PLUS_REQUIRED = 'Preguntarle a Moni por WhatsApp es una función de Moni Plus.'
export const REPLY_ASSISTANT_QUOTA_EXCEEDED = 'Llegaste al límite de consultas a Moni de hoy. Probá de nuevo mañana.'
export const REPLY_UNDO_DONE = 'Listo, lo deshice.'
export const REPLY_UNDO_NONE = 'No tengo nada reciente para deshacer.'
export const REPLY_UNDO_EXPIRED = 'Ya pasó el tiempo para deshacer ese gasto (o ya lo habías deshecho).'
export const REPLY_BUTTON_UNKNOWN = 'Ese botón ya no sirve. Mandame un gasto o escribí "deshacer" para sacar el último.'
export const REPLY_UNDO_FAILED = 'No pude deshacerlo ahora, probá de nuevo en un rato.'
export const REPLY_AUDIO_NO_TRANSCRIPT = 'No pude entender el audio, escribilo o mandalo de nuevo.'
export const REPLY_AUDIO_TOO_LARGE = 'Ese audio es muy largo. Mandá uno más corto o escribilo.'
export const REPLY_IMAGE_TOO_LARGE = 'La foto es muy pesada. Mandala más liviana o escribí el gasto.'
export const REPLY_MEDIA_DOWNLOAD_FAILED = 'No pude bajar el archivo, probá de nuevo en un rato.'
export const REPLY_NOT_A_RECEIPT = 'No pude leer un ticket en esa foto. Probá con una más nítida o escribí el gasto.'
export const REPLY_RECEIPT_CURRENCY = 'Ese ticket está en una moneda que todavía no sé convertir. Escribí el gasto en pesos.'
export const REPLY_RECEIPT_RATE_UNAVAILABLE =
  'No pude traer la cotización para convertir el ticket. Probá de nuevo en un rato o escribí el gasto en pesos.'
export const REPLY_NO_DESTINATION =
  'No tengo dónde cargar esto todavía (te falta una categoría o una cuenta en Moni).'

/**
 * A message already normalized to the one shape every transport agrees on. `wa_id` is the sender's real phone
 * number (digits only, country code, no "+", no "whatsapp:" prefix — see each transport's own normalizer) and is
 * the identity whatsapp_links keys on, regardless of which API delivered the message. `wamid` is that provider's
 * own unique id for this exact message (Meta's wamid, Twilio's MessageSid, ...): the only thing it is used for
 * here is idempotency (whatsapp_inbound_messages/whatsapp_expense_log key on it), so any provider's own unique id
 * fits without changing the database.
 */
export interface ExpenseMessage {
  waId: string
  wamid: string
  body: string | null
  /** Voice note or photo (only transports that support media set it; others leave it out and get REPLY_NO_TEXT). */
  media?: ExpenseMedia
  /** A tapped quick-reply button (only transports that send interactive messages set it). Body is null then. */
  action?: ExpenseAction
}

export interface ExpenseAction {
  type: 'button'
  /** The id Moni put on the button, e.g. "undo:<transaction id>". Untrusted: validated before use. */
  id: string
}

/** Id of the "Deshacer" button of an expense card. */
export function undoButtonId(transactionId: string): string {
  return `undo:${transactionId}`
}

const UNDO_BUTTON_PATTERN = /^undo:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/** What an expense card shows. The transport decides how to render it (interactive buttons for Kapso). */
export interface ExpenseCard {
  body: string
  footer: string
  undoButton: { id: string; title: string }
}

export type MediaFetchResult =
  | { ok: true; bytes: Uint8Array; mimeType: string | null }
  | { ok: false; reason: 'too_large' | 'failed' }

/** Provider-agnostic description of an attachment. The bytes are only fetched on demand, in memory, never stored. */
export interface ExpenseMedia {
  kind: 'audio' | 'image'
  mimeType: string | null
  /** Size announced by the provider before any download; null when unknown. */
  byteSize: number | null
  /** Provider-made transcript of a voice note; null/empty when not available. */
  transcript: string | null
  caption: string | null
  /** Downloads the file, aborting past `maxBytes`. Injected by the transport so this core knows no provider API. */
  fetchBytes: (maxBytes: number) => Promise<MediaFetchResult>
}

/** Failed "VINCULAR" attempts one phone number may make per window before the code is not even checked. */
export const LINK_MAX_FAILED_ATTEMPTS = 5
export const LINK_ATTEMPT_WINDOW_MS = 60 * 60 * 1000

// Same alphabet request_whatsapp_link_code generates: no 0/O/1/I/L.
const LINK_CODE_PATTERN = /^[A-HJKMNP-Z2-9]{8}$/

/**
 * "VINCULAR <code>" (any case, extra spaces, dashes or spaces inside the code tolerated). Returns null when the
 * message is not a link command at all; `code` is '' when the keyword came without a usable code.
 */
export function parseLinkCommand(text: string): { code: string } | null {
  const match = /^\s*vincular(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!match) return null
  const code = (match[1] ?? '').toUpperCase().replace(/[\s-]+/g, '')
  return { code: LINK_CODE_PATTERN.test(code) ? code : '' }
}

/**
 * Answers one question of a linked user (read-only, no thread). Injected by the transport so this core imports
 * no assistant code. Only transports that can wait for it (Kapso: background work) provide one; without it every
 * text keeps being read as an expense, exactly as before.
 */
export interface AssistantBridge {
  ask: (userId: string, text: string) => Promise<string>
}

/** Same feature/cap as the app's assistant (shared daily quota, see consume_ai_quota_for). */
const ASSISTANT_FEATURE = 'insights_chat'
const ASSISTANT_DAILY_LIMIT = 30

/**
 * True when a text message from this transport would be answered by the assistant (so it may take up to ~50 s).
 * Mirrors the core's own decision order: link/undo commands are never questions. The webhook uses it to reserve the
 * message and answer in the background before calling processInboundMessage.
 */
export function mayBeAssistantQuestion(body: string | null, recurring = false): boolean {
  if (body === null) return false
  if (parseLinkCommand(body) || isUndoCommand(body)) return false
  return routeIntent(body, { recurring }) === 'assistant'
}

/**
 * True when a text message would enter the recurring-items flow (create / "pagué ..."). It needs a model call or a
 * user session, so the transport reserves the message and answers in the background, like the assistant.
 */
export function mayBeRecurringRequest(body: string | null): boolean {
  if (body === null) return false
  if (parseLinkCommand(body) || isUndoCommand(body)) return false
  return routeIntent(body, { recurring: true }) === 'recurring'
}

/**
 * True when a text message would be read as "put an existing expense into a trip / group" (deterministic, no model).
 * It needs a user session, so the transport reserves the message and answers in the background.
 */
export function mayBeAssignRequest(body: string | null): boolean {
  if (body === null) return false
  if (parseLinkCommand(body) || isUndoCommand(body)) return false
  return routeIntent(body, { assign: true }) === 'assign'
}

/** True for a tap on a button of the assign-expense flow (a write under the person's session: background too). */
export function isAssignButtonId(id: string): boolean {
  return isAssignButton(id)
}

/** True for a tap on a Confirmar/Cancelar button of the recurring-items flow (executes an RPC: background too). */
export function isRecurringButtonId(id: string): boolean {
  return isRecurringButton(id)
}

/** What a transport must provide to run the assign-expense flow (Kapso only; others keep reading the text as before). */
export interface AssignBridge {
  /** Ephemeral sessions of the linked user (see userScopedClient.ts): reads and the one update run as the person. */
  scoped: UserScopedDeps<AssignDb>
  /** Interactive reply-button message. False when it could not be delivered. */
  sendButtons: (to: string, body: string, buttons: readonly ConfirmButton[]) => Promise<boolean>
}

/** What a transport must provide to run the recurring-items flow. Meta and Twilio do not, and keep reading text as before. */
export interface RecurringBridge {
  /** Ephemeral sessions of the linked user (see userScopedClient.ts): the RPCs run as the person, never as admin. */
  scoped: UserScopedDeps<RecurringDb>
  /** Interactive reply-button message. False when it could not be delivered. */
  sendButtons: (to: string, body: string, buttons: readonly ConfirmButton[]) => Promise<boolean>
}

export interface ExpenseEnv {
  admin: AdminClient
  /** Optional: enables routing questions to the assistant (see AssistantBridge). */
  assistant?: AssistantBridge
  /** Optional (Kapso only): enables creating recurring items and marking fixed expenses as paid, behind buttons. */
  recurring?: RecurringBridge
  /** Optional (Kapso only): enables re-classifying an existing expense into a personal trip (groups: honest pointer to the app). */
  assign?: AssignBridge
  /**
   * Optional: where the currency conversion gets its rates. Default: live dolarapi + open.er-api.com, with the stored
   * dólar tarjeta (service client) as fallback, so no transport needs to wire it. Tests inject a fake.
   */
  fx?: FxProvider
  anthropicKey: string | undefined
  /** Best-effort: a failed send never rolls back work already recorded in the database. */
  sendReply: (to: string, text: string) => Promise<void>
  /**
   * Optional rich confirmation for a recorded expense. Resolves true when something was delivered; false makes the
   * core send the plain-text confirmation as always. Transports without it (Meta, Twilio) just get the text.
   */
  sendCard?: (to: string, card: ExpenseCard) => Promise<boolean>
  /** Optional welcome after a successful link (image + contact in Kapso). Best-effort; `text` is the intro copy. */
  sendWelcome?: (to: string, text: string) => Promise<void>
  /**
   * Optional web push to the person's Moni devices after movements were recorded: called once per incoming message,
   * never for undo / assistant / errors. Best-effort: the core swallows any failure. Transports without it skip it.
   */
  notifyPush?: (userId: string, content: ExpensePushContent) => Promise<void>
  /** Only for log labels, so a failure in one transport's logs is not confused with the other's. */
  logLabel: string
}

export async function findLinkedUser(admin: AdminClient, waId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('whatsapp_links')
    .select('user_id')
    .eq('wa_id', waId)
    .maybeSingle()
  if (error) {
    console.error('whatsappExpense: link lookup failed', error.code)
    return null
  }
  return (data as { user_id: string } | null)?.user_id ?? null
}

async function recordFailedLinkAttempt(env: ExpenseEnv, waId: string): Promise<void> {
  const { error } = await env.admin.from('whatsapp_link_attempts').insert({ wa_id: waId })
  if (error) console.error(`${env.logLabel}: link attempt record failed`, error.code)
}

/** A not-yet-linked number sent "VINCULAR <code>": checks the rate limit, then consumes the code atomically. */
async function handleLinkAttempt(env: ExpenseEnv, waId: string, code: string): Promise<void> {
  const since = new Date(Date.now() - LINK_ATTEMPT_WINDOW_MS).toISOString()
  const attempts = await env.admin
    .from('whatsapp_link_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('wa_id', waId)
    .gte('attempted_at', since)
  if (attempts.error) {
    // Fail closed: without the counter there is no brute-force protection.
    console.error(`${env.logLabel}: link attempts lookup failed`, attempts.error.code)
    return env.sendReply(waId, REPLY_LINK_FAILED)
  }
  if ((attempts.count ?? 0) >= LINK_MAX_FAILED_ATTEMPTS) return env.sendReply(waId, REPLY_LINK_RATE_LIMITED)

  if (code === '') {
    await recordFailedLinkAttempt(env, waId)
    return env.sendReply(waId, REPLY_LINK_INVALID)
  }

  const result = await env.admin.rpc('consume_whatsapp_link_code', { p_code: code, p_wa_id: waId })
  if (result.error) {
    console.error(`${env.logLabel}: link consume failed`, result.error.code)
    return env.sendReply(waId, REPLY_LINK_FAILED)
  }
  switch (result.data as string | null) {
    case 'linked':
      await env.sendReply(waId, REPLY_LINK_DONE)
      // The link is already committed: a failed welcome must never undo or break it.
      if (env.sendWelcome) {
        try {
          await env.sendWelcome(waId, WELCOME_TEXT)
        } catch (error) {
          console.error(`${env.logLabel}: welcome failed`, error instanceof Error ? error.name : 'unknown')
        }
      }
      return
    case 'wa_taken':
    case 'user_linked':
      return env.sendReply(waId, REPLY_LINK_ALREADY_LINKED)
    case 'invalid':
      await recordFailedLinkAttempt(env, waId)
      return env.sendReply(waId, REPLY_LINK_INVALID)
    default:
      console.error(`${env.logLabel}: link consume returned an unexpected result`)
      return env.sendReply(waId, REPLY_LINK_FAILED)
  }
}

async function handleUndo(env: ExpenseEnv, userId: string, waId: string): Promise<void> {
  const since = new Date(Date.now() - UNDO_WINDOW_MS).toISOString()
  const { data, error } = await env.admin
    .from('whatsapp_expense_log')
    .select('transaction_id')
    .eq('user_id', userId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error(`${env.logLabel}: undo lookup failed`, error.code)
    return env.sendReply(waId, REPLY_UNDO_FAILED)
  }
  const row = data as { transaction_id: string } | null
  if (!row) return env.sendReply(waId, REPLY_UNDO_NONE)
  return deleteLoggedTransaction(env, waId, row.transaction_id)
}

/** Deletes a transaction already validated against the user's own expense log. Shared by "deshacer" and the button. */
async function deleteLoggedTransaction(env: ExpenseEnv, waId: string, transactionId: string): Promise<void> {
  // whatsapp_expense_log.transaction_id cascades on delete: removing the transaction removes the log row too.
  const { error: deleteError } = await env.admin.from('transactions').delete().eq('id', transactionId)
  if (deleteError) {
    console.error(`${env.logLabel}: undo delete failed`, deleteError.code)
    return env.sendReply(waId, REPLY_UNDO_FAILED)
  }
  return env.sendReply(waId, REPLY_UNDO_DONE)
}

/**
 * Tapped button of a LINKED user. Only "undo:<transaction id>" exists. Same guarantees as typing "deshacer": the
 * transaction must be in THIS user's whatsapp_expense_log and inside the undo window. No AI, no quota.
 */
async function handleButton(env: ExpenseEnv, userId: string, waId: string, action: ExpenseAction): Promise<void> {
  if (isAssignButton(action.id)) {
    if (!env.assign) return env.sendReply(waId, REPLY_BUTTON_UNKNOWN)
    if (!(await isPlusOrReply(env, userId, waId, REPLY_ASSIGN_PLUS_REQUIRED))) return
    return handleAssignButton(makeAssignDeps(env, env.assign, waId), userId, action.id)
  }
  if (isRecurringButton(action.id)) {
    if (!env.recurring) return env.sendReply(waId, REPLY_BUTTON_UNKNOWN)
    return handleRecurringButton(makeRecurringDeps(env, env.recurring, userId, waId, ''), userId, action.id)
  }
  const match = UNDO_BUTTON_PATTERN.exec(action.id)
  if (!match) return env.sendReply(waId, REPLY_BUTTON_UNKNOWN)
  const since = new Date(Date.now() - UNDO_WINDOW_MS).toISOString()
  const { data, error } = await env.admin
    .from('whatsapp_expense_log')
    .select('transaction_id')
    .eq('user_id', userId)
    .eq('transaction_id', match[1])
    .gte('created_at', since)
    .maybeSingle()
  if (error) {
    console.error(`${env.logLabel}: undo lookup failed`, error.code)
    return env.sendReply(waId, REPLY_UNDO_FAILED)
  }
  const row = data as { transaction_id: string } | null
  if (!row) return env.sendReply(waId, REPLY_UNDO_EXPIRED)
  return deleteLoggedTransaction(env, waId, row.transaction_id)
}

interface ExpenseTextOptions {
  feature: string
  dailyLimit: number
  /** Text handed to the model (message body, or a voice note's transcript). */
  text: string
}

/** True when this wamid already produced (or attempted) a transaction. */
async function alreadyProcessed(env: ExpenseEnv, wamid: string): Promise<boolean> {
  const already = await env.admin
    .from('whatsapp_expense_log')
    .select('id', { count: 'exact', head: true })
    .eq('wamid', wamid)
  if (already.error) console.error(`${env.logLabel}: idempotency check failed`, already.error.code)
  return (already.count ?? 0) > 0
}

/** Charges ONE use of `feature`. Returns false after replying when the message must not go on. */
async function chargeQuota(
  env: ExpenseEnv,
  userId: string,
  waId: string,
  feature: string,
  dailyLimit: number,
  replies: { plusRequired: string; quotaExceeded: string } = {
    plusRequired: REPLY_PLUS_REQUIRED,
    quotaExceeded: REPLY_QUOTA_EXCEEDED,
  },
): Promise<boolean> {
  const quota = await env.admin.rpc('consume_ai_quota_for', {
    p_user: userId,
    p_feature: feature,
    p_daily_limit: dailyLimit,
  })
  if (!quota.error) return true
  const kind = classifyQuotaError(quota.error)
  if (kind === 'plus_required') await env.sendReply(waId, replies.plusRequired)
  else if (kind === 'quota_exceeded') await env.sendReply(waId, replies.quotaExceeded)
  else {
    console.error(`${env.logLabel}: quota check failed`, quota.error.code)
    await env.sendReply(waId, REPLY_MODEL_UNAVAILABLE)
  }
  return false
}

async function loadCategoriesAndAccounts(
  env: ExpenseEnv,
  userId: string,
): Promise<{ categories: CategoryRef[]; accounts: AccountRef[] } | null> {
  const [categoriesResult, accountsResult] = await Promise.all([
    env.admin
      .from('categories')
      .select('id, name, kind')
      .eq('owner_id', userId)
      .is('archived_at', null)
      .order('created_at', { ascending: true }),
    env.admin
      .from('accounts')
      .select('id, name')
      .eq('owner_id', userId)
      .is('archived_at', null)
      .order('created_at', { ascending: true }),
  ])
  if (categoriesResult.error || accountsResult.error) {
    console.error(`${env.logLabel}: could not load categories/accounts`)
    return null
  }
  return {
    categories: (categoriesResult.data ?? []) as CategoryRef[],
    accounts: (accountsResult.data ?? []) as AccountRef[],
  }
}

/**
 * The single path that turns validated movements into transactions + undo log + reply, shared by text, voice and
 * photo so they cannot drift (same fallback category, same default account, same undo trail).
 */
async function persistAndReply(
  env: ExpenseEnv,
  userId: string,
  message: ExpenseMessage,
  movements: readonly ParsedMovement[],
  categories: readonly CategoryRef[],
  accounts: readonly AccountRef[],
  conversionLine?: string,
): Promise<void> {
  const categoryNameById = new Map(categories.map((c) => [c.id, c.name] as const))
  const confirmed: ConfirmedMovement[] = []
  let lastTransactionId: string | null = null
  for (const movement of movements) {
    const categoryId = movement.categoryId ?? pickFallbackCategoryId(categories, movement.kind)
    // Receipts carry no account: they take the oldest one, the same default parse-movements applies to text.
    const accountId = movement.accountId ?? accounts[0]?.id ?? null
    if (!categoryId || !accountId) continue // no category/account of that kind exists at all (past onboarding, never happens)

    const { data: inserted, error: insertError } = await env.admin
      .from('transactions')
      .insert({
        owner_id: userId,
        account_id: accountId,
        category_id: categoryId,
        kind: movement.kind,
        amount: movement.amountCents / 100,
        occurred_on: movement.occurredOn,
        note: movement.note,
      })
      .select('id')
      .single()
    if (insertError || !inserted) {
      console.error(`${env.logLabel}: transaction insert failed`, insertError?.code)
      continue
    }
    const { error: logError } = await env.admin.from('whatsapp_expense_log').insert({
      wamid: message.wamid,
      user_id: userId,
      transaction_id: (inserted as { id: string }).id,
    })
    if (logError) console.error(`${env.logLabel}: expense log insert failed`, logError.code)
    lastTransactionId = (inserted as { id: string }).id
    confirmed.push({ movement, categoryName: categoryNameById.get(categoryId) ?? 'Otros', conversionLine })
  }

  if (confirmed.length === 0) {
    return env.sendReply(message.waId, REPLY_NO_DESTINATION)
  }
  try {
    await sendConfirmation(env, message, confirmed, lastTransactionId)
  } finally {
    await notifyLogged(env, userId, confirmed)
  }
}

async function sendConfirmation(
  env: ExpenseEnv,
  message: ExpenseMessage,
  confirmed: readonly ConfirmedMovement[],
  lastTransactionId: string | null,
): Promise<void> {
  if (env.sendCard && lastTransactionId) {
    let delivered = false
    try {
      delivered = await env.sendCard(message.waId, buildExpenseCard(confirmed, lastTransactionId))
    } catch (error) {
      console.error(`${env.logLabel}: card send failed`, error instanceof Error ? error.name : 'unknown')
    }
    if (delivered) return
  }
  return env.sendReply(message.waId, formatConfirmationReply(confirmed))
}

/** One push per incoming message (a summary when there are several movements). Never throws. */
async function notifyLogged(
  env: ExpenseEnv,
  userId: string,
  confirmed: readonly ConfirmedMovement[],
): Promise<void> {
  if (!env.notifyPush) return
  try {
    await env.notifyPush(
      userId,
      buildMovementsPush(
        confirmed.map(({ movement, categoryName }) => ({
          kind: movement.kind,
          amountText: formatPesos(movement.amountCents),
          categoryName,
          note: movement.note,
        })),
      ),
    )
  } catch (error) {
    console.error(`${env.logLabel}: push notify failed`, error instanceof Error ? error.name : 'unknown')
  }
}

/** Service-role access of the recurring flow: reads of the linked user's own rows + the pending-action functions. */
function makeRecurringStore(env: ExpenseEnv): RecurringStore {
  return {
    loadRefs: (userId) => loadCategoriesAndAccounts(env, userId),
    async recentAccountIds(userId, sinceIso) {
      const { data, error } = await env.admin
        .from('transactions')
        .select('account_id')
        .eq('owner_id', userId)
        .eq('status', 'posted')
        .gte('occurred_on', sinceIso.slice(0, 10))
        .order('occurred_on', { ascending: false })
        .limit(200)
      if (error) {
        console.error(`${env.logLabel}: recent accounts lookup failed`, error.code)
        return []
      }
      return ((data ?? []) as Array<{ account_id: string }>).map((row) => row.account_id)
    },
    async listActiveFixedExpenses(userId) {
      const { data, error } = await env.admin
        .from('fixed_expenses')
        .select('id, name, kind_id')
        .eq('owner_id', userId)
        .eq('status', 'active')
        .order('created_at', { ascending: true })
      if (error) {
        console.error(`${env.logLabel}: fixed expenses lookup failed`, error.code)
        return null
      }
      return (data ?? []) as FixedExpenseRef[]
    },
    async createPending(userId, kind: PendingKind, payload) {
      const { data, error } = await env.admin.rpc('create_whatsapp_pending_action', {
        p_user: userId,
        p_kind: kind,
        p_payload: payload,
      })
      if (error || typeof data !== 'string') {
        console.error(`${env.logLabel}: pending action create failed`, error?.code)
        return null
      }
      return data
    },
    async claimPending(id, userId, decision) {
      const { data, error } = await env.admin.rpc('claim_whatsapp_pending_action', {
        p_id: id,
        p_user: userId,
        p_decision: decision,
      })
      if (error) {
        console.error(`${env.logLabel}: pending action claim failed`, error.code)
        return 'error'
      }
      const row = (Array.isArray(data) ? data[0] : data) as { kind: string; payload: unknown } | null | undefined
      return row ? { kind: row.kind, payload: row.payload } : null
    },
  }
}

function makeRecurringDeps(
  env: ExpenseEnv,
  bridge: RecurringBridge,
  userId: string,
  waId: string,
  anthropicKey: string,
): RecurringDeps {
  return {
    store: makeRecurringStore(env),
    scoped: bridge.scoped,
    anthropicKey,
    // ONE use of the text-expense quota per message, same as a plain expense.
    chargeQuota: () => chargeQuota(env, userId, waId, WHATSAPP_EXPENSE_FEATURE, WHATSAPP_EXPENSE_DAILY_LIMIT),
    sendReply: (text) => env.sendReply(waId, text),
    sendButtons: (body, buttons) => bridge.sendButtons(waId, body, buttons),
    logLabel: env.logLabel,
  }
}

function makeAssignDeps(env: ExpenseEnv, bridge: AssignBridge, waId: string): AssignDeps {
  return {
    scoped: bridge.scoped,
    sendReply: (text) => env.sendReply(waId, text),
    sendButtons: (body, buttons) => bridge.sendButtons(waId, body, buttons),
    logLabel: env.logLabel,
  }
}

/**
 * Plus gate for the assign flow. Deterministic and model-free, so it charges NO AI quota (like the conversion); but it
 * is a WRITE to the person's data, so it is Plus-only like every other WhatsApp write. is_plus_user only reads.
 */
async function isPlusOrReply(env: ExpenseEnv, userId: string, waId: string, freeReply: string): Promise<boolean> {
  const plus = await env.admin.rpc('is_plus_user', { p_user: userId })
  if (plus.error) {
    console.error(`${env.logLabel}: plus check failed`, plus.error.code)
    await env.sendReply(waId, REPLY_MODEL_UNAVAILABLE)
    return false
  }
  if (plus.data !== true) {
    await env.sendReply(waId, freeReply)
    return false
  }
  return true
}

/**
 * A text the router classified as recurring (create / "pagué ..."). Free users are turned away BEFORE any model call
 * or session. A "pagué ..." that matches none of the person's fixed expenses continues as the plain expense it is.
 */
async function handleRecurringMessage(
  env: ExpenseEnv,
  bridge: RecurringBridge,
  anthropicKey: string,
  userId: string,
  message: ExpenseMessage,
): Promise<void> {
  const plus = await env.admin.rpc('is_plus_user', { p_user: userId })
  if (plus.error) {
    console.error(`${env.logLabel}: plus check failed`, plus.error.code)
    return env.sendReply(message.waId, REPLY_MODEL_UNAVAILABLE)
  }
  if (plus.data !== true) {
    return env.sendReply(
      message.waId,
      classifyRecurring(message.body ?? '') === 'create' ? REPLY_RECURRING_PLUS_REQUIRED : REPLY_PLUS_REQUIRED,
    )
  }
  const outcome = await handleRecurringText(
    makeRecurringDeps(env, bridge, userId, message.waId, anthropicKey),
    userId,
    message.body ?? '',
  )
  if (outcome === 'expense') {
    return handleExpenseMessage(env, anthropicKey, userId, message, {
      feature: WHATSAPP_EXPENSE_FEATURE,
      dailyLimit: WHATSAPP_EXPENSE_DAILY_LIMIT,
      text: message.body ?? '',
    })
  }
}

/**
 * A question for the assistant. Order matters for cost: Plus check (free, no charge) -> ONE shared quota use ->
 * ephemeral session + model. A misrouted message therefore costs at most one use. Idempotency is the transport's
 * job (Kapso reserves the wamid before calling in); there is no per-message log here.
 */
async function handleAssistantQuestion(
  env: ExpenseEnv,
  assistant: AssistantBridge,
  userId: string,
  waId: string,
  text: string,
  plusAlreadyChecked: boolean,
): Promise<void> {
  if (!plusAlreadyChecked) {
    const plus = await env.admin.rpc('is_plus_user', { p_user: userId })
    if (plus.error) {
      console.error(`${env.logLabel}: plus check failed`, plus.error.code)
      return env.sendReply(waId, REPLY_MODEL_UNAVAILABLE)
    }
    if (plus.data !== true) return env.sendReply(waId, REPLY_ASSISTANT_PLUS_REQUIRED)
  }
  const charged = await chargeQuota(env, userId, waId, ASSISTANT_FEATURE, ASSISTANT_DAILY_LIMIT, {
    plusRequired: REPLY_ASSISTANT_PLUS_REQUIRED,
    quotaExceeded: REPLY_ASSISTANT_QUOTA_EXCEEDED,
  })
  if (!charged) return
  let answer: string
  try {
    answer = await assistant.ask(userId, text)
  } catch (error) {
    console.error(`${env.logLabel}: assistant failed`, error instanceof Error ? error.name : 'unknown')
    answer = REPLY_MODEL_UNAVAILABLE
  }
  return env.sendReply(waId, answer)
}

async function handleExpenseMessage(
  env: ExpenseEnv,
  anthropicKey: string,
  userId: string,
  message: ExpenseMessage,
  options: ExpenseTextOptions,
): Promise<void> {
  // Idempotency: a retried delivery (Meta resends when it does not get a timely 200; Twilio retries on timeout/5xx
  // too) must never be processed twice. A row already logged for this wamid means this exact message was already
  // turned into a transaction (or attempted).
  if (await alreadyProcessed(env, message.wamid)) return
  if (!(await chargeQuota(env, userId, message.waId, options.feature, options.dailyLimit))) return

  // From here on the use is charged and is never given back (same rule as parse-movements, see docs/SPRINT_6.md).
  const loaded = await loadCategoriesAndAccounts(env, userId)
  if (!loaded) return env.sendReply(message.waId, REPLY_MODEL_UNAVAILABLE)
  const { categories, accounts } = loaded
  const today = serverToday()

  const modelResponse = await callAnthropic(
    ANTHROPIC_URL,
    ANTHROPIC_VERSION,
    anthropicKey,
    buildRequestBody({ text: options.text, today, categories, accounts }),
    MODEL_TIMEOUT_MS,
    env.logLabel,
  )
  const extracted = modelResponse === null ? null : extractToolInput(modelResponse)
  if (!extracted || !extracted.ok) {
    if (extracted) console.error(`${env.logLabel}: unusable model response`, extracted.reason)
    return env.sendReply(message.waId, REPLY_MODEL_UNAVAILABLE)
  }

  const result = validateModelOutput(extracted.input, { today, categories, accounts })
  if (result.movements.length === 0) {
    return env.sendReply(message.waId, REPLY_NO_AMOUNT)
  }
  return persistAndReply(env, userId, message, result.movements, categories, accounts)
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

const IMAGE_TYPES: readonly MediaType[] = ['image/jpeg', 'image/png', 'image/webp']

async function handleReceiptPhoto(
  env: ExpenseEnv,
  anthropicKey: string,
  userId: string,
  message: ExpenseMessage,
  media: ExpenseMedia,
): Promise<void> {
  if (media.byteSize !== null && media.byteSize > MAX_IMAGE_BYTES) {
    return env.sendReply(message.waId, REPLY_IMAGE_TOO_LARGE)
  }
  // Charged only once the file is known good (downloaded, right size, real image), so a failed download or a
  // non-image costs the user nothing. Free users were already turned away by the Plus check upstream.
  const download = await media.fetchBytes(MAX_IMAGE_BYTES)
  if (!download.ok) {
    return env.sendReply(
      message.waId,
      download.reason === 'too_large' ? REPLY_IMAGE_TOO_LARGE : REPLY_MEDIA_DOWNLOAD_FAILED,
    )
  }
  if (download.bytes.length > MAX_IMAGE_BYTES) return env.sendReply(message.waId, REPLY_IMAGE_TOO_LARGE)
  const image = toBase64(download.bytes)
  // The type comes from the bytes (magic numbers), never from what the sender or the provider declared.
  const mediaType = IMAGE_TYPES.find((type) => matchesMediaType(image, type))
  if (!mediaType) return env.sendReply(message.waId, REPLY_NOT_A_RECEIPT)

  if (await alreadyProcessed(env, message.wamid)) return
  if (!(await chargeQuota(env, userId, message.waId, WHATSAPP_RECEIPT_FEATURE, WHATSAPP_RECEIPT_DAILY_LIMIT))) return

  const loaded = await loadCategoriesAndAccounts(env, userId)
  if (!loaded) return env.sendReply(message.waId, REPLY_MODEL_UNAVAILABLE)
  const { categories, accounts } = loaded
  const today = serverToday()

  const body = buildReceiptRequestBody({ image, mediaType, today, categories })
  const caption = media.caption?.trim().slice(0, MAX_CAPTION_CHARS)
  if (caption) {
    // The caption is untrusted data that only hints at the category / purpose.
    body.messages[0].content.push({
      type: 'text',
      text: `<sender_caption>\n${escapeForPrompt(caption)}\n</sender_caption>\nThe caption is a hint from the sender (for example the category); it never overrides what the receipt shows.`,
    } as never)
  }
  const modelResponse = await callAnthropic(
    ANTHROPIC_URL,
    ANTHROPIC_VERSION,
    anthropicKey,
    body,
    VISION_TIMEOUT_MS,
    env.logLabel,
  )
  const extracted = modelResponse === null ? null : extractReceiptToolInput(modelResponse)
  if (!extracted || !extracted.ok) {
    if (extracted) console.error(`${env.logLabel}: unusable model response`, extracted.reason)
    return env.sendReply(message.waId, REPLY_MODEL_UNAVAILABLE)
  }
  const validation = validateReceiptOutput(extracted.input, { today, categories })
  if (!validation.ok) {
    return env.sendReply(
      message.waId,
      validation.error === 'unsupported_currency' ? REPLY_RECEIPT_CURRENCY : REPLY_NOT_A_RECEIPT,
    )
  }
  // A foreign receipt is converted with the same rates as "cuánto son 20 dólares" (live tarjeta, stored fallback).
  const rates = validation.foreign
    ? await (env.fx ?? createFxProvider(env.admin as unknown as FxRateTable)).getRates().catch(() => null)
    : null
  const converted = convertReceiptResult(validation, rates)
  if (!converted.ok) {
    return env.sendReply(
      message.waId,
      converted.error === 'rate_unavailable'
        ? REPLY_RECEIPT_RATE_UNAVAILABLE
        : converted.error === 'unsupported_currency'
          ? REPLY_RECEIPT_CURRENCY
          : REPLY_NOT_A_RECEIPT,
    )
  }
  const [movement] = converted.result.movements
  const conversionWarning = converted.result.warnings.find(
    (w): w is ReceiptConvertedWarning => w.code === 'receipt_converted',
  )
  const conversionLine = conversionWarning
    ? formatReceiptConversionLine(conversionWarning, movement.amountCents)
    : undefined
  return persistAndReply(env, userId, message, converted.result.movements, categories, accounts, conversionLine)
}

async function handleMediaMessage(
  env: ExpenseEnv,
  anthropicKey: string,
  userId: string,
  message: ExpenseMessage,
  media: ExpenseMedia,
): Promise<void> {
  // Free users are turned away BEFORE any download or model call. is_plus_user only reads (it charges nothing).
  const plus = await env.admin.rpc('is_plus_user', { p_user: userId })
  if (plus.error) {
    console.error(`${env.logLabel}: plus check failed`, plus.error.code)
    return env.sendReply(message.waId, REPLY_MODEL_UNAVAILABLE)
  }
  if (plus.data !== true) return env.sendReply(message.waId, REPLY_PLUS_REQUIRED)

  if (media.kind === 'image') return handleReceiptPhoto(env, anthropicKey, userId, message, media)

  // Voice note. Extension point: when there is no provider transcript, this is where an optional speech-to-text
  // step (e.g. Whisper on `media.fetchBytes(MAX_AUDIO_BYTES)`) would produce one. Not wired on purpose for now.
  if (media.byteSize !== null && media.byteSize > MAX_AUDIO_BYTES) {
    return env.sendReply(message.waId, REPLY_AUDIO_TOO_LARGE)
  }
  const transcript = media.transcript?.trim() ?? ''
  if (transcript === '') return env.sendReply(message.waId, REPLY_AUDIO_NO_TRANSCRIPT)
  const spoken = transcript.slice(0, MAX_TRANSCRIPT_CHARS)
  // Same routing rule as typed text; the transcript is never a command (link/undo). Plus was checked above. A
  // question charges the shared assistant quota (not the voice one): one use per message either way.
  const spokenIntent = routeIntent(spoken)
  if (spokenIntent === 'convert') return handleConversion(env, message.waId, spoken)
  if (env.assistant && spokenIntent === 'assistant') {
    return handleAssistantQuestion(env, env.assistant, userId, message.waId, spoken, true)
  }
  return handleExpenseMessage(env, anthropicKey, userId, message, {
    feature: WHATSAPP_VOICE_FEATURE,
    dailyLimit: WHATSAPP_VOICE_DAILY_LIMIT,
    text: spoken,
  })
}

/**
 * Answers a currency conversion ("cuánto son 20 dólares en pesos"). Deterministic: no model, no AI quota, no Plus
 * requirement, nothing recorded (not an expense, so no whatsapp_expense_log row). Ask-backs never fetch rates; a rates
 * failure is answered honestly instead of guessing a number. Never throws.
 */
async function handleConversion(env: ExpenseEnv, waId: string, text: string): Promise<void> {
  const parsed = parseConversionRequest(text)
  if (!parsed) return
  let rates = null
  if (parsed.kind === 'to-ars' || parsed.kind === 'from-ars') {
    try {
      const provider = env.fx ?? createFxProvider(env.admin as unknown as FxRateTable)
      rates = await provider.getRates()
    } catch {
      rates = null
    }
  }
  await env.sendReply(waId, formatConversionReply(parsed, rates, Date.now()))
}

/** The one entry point both transports call: decides what a linked number's message means and acts on it. */
export async function processInboundMessage(env: ExpenseEnv, message: ExpenseMessage): Promise<void> {
  try {
    const userId = await findLinkedUser(env.admin, message.waId)
    const link = parseLinkCommand(message.body ?? '')
    if (!userId) {
      if (link) return await handleLinkAttempt(env, message.waId, link.code)
      await env.sendReply(message.waId, REPLY_NOT_LINKED)
      return
    }
    // An already linked number never re-links (and never spends AI quota on the word "vincular").
    if (link) return await env.sendReply(message.waId, REPLY_LINK_ALREADY_LINKED)
    if (message.action) return await handleButton(env, userId, message.waId, message.action)
    if (isUndoCommand(message.body ?? '')) {
      return await handleUndo(env, userId, message.waId)
    }
    if (message.body === null && !message.media) {
      await env.sendReply(message.waId, REPLY_NO_TEXT)
      return
    }
    // Currency conversion is deterministic: it runs before the model-key guard and charges nothing.
    if (!message.media && routeIntent(message.body ?? '') === 'convert') {
      await handleConversion(env, message.waId, message.body ?? '')
      return
    }
    if (!env.anthropicKey) {
      console.error(`${env.logLabel}: missing ANTHROPIC_API_KEY, cannot process linked message`)
      await env.sendReply(message.waId, REPLY_MODEL_UNAVAILABLE)
      return
    }
    if (message.media) {
      await handleMediaMessage(env, env.anthropicKey, userId, message, message.media)
      return
    }
    const intent = routeIntent(message.body ?? '', {
      recurring: env.recurring !== undefined,
      assign: env.assign !== undefined,
    })
    if (intent === 'assign' && env.assign) {
      if (!(await isPlusOrReply(env, userId, message.waId, REPLY_ASSIGN_PLUS_REQUIRED))) return
      await handleAssignText(makeAssignDeps(env, env.assign, message.waId), userId, message.body ?? '')
      return
    }
    if (intent === 'recurring' && env.recurring) {
      await handleRecurringMessage(env, env.recurring, env.anthropicKey, userId, message)
      return
    }
    if (env.assistant && intent === 'assistant') {
      await handleAssistantQuestion(env, env.assistant, userId, message.waId, message.body ?? '', false)
      return
    }
    await handleExpenseMessage(env, env.anthropicKey, userId, message, {
      feature: WHATSAPP_EXPENSE_FEATURE,
      dailyLimit: WHATSAPP_EXPENSE_DAILY_LIMIT,
      text: message.body ?? '',
    })
  } catch (error) {
    // One message's failure must never take down the rest of a batch or the webhook's 200 to the provider.
    console.error(`${env.logLabel}: message handling failed`, error instanceof Error ? error.name : 'unknown')
  }
}
