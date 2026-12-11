import { toUserMessage } from '@/shared/lib/errors'

/** What the server says about the caller's WhatsApp link. Only the last 4 digits of the number ever reach the app. */
export interface WhatsAppStatus {
  linked: boolean
  phoneLast4: string | null
  linkedAt: string | null
}

/** A freshly generated link code. Plain text exists only here, once: keep it in component state, never in a cache. */
export interface WhatsAppLinkCode {
  code: string
  expiresAt: string
}

/** Single-use code lifetime, mirrored from the database (10 minutes) only for copy; the real expiry is `expiresAt`. */
export const LINK_CODE_MINUTES = 10

const asRow = (raw: unknown): Record<string, unknown> | null => {
  const first: unknown = Array.isArray(raw) ? raw[0] : raw
  return typeof first === 'object' && first !== null ? (first as Record<string, unknown>) : null
}

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** Reads the `whatsapp_link_status()` row. Anything unexpected counts as "not linked". */
export function parseWhatsAppStatus(raw: unknown): WhatsAppStatus {
  const row = asRow(raw)
  if (!row || row.linked !== true) return { linked: false, phoneLast4: null, linkedAt: null }
  return { linked: true, phoneLast4: str(row.phone_last4), linkedAt: str(row.linked_at) }
}

/** Reads the `request_whatsapp_link_code()` row; null when the shape is not a usable code. */
export function parseLinkCode(raw: unknown): WhatsAppLinkCode | null {
  const row = asRow(raw)
  const code = str(row?.code)
  const expiresAt = str(row?.expires_at)
  if (!code || !expiresAt || Number.isNaN(Date.parse(expiresAt))) return null
  return { code, expiresAt }
}

/** Moni's WhatsApp number, digits only (country code included, no "+"). Empty when not configured. */
export function whatsappNumber(raw: string | undefined = import.meta.env.VITE_WHATSAPP_NUMBER): string {
  return (raw ?? '').replace(/\D/g, '')
}

/** "+54 9 11 ..." is not guessable per country, so the number is shown as "+<digits>". */
export function formatWhatsappNumber(digits: string): string {
  return digits === '' ? '' : `+${digits}`
}

/** wa.me link that opens the chat with the message already typed. */
export function whatsappLink(digits: string, code: string): string {
  return `https://wa.me/${digits}?text=${encodeURIComponent(`VINCULAR ${code}`)}`
}

/** Whole seconds left until `expiresAt` (never negative). */
export function secondsLeft(expiresAt: string, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000))
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

const MESSAGES: Record<string, string> = {
  plus_required: 'Cargar gastos por WhatsApp es parte de Moni Plus.',
  already_linked: 'Ya tenés un número vinculado. Desvinculalo para generar un código nuevo.',
  code_unavailable: 'No pudimos generar el código. Probá de nuevo.',
}

/** Spanish message for the WhatsApp RPC errors; anything else goes through the app-wide mapping. */
export function whatsappErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { message } = error as { message?: unknown }
    if (typeof message === 'string') {
      const code = Object.keys(MESSAGES).find((key) => message.includes(key))
      if (code) return MESSAGES[code] ?? toUserMessage(error)
    }
  }
  return toUserMessage(error)
}
