// Pure logic of the wallet-ingest Edge Function (web-standard APIs only, so Vitest runs it from Node).
//
// An iOS Shortcuts personal automation ("Transacción" trigger) POSTs the Apple Pay purchase here:
//   POST /functions/v1/wallet-ingest
//   x-moni-wallet-token: <token shown once by create_wallet_token()>
//   Content-Type: application/json
//   { "amount": "$ 1.234,56", "merchant": "Café Martínez", "card": "Visa Galicia", "name": "..." }
// and shows the returned `message` as a notification. The token is hashed (sha256 hex) here and only the hash reaches
// the database; the token is never logged or echoed.

import { readBodyCapped } from '../_shared/http.ts'

export const MAX_BODY_BYTES = 4 * 1024
export const TOKEN_HEADER = 'x-moni-wallet-token'
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/
const MAX_TEXT = 80
const MAX_AMOUNT = 1_000_000_000

// ---------------------------------------------------------------------------------------------------------------------
// Amount

export type AmountResult =
  | { ok: true; amount: number }
  | { ok: false; reason: 'missing_data' | 'unsupported_currency' }

const FOREIGN_CURRENCY = /(U\$S|U\$D|US\$|USD|EUR|€|£|BRL|(?<!A)R\$)/i
const SPACES = /[\s\u00A0\u2000-\u200B\u202F\u205F\u3000\uFEFF]+/g

function finish(value: number): AmountResult {
  if (!Number.isFinite(value) || value <= 0 || value >= MAX_AMOUNT) return { ok: false, reason: 'missing_data' }
  const rounded = Math.round(value * 100) / 100
  if (rounded <= 0) return { ok: false, reason: 'missing_data' }
  return { ok: true, amount: rounded }
}

/** Integer part with optional thousands separator `sep`: either plain digits or 1-3 digits then groups of exactly 3. */
function parseIntegerPart(text: string, sep: '.' | ','): string | null {
  if (/^\d+$/.test(text)) return text
  const grouped = new RegExp(`^[1-9]\\d{0,2}(\\${sep}\\d{3})+$`)
  return grouped.test(text) ? text.split(sep).join('') : null
}

/**
 * Parses what Shortcuts sends as the amount. Argentine-first heuristics:
 *   - both '.' and ',' present: the LAST one is the decimal separator, the other groups thousands;
 *   - only ',': one ',' followed by 1-2 digits is decimal; groups of exactly 3 digits are thousands ("1,234", "1,234,567");
 *   - only '.': one '.' followed by exactly 3 digits is thousands ("1.234"); several '.' are thousands; otherwise decimal;
 *   - at most 2 decimals; negative, zero and >= 1e9 are rejected;
 *   - an explicit foreign currency (USD, US$, U$S, EUR, €, ...) or any other letter / currency symbol left after removing
 *     "$", "AR$", "ARS", "AR" is rejected as unsupported_currency (fail closed).
 */
export function parseAmount(raw: unknown): AmountResult {
  if (typeof raw === 'number') return finish(raw)
  if (typeof raw !== 'string') return { ok: false, reason: 'missing_data' }

  let text = raw.replace(SPACES, '')
  if (text === '') return { ok: false, reason: 'missing_data' }
  if (FOREIGN_CURRENCY.test(text)) return { ok: false, reason: 'unsupported_currency' }

  text = text.replace(/^(ARS|AR\$|AR|\$)/i, '').replace(/(ARS|\$)$/i, '').replace(/^(ARS|AR\$|AR|\$)/i, '')
  // Fail closed: any other letter or currency symbol left is an unknown currency marker.
  if (/[\p{L}\p{Sc}]/u.test(text)) return { ok: false, reason: 'unsupported_currency' }
  if (!/^[\d.,]+$/.test(text)) return { ok: false, reason: 'missing_data' }

  const lastDot = text.lastIndexOf('.')
  const lastComma = text.lastIndexOf(',')
  let integer: string
  let decimals = ''

  if (lastDot >= 0 && lastComma >= 0) {
    const decimalSep = lastDot > lastComma ? '.' : ','
    const thousandsSep = decimalSep === '.' ? ',' : '.'
    const at = text.lastIndexOf(decimalSep)
    const intPart = text.slice(0, at)
    decimals = text.slice(at + 1)
    if (intPart.includes(decimalSep)) return { ok: false, reason: 'missing_data' }
    const parsed = parseIntegerPart(intPart, thousandsSep)
    if (parsed === null) return { ok: false, reason: 'missing_data' }
    integer = parsed
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sep = lastComma >= 0 ? ',' : '.'
    const parts = text.split(sep)
    if (parts.length === 2 && parts[1].length !== 3) {
      // A single separator not followed by exactly 3 digits: decimal.
      integer = parts[0]
      decimals = parts[1]
      if (!/^\d+$/.test(integer)) return { ok: false, reason: 'missing_data' }
    } else {
      const parsed = parseIntegerPart(text, sep)
      if (parsed === null) return { ok: false, reason: 'missing_data' }
      integer = parsed
    }
  } else {
    integer = text
  }

  if (!/^\d{0,2}$/.test(decimals) || !/^\d+$/.test(integer)) return { ok: false, reason: 'missing_data' }
  return finish(Number(`${integer}.${decimals || '0'}`))
}

