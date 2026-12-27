import { assertOnline } from '@/shared/lib/offline'
import { getSupabase } from '@/shared/lib/supabase'
import {
  parseWalletPendingPayments,
  type WalletPendingPayment,
  type WalletPendingResolution,
} from '../domain/walletPendingPayment'

/** PostgREST / Postgres answer these when migration 20270114000000 has not been applied yet. */
function isNotDeployed(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === 'PGRST202' || code === 'PGRST205' || code === '42883' || code === '42P01'
}

/** The person's pending payments, newest first (the server caps the list). Empty when the migration is not deployed yet. */
export async function listWalletPendingPayments(): Promise<WalletPendingPayment[]> {
  const { data, error } = await getSupabase().rpc('list_wallet_pending_payments')
  if (error) {
    if (isNotDeployed(error)) return []
    throw error
  }
  return parseWalletPendingPayments(data)
}

/**
 * Answers one pending payment: create an account named after the card and post it, post it on a chosen account, or dismiss it.
 * Idempotent on the server: answering twice never creates a second movement or account.
 */
export async function resolveWalletPendingPayment(id: string, resolution: WalletPendingResolution): Promise<void> {
  assertOnline()
  const args =
    resolution.action === 'use_account'
      ? { p_id: id, p_action: resolution.action, p_account_id: resolution.accountId }
      : { p_id: id, p_action: resolution.action }
  const { error } = await getSupabase().rpc('resolve_wallet_pending_payment', args)
  if (error) throw error
}
