import { assertOnline } from '@/shared/lib/offline'
import { getSupabase } from '@/shared/lib/supabase'
import { parseWalletFxChoices, type WalletFxChoice, type WalletFxDecision } from '../domain/walletFxChoice'

/** At most this many pending prompts are shown at once (newest first). */
export const PENDING_FX_LIMIT = 5

/** PostgREST / Postgres answer these when migration 20270112000000 has not been applied yet. */
function isNotDeployed(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === 'PGRST205' || code === 'PGRST202' || code === '42P01'
}

/** The person's pending choices (RLS: own rows). Empty when the table is not deployed yet, so Inicio shows nothing. */
export async function listPendingWalletFxChoices(): Promise<WalletFxChoice[]> {
  const { data, error } = await getSupabase()
    .from('wallet_fx_choices')
    .select(
      'id, transaction_id, merchant, original_currency, original_amount, usd_amount, fx_rate_ars_per_usd, ars_amount, status, created_at',
    )
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(PENDING_FX_LIMIT)
  if (error) {
    if (isNotDeployed(error)) return []
    throw error
  }
  return parseWalletFxChoices(data)
}

/** "Dejar en pesos" only resolves; "Pasar a dólares" also annotates the movement in USD. Idempotent on the server. */
export async function resolveWalletFxChoice(choiceId: string, choice: WalletFxDecision): Promise<void> {
  assertOnline()
  const { error } = await getSupabase().rpc('resolve_wallet_fx_choice', { p_choice_id: choiceId, p_choice: choice })
  if (error) throw error
}