// ---------------------------------------------------------------------------------------------------------------------
// Text

// C0/C1 controls, zero-width and bidi overrides.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g

/** Strings (or finite numbers) only; control characters removed, whitespace collapsed, trimmed, max 80 characters. */
export function sanitizeText(raw: unknown): string {
  let text: string
  if (typeof raw === 'string') text = raw
  else if (typeof raw === 'number' && Number.isFinite(raw)) text = String(raw)
  else return ''
  const cleaned = text.replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(cleaned).slice(0, MAX_TEXT).join('').trim()
}

// ---------------------------------------------------------------------------------------------------------------------
// Token

export function isWellFormedToken(token: string): boolean {
  return TOKEN_PATTERN.test(token)
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------------------------------------------------------------
// Messages

/** $1.234,56 style; cents only when non-zero. */
export function formatArs(amount: number): string {
  const cents = Math.round(amount * 100)
  const whole = Math.floor(cents / 100)
  const rest = cents % 100
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return rest === 0 ? `$${grouped}` : `$${grouped},${String(rest).padStart(2, '0')}`
}

export const MESSAGES = {
  duplicate: 'Ya estaba registrado.',
  skipped_mp: 'Ese pago lo trae la importación de Mercado Pago.',
  invalid_token: 'Código inválido: generá uno nuevo en Moni.',
  missing_token: 'Falta el código de Moni en el atajo: copialo desde Moni.',
  plus_required: 'Importar Apple Pay es parte de Moni Plus.',
  missing_data: 'El pago llegó sin monto o comercio; no lo registré.',
  no_account: 'Elegí la cuenta para Apple Pay en Moni.',
  no_category: 'Creá una categoría de gastos en Moni para registrar este pago.',
  rate_limited: 'Llegaron demasiados pagos seguidos; probá de nuevo en un rato.',
  unsupported_currency: 'Moni registra solo pagos en pesos; este no lo registré.',
  bad_request: 'No pude leer el pago que mandó el atajo.',
  too_large: 'El atajo mandó demasiados datos; no lo registré.',
  method_not_allowed: 'Este enlace solo acepta pagos enviados por el atajo.',
  server_error: 'Moni no pudo registrar el pago. Probá de nuevo más tarde.',
} as const

export function createdMessage(amount: number, merchant: string, accountName: string | null): string {
  const account = accountName ? ` (${accountName})` : ''
  return `Moni registró ${formatArs(amount)} en ${merchant}${account}.`
}

// ---------------------------------------------------------------------------------------------------------------------
// Handler

export interface IngestArgs {
  p_token_hash: string
  p_amount: number
  p_merchant: string
  p_card: string | null
  p_received_at: string
}

export interface IngestDeps {
  ingest(args: IngestArgs): Promise<{ data: unknown; error: { code?: string } | null }>
  now(): Date
  log(label: string): void
  /**
   * Optional best-effort hook, called only when a NEW movement was created (never for duplicates, skips or errors).
   * It must not throw, but the handler swallows any failure anyway: the movement is already saved.
   */
  onCreated?(info: CreatedInfo): Promise<void>
}

export interface CreatedInfo {
  transactionId: string | null
  amount: number
  merchant: string
}

type IngestStatus = 'created' | 'duplicate' | 'skipped_mp' | 'rejected'

function reply(status: number, ok: boolean, message: string, outcome: string): Response {
  return new Response(JSON.stringify({ ok, status: outcome, message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function rejectedMessage(reason: string): string {
  return reason in MESSAGES ? MESSAGES[reason as keyof typeof MESSAGES] : MESSAGES.server_error
}

/**
 * Full request handling with the database call injected. HTTP status: 405 (method), 401 (missing / invalid token),
 * 413 (body over 4 KB), 200 otherwise, so the Shortcut can show `message`. Logs carry outcome labels only.
 */
export async function handleWalletIngest(req: Request, deps: IngestDeps): Promise<Response> {
  if (req.method !== 'POST') return reply(405, false, MESSAGES.method_not_allowed, 'method_not_allowed')

  const token = (req.headers.get(TOKEN_HEADER) ?? '').trim()
  if (token === '') {
    deps.log('wallet-ingest: missing token')
    return reply(401, false, MESSAGES.missing_token, 'rejected')
  }
  if (!isWellFormedToken(token)) {
    deps.log('wallet-ingest: invalid token')
    return reply(401, false, MESSAGES.invalid_token, 'rejected')
  }

  const declared = Number(req.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return reply(413, false, MESSAGES.too_large, 'rejected')
  const raw = await readBodyCapped(req, MAX_BODY_BYTES)
  if (raw === null) return reply(413, false, MESSAGES.too_large, 'rejected')

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    body = null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    deps.log('wallet-ingest: unparseable body')
    return reply(200, false, MESSAGES.bad_request, 'rejected')
  }
  const fields = body as Record<string, unknown>

  const amount = parseAmount(fields.amount)
  if (!amount.ok) {
    deps.log(`wallet-ingest: rejected ${amount.reason}`)
    return reply(200, false, MESSAGES[amount.reason], 'rejected')
  }
  // Shortcuts' "Merchant" can be empty for some passes; the transaction "Name" is the fallback.
  const merchant = sanitizeText(fields.merchant) || sanitizeText(fields.name)
  if (merchant === '') {
    deps.log('wallet-ingest: rejected missing_data')
    return reply(200, false, MESSAGES.missing_data, 'rejected')
  }
  const card = sanitizeText(fields.card)

  const result = await deps.ingest({
    p_token_hash: await sha256Hex(token),
    p_amount: amount.amount,
    p_merchant: merchant,
    p_card: card === '' ? null : card,
    p_received_at: deps.now().toISOString(),
  })
  if (result.error || typeof result.data !== 'object' || result.data === null) {
    deps.log(`wallet-ingest: rpc failed ${result.error?.code ?? 'no_data'}`)
    return reply(200, false, MESSAGES.server_error, 'error')
  }

  const data = result.data as Record<string, unknown>
  const status = data.status as IngestStatus
  deps.log(`wallet-ingest: ${status}${typeof data.reason === 'string' ? ` ${data.reason}` : ''}`)
  switch (status) {
    case 'created': {
      const savedAmount = typeof data.amount === 'number' ? data.amount : Number(data.amount ?? amount.amount)
      const savedMerchant = typeof data.merchant === 'string' && data.merchant !== '' ? data.merchant : merchant
      const accountName = typeof data.account_name === 'string' && data.account_name !== '' ? data.account_name : null
      const shownAmount = Number.isFinite(savedAmount) ? savedAmount : amount.amount
      if (deps.onCreated) {
        try {
          await deps.onCreated({
            transactionId: typeof data.transaction_id === 'string' ? data.transaction_id : null,
            amount: shownAmount,
            merchant: savedMerchant,
          })
        } catch {
          deps.log('wallet-ingest: push hook failed')
        }
      }
      return reply(200, true, createdMessage(shownAmount, savedMerchant, accountName), status)
    }
    case 'duplicate':
      return reply(200, true, MESSAGES.duplicate, status)
    case 'skipped_mp':
      return reply(200, true, MESSAGES.skipped_mp, status)
    case 'rejected': {
      const reason = typeof data.reason === 'string' ? data.reason : 'server_error'
      if (reason === 'invalid_token') return reply(401, false, MESSAGES.invalid_token, status)
      return reply(200, false, rejectedMessage(reason), status)
    }
    default:
      return reply(200, false, MESSAGES.server_error, 'error')
  }
}
