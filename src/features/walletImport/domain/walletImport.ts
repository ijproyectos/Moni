import { toUserMessage } from '@/shared/lib/errors'
import { toCents, type Cents } from '@/shared/lib/money'

/** Configuración › Apple Pay (Atajos de iOS). */
export const WALLET_IMPORT_PATH = '/perfil/configuracion/apple-pay'

/** Shown to a person without Plus whose Shortcut token still works. */
export const LAPSED_TOKEN_NOTICE = 'Tu código sigue activo aunque ya no tengas Plus; desactivalo si no lo usás.'

/** What the server says about the Apple Pay (iOS Shortcuts) import. The token itself is never part of it. */
export interface WalletImportStatus {
  enabled: boolean
  /** Whether the person has Moni Plus now. The status is readable without Plus so a lapsed token can still be revoked. */
  plus: boolean
  createdAt: string | null
  lastUsedAt: string | null
  defaultAccountId: string | null
  imported30d: number
}

export type WalletImportOutcome = 'posted' | 'duplicate' | 'skipped_mp' | 'rejected'

export interface WalletImport {
  id: string
  transactionId: string | null
  cents: Cents | null
  merchant: string | null
  card: string | null
  outcome: WalletImportOutcome
  reason: string | null
  receivedAt: string
}

const OUTCOMES: readonly WalletImportOutcome[] = ['posted', 'duplicate', 'skipped_mp', 'rejected']

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

export function parseWalletStatus(raw: unknown): WalletImportStatus {
  const row = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const imported = Number(row.imported_30d)
  return {
    enabled: row.enabled === true,
    plus: row.plus === true,
    createdAt: str(row.created_at),
    lastUsedAt: str(row.last_used_at),
    defaultAccountId: str(row.default_account_id),
    imported30d: Number.isFinite(imported) && imported > 0 ? Math.trunc(imported) : 0,
  }
}

function amountToCents(value: unknown): Cents | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  try {
    return toCents(value)
  } catch {
    return null
  }
}

/** Keeps only well-formed rows: an unknown outcome (a newer server) is dropped rather than mislabelled. */
export function parseWalletImports(rows: unknown): WalletImport[] {
  if (!Array.isArray(rows)) return []
  return rows.flatMap((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return []
    const row = raw as Record<string, unknown>
    const id = str(row.id)
    const receivedAt = str(row.received_at)
    const outcome = OUTCOMES.find((o) => o === row.outcome)
    if (!id || !receivedAt || !outcome) return []
    return [
      {
        id,
        transactionId: str(row.transaction_id),
        cents: amountToCents(row.amount),
        merchant: str(row.merchant),
        card: str(row.card),
        outcome,
        reason: str(row.reason),
        receivedAt,
      },
    ]
  })
}

/** Short Spanish label for each outcome of a received payment. */
export function outcomeLabel(item: Pick<WalletImport, 'outcome' | 'reason'>): string {
  // The card belongs to the linked Mercado Pago account: its own import brings the payment.
  if (item.reason === 'mp_card') return 'Lo trae Mercado Pago'
  switch (item.outcome) {
    case 'posted':
      return 'Registrado'
    case 'duplicate':
      return 'Repetido'
    case 'skipped_mp':
      return 'Ya estaba por Mercado Pago'
    case 'rejected':
      return item.reason ? `Rechazado: ${item.reason}` : 'Rechazado'
  }
}

/** Where a registered payment opens its movement. */
export function movementPath(transactionId: string): string {
  return `/actividad?mov=${encodeURIComponent(transactionId)}`
}

/**
 * The production site. netlify.toml proxies `${PRODUCTION_APP_ORIGIN}/pay` to the wallet-ingest Edge Function, so the
 * Shortcut can use this short, memorable address. Only the production origin has that guarantee: any other origin
 * (dev server, a Netlify deploy preview that disappears) must show the permanent direct URL instead.
 */
export const PRODUCTION_APP_ORIGIN = 'https://ij-moni.netlify.app'
export const WALLET_SHORT_PATH = '/pay'

/**
 * The address the Shortcut posts to. On the production site it is the short proxy path; anywhere else it is the Edge
 * Function itself, built from the project URL (no trailing slash duplication).
 */
export function walletIngestUrl(supabaseUrl: string, appOrigin = ''): string {
  if (appOrigin.replace(/\/+$/, '') === PRODUCTION_APP_ORIGIN) return `${PRODUCTION_APP_ORIGIN}${WALLET_SHORT_PATH}`
  return `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/wallet-ingest`
}

const AR_TZ = 'America/Argentina/Buenos_Aires'

/** "08/12/2026 14:05" in Argentina time, or null when there is no (readable) date. */
export function formatWalletDate(iso: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('es-AR', {
    timeZone: AR_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => (parts.find((p) => p.type === type)?.value ?? '').padStart(2, '0')
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`
}

const WALLET_MESSAGES: Record<string, string> = {
  plus_required: 'Importar pagos de Apple Pay es parte de Moni Plus.',
  wallet_not_enabled: 'Primero activá Apple Pay en Moni.',
  account_not_found: 'Esa cuenta ya no existe. Elegí otra.',
  account_archived: 'Esa cuenta está archivada. Elegí otra.',
}

/** Spanish message for the wallet RPC errors; anything else goes through the app-wide mapping. */
export function walletErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { message } = error as { message?: unknown }
    if (typeof message === 'string') {
      const code = Object.keys(WALLET_MESSAGES).find((key) => message.includes(key))
      if (code) return WALLET_MESSAGES[code] ?? toUserMessage(error)
    }
  }
  return toUserMessage(error)
}
