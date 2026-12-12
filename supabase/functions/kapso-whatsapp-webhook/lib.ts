// Pure logic of the kapso-whatsapp-webhook Edge Function (no Deno / npm imports, so Vitest runs it from Node).
// Kapso docs: https://docs.kapso.ai (webhook event `whatsapp.message.received`, payload version v2).
//
// Kapso's wire format:
//   * JSON POST. Either a direct event, or (with buffering on) `{ type, batch: true, data: [event, ...] }`.
//   * Authentication is X-Webhook-Signature: lowercase hex HMAC-SHA256 of the RAW body, key = KAPSO_WEBHOOK_SECRET.
//     There is no timestamp in the signature, so replays are only bounded by X-Idempotency-Key + message id dedupe.
//   * Replies go through Kapso's Meta-compatible proxy with X-API-Key (see buildKapsoSendBody / kapsoMessagesUrl).
//
// What this file does NOT own: what a message MEANS lives in ../_shared/whatsappExpense.ts, shared by every transport.

export const MAX_BODY_BYTES = 256 * 1024
export const KAPSO_RECEIVED_EVENT = 'whatsapp.message.received'

/** Constant-time comparison of two strings; length is checked first (a signature's length is not secret). */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

/** Lowercase hex HMAC-SHA256 of the raw body, no prefix. */
export async function computeKapsoSignature(secret: string, rawBody: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody))))
}

export async function verifyKapsoSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string | null,
): Promise<boolean> {
  if (!signatureHeader) return false
  const expected = await computeKapsoSignature(secret, rawBody)
  return timingSafeEqualStrings(expected, signatureHeader.trim().toLowerCase())
}

// ---------------------------------------------------------------------------------------------------------
// Payload parsing

export interface KapsoInboundMessage {
  /** Kapso/WhatsApp message id: fills the same `wamid` column as the other transports (idempotency only). */
  messageId: string
  /** Digits-only sender number (no "+"), already normalized. */
  waId: string
  /** Text body; null for any non-text message (the core replies REPLY_NO_TEXT to linked numbers). */
  body: string | null
  /** Top-level phone_number_id of the Kapso-connected WhatsApp number; where the reply is sent from. */
  phoneNumberId: string
}

export type KapsoParseResult =
  | { kind: 'message'; message: KapsoInboundMessage }
  /** Inbound message but no usable phone number (WhatsApp sometimes sends only a BSUID). */
  | { kind: 'no_phone' }
  | { kind: 'ignored' }

/** Keeps digits only: "+1 (631) 555-1181" / "16315551181" -> "16315551181". */
export function normalizeWhatsAppNumber(value: string): string {
  return value.replace(/\D/g, '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function phoneFrom(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    const text = str(candidate) ?? (typeof candidate === 'number' ? String(candidate) : null)
    if (!text) continue
    const digits = normalizeWhatsAppNumber(text)
    // E.164 allows up to 15 digits; anything shorter than 7 is not a phone number (e.g. a BSUID fragment).
    if (digits.length >= 7 && digits.length <= 15) return digits
  }
  return null
}

/** Parses ONE event object (a direct body, or one item of a batch). Never throws. */
export function parseKapsoEvent(event: unknown): KapsoParseResult {
  if (!isRecord(event)) return { kind: 'ignored' }
  const message = event.message
  if (!isRecord(message)) return { kind: 'ignored' }
  const kapso = isRecord(message.kapso) ? message.kapso : null
  const direction = kapso ? str(kapso.direction) : null
  // Only inbound messages. A missing direction is tolerated (the event name already says "received").
  if (direction !== null && direction !== 'inbound') return { kind: 'ignored' }

  const messageId = str(message.id)
  const phoneNumberId = str(event.phone_number_id)
  if (!messageId || !phoneNumberId) return { kind: 'ignored' }

  const conversation = isRecord(event.conversation) ? event.conversation : null
  const waId = phoneFrom(message.from, conversation?.phone_number)
  if (!waId) return { kind: 'no_phone' }

  const text = isRecord(message.text) ? str(message.text.body) : null
  const body = message.type === 'text' ? text : null
  return { kind: 'message', message: { messageId, waId, body, phoneNumberId } }
}

export interface KapsoPayload {
  results: KapsoParseResult[]
}

/**
 * Parses a whole webhook body. Direct event -> one result; `{ batch: true, data: [...] }` -> one per item.
 * `eventName` is the X-Webhook-Event header; a present, different event is ignored wholesale. In a batch the
 * header may not be the single event name, so it is only enforced when it is not a batch envelope.
 */
export function parseKapsoPayload(rawBody: string, eventName: string | null): KapsoPayload | null {
  let json: unknown
  try {
    json = JSON.parse(rawBody)
  } catch {
    return null
  }
  if (!isRecord(json)) return null
  if (json.batch === true && Array.isArray(json.data)) {
    if (eventName && eventName !== KAPSO_RECEIVED_EVENT && !eventName.includes('batch')) return { results: [] }
    return { results: json.data.map(parseKapsoEvent) }
  }
  if (eventName && eventName !== KAPSO_RECEIVED_EVENT) return { results: [{ kind: 'ignored' }] }
  return { results: [parseKapsoEvent(json)] }
}

// ---------------------------------------------------------------------------------------------------------
// Sending a reply (Kapso's Meta-compatible proxy)

export function kapsoMessagesUrl(phoneNumberId: string): string {
  return `https://api.kapso.ai/meta/whatsapp/v24.0/${encodeURIComponent(phoneNumberId)}/messages`
}

export function buildKapsoSendBody(toWaId: string, text: string): {
  messaging_product: 'whatsapp'
  to: string
  type: 'text'
  text: { body: string }
} {
  return { messaging_product: 'whatsapp', to: normalizeWhatsAppNumber(toWaId), type: 'text', text: { body: text } }
}
