import { formatMoneyDigits, toCents, type Cents } from '@/shared/lib/money'

/** Currencies an Apple Pay purchase can be charged in besides pesos. Mirrors public.wallet_fx_choices. */
export const WALLET_FX_CURRENCIES = ['USD', 'EUR', 'GBP', 'BRL'] as const
export type WalletFxCurrency = (typeof WALLET_FX_CURRENCIES)[number]

export type WalletFxDecision = 'pesos' | 'usd'

/**
 * An Apple Pay purchase charged abroad, already recorded in pesos, waiting for the person to keep it in pesos (default) or
 * annotate it in dollars. Mirrors a pending row of public.wallet_fx_choices.
 */
export interface WalletFxChoice {
  id: string
  transactionId: string
  merchant: string
  currency: WalletFxCurrency
  originalCents: Cents
  usdCents: Cents
  /** ARS per USD used (dólar tarjeta). */
  rate: number
  arsCents: Cents
  createdAt: string
}

/** Same symbols the server writes in the movement note ("Padaria · R$ 42,50"). */
const SYMBOLS: Record<WalletFxCurrency, string> = { USD: 'US$', EUR: '€', GBP: '£', BRL: 'R$' }

/** "R$ 42,50", "€ 12", "US$ 8,50". */
export function formatForeign(currency: WalletFxCurrency, cents: Cents): string {
  return `${SYMBOLS[currency]} ${formatMoneyDigits(cents)}`
}

function cents(value: unknown): Cents | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  try {
    const parsed = toCents(value)
    return parsed > 0 ? parsed : null
  } catch {
    return null
  }
}

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** Keeps only well-formed pending rows: anything unexpected (a newer server, a resolved row) is dropped, never guessed. */
export function parseWalletFxChoices(rows: unknown): WalletFxChoice[] {
  if (!Array.isArray(rows)) return []
  return rows.flatMap((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return []
    const row = raw as Record<string, unknown>
    const id = str(row.id)
    const transactionId = str(row.transaction_id)
    const merchant = str(row.merchant)
    const createdAt = str(row.created_at)
    const currency = WALLET_FX_CURRENCIES.find((c) => c === row.original_currency)
    const originalCents = cents(row.original_amount)
    const usdCents = cents(row.usd_amount)
    const arsCents = cents(row.ars_amount)
    const rate = Number(row.fx_rate_ars_per_usd)
    if (row.status !== 'pending' || !id || !transactionId || !merchant || !createdAt || !currency) return []
    if (originalCents === null || usdCents === null || arsCents === null || !Number.isFinite(rate) || rate <= 0) return []
    return [{ id, transactionId, merchant, currency, originalCents, usdCents, rate, arsCents, createdAt }]
  })
}
