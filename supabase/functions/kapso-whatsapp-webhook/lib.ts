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
  /** What the message is. 'other' (stickers, documents, ...) and media without an id fall through to REPLY_NO_TEXT. */
  kind: KapsoMessageKind
  /** Present only for kind 'audio' | 'image'. Never carries the file itself, only what is needed to fetch it. */
  media?: KapsoInboundMedia
  /** Top-level phone_number_id of the Kapso-connected WhatsApp number; where the reply is sent from. */
  phoneNumberId: string
}

export type KapsoMessageKind = 'text' | 'audio' | 'image' | 'other'

export interface KapsoInboundMedia {
  mediaId: string
  mimeType: string | null
  /** Size announced by Kapso (media_data.byte_size); null when absent. Checked BEFORE downloading. */
  byteSize: number | null
  /** Image caption, when the sender wrote one. */
  caption: string | null
  /** Kapso's transcript of a voice note; null when absent or empty (it may not be filled yet). */
  transcript: string | null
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
  if (message.type === 'text') {
    return { kind: 'message', message: { messageId, waId, body, kind: 'text', phoneNumberId } }
  }
  const media = parseMedia(message, kapso)
  if (media) {
    return { kind: 'message', message: { messageId, waId, body: null, kind: media.kind, media: media.media, phoneNumberId } }
  }
  return { kind: 'message', message: { messageId, waId, body: null, kind: 'other', phoneNumberId } }
}

/** Defensive: every field is optional on the wire, so nothing here assumes it exists. */
function parseMedia(
  message: Record<string, unknown>,
  kapso: Record<string, unknown> | null,
): { kind: 'audio' | 'image'; media: KapsoInboundMedia } | null {
  const kind = message.type === 'audio' ? 'audio' : message.type === 'image' ? 'image' : null
  if (!kind) return null
  const part = isRecord(message[kind]) ? message[kind] : null
  const mediaId = part ? str(part.id) : null
  if (!mediaId) return null
  const mediaData = kapso && isRecord(kapso.media_data) ? kapso.media_data : null
  const rawSize = mediaData?.byte_size
  const byteSize = typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : null
  const transcriptRecord = kapso && isRecord(kapso.transcript) ? kapso.transcript : null
  return {
    kind,
    media: {
      mediaId,
      mimeType: (mediaData ? str(mediaData.content_type) : null) ?? (part ? str(part.mime_type) : null),
      byteSize,
      caption: kind === 'image' && part ? str(part.caption) : null,
      transcript: kind === 'audio' && transcriptRecord ? str(transcriptRecord.text)?.trim() || null : null,
    },
  }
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

// ---------------------------------------------------------------------------------------------------------
// Media download (Kapso's Meta-compatible proxy). Nothing is stored: bytes live in memory for one message.

const KAPSO_API_HOST = 'api.kapso.ai'
const MEDIA_STEP_TIMEOUT_MS = 8_000

export type MediaFetchResult =
  | { ok: true; bytes: Uint8Array; mimeType: string | null }
  | { ok: false; reason: 'too_large' | 'failed' }

export function kapsoMediaInfoUrl(mediaId: string, phoneNumberId: string): string {
  return `https://api.kapso.ai/meta/whatsapp/v24.0/${encodeURIComponent(mediaId)}?phone_number_id=${encodeURIComponent(phoneNumberId)}`
}

/** Picks the temporary download URL (they expire in minutes) and the announced size out of the media-info JSON. */
export function parseMediaInfo(json: unknown): { url: string; mimeType: string | null; fileSize: number | null } | null {
  if (!isRecord(json)) return null
  const url = str(json.url) ?? str(json.download_url)
  if (!url) return null
  const size = typeof json.file_size === 'number' ? json.file_size : Number(json.file_size)
  return {
    url,
    mimeType: str(json.mime_type),
    fileSize: Number.isFinite(size) && size >= 0 ? size : null,
  }
}

/** Reads a response body up to `maxBytes`, cancelling the stream as soon as it is exceeded. Null when over the cap. */
export async function readStreamCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel()
    return null
  }
  if (!response.body) return new Uint8Array(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function timedFetch(fetchFn: typeof fetch, url: string, headers: Record<string, string>): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MEDIA_STEP_TIMEOUT_MS)
  try {
    return await fetchFn(url, { headers, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Two steps: (1) media-info with X-API-Key, (2) GET of the temporary URL WITHOUT the key (docs say the token in the
 * URL is enough). If that GET answers 401/403 and the host is Kapso's own, it is retried once with the key.
 * Never logs or returns anything but the result class.
 */
export async function downloadKapsoMedia(
  params: { apiKey: string; mediaId: string; phoneNumberId: string; maxBytes: number },
  fetchFn: typeof fetch = fetch,
): Promise<MediaFetchResult> {
  try {
    const infoResponse = await timedFetch(fetchFn, kapsoMediaInfoUrl(params.mediaId, params.phoneNumberId), {
      'X-API-Key': params.apiKey,
    })
    if (!infoResponse.ok) return { ok: false, reason: 'failed' }
    const info = parseMediaInfo(await infoResponse.json())
    if (!info) return { ok: false, reason: 'failed' }
    if (info.fileSize !== null && info.fileSize > params.maxBytes) return { ok: false, reason: 'too_large' }

    let target: URL
    try {
      target = new URL(info.url)
    } catch {
      return { ok: false, reason: 'failed' }
    }
    if (target.protocol !== 'https:') return { ok: false, reason: 'failed' }

    let response = await timedFetch(fetchFn, target.toString(), {})
    if ((response.status === 401 || response.status === 403) && target.hostname === KAPSO_API_HOST) {
      await response.body?.cancel()
      response = await timedFetch(fetchFn, target.toString(), { 'X-API-Key': params.apiKey })
    }
    if (!response.ok) return { ok: false, reason: 'failed' }
    const bytes = await readStreamCapped(response, params.maxBytes)
    if (bytes === null) return { ok: false, reason: 'too_large' }
    return { ok: true, bytes, mimeType: response.headers.get('content-type') ?? info.mimeType }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
