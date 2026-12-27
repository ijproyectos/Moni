import { toCents, type Cents } from '@/shared/lib/money'

/** What the person can do with an Apple Pay payment that had no account. Mirrors resolve_wallet_pending_payment(). */
export type WalletPendingAction = 'create_account' | 'use_account' | 'dismiss'

/** The answer sent to the server: "use_account" always carries the chosen account. */
export type WalletPendingResolution =
  | { action: 'create_account' }
  | { action: 'use_account'; accountId: string }
  | { action: 'dismiss' }

/**
 * An Apple Pay payment kept as pending because no account matched the card (and no default was chosen). Mirrors a row of
 * list_wallet_pending_payments().
 */
export interface WalletPendingPayment {
  id: string
  amountCents: Cents
  merchant: string
  /** Name of the card as Apple Pay reported it; null when the payment came without one. */
  card: string | null
  receivedAt: string
}

/** Keeps only well-formed rows: anything unexpected (a newer server, a zero amount) is dropped, never guessed. */
export function parseWalletPendingPayments(rows: unknown): WalletPendingPayment[] {
  if (!Array.isArray(rows)) return []
  return rows.flatMap((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return []
    const row = raw as Record<string, unknown>
    const id = typeof row.id === 'string' && row.id !== '' ? row.id : null
    const merchant = typeof row.merchant === 'string' && row.merchant !== '' ? row.merchant : null
    const receivedAt = typeof row.received_at === 'string' && row.received_at !== '' ? row.received_at : null
    const card = typeof row.card === 'string' && row.card.trim() !== '' ? row.card.trim() : null
    if (!id || !merchant || !receivedAt) return []
    if (typeof row.amount !== 'number' && typeof row.amount !== 'string') return []
    let amountCents: Cents
    try {
      amountCents = toCents(row.amount)
    } catch {
      return []
    }
    if (amountCents <= 0) return []
    return [{ id, amountCents, merchant, card, receivedAt }]
  })
}
