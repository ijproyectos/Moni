import { assertOnline } from '@/shared/lib/offline'
import { getSupabase } from '@/shared/lib/supabase'
import {
  parseWalletImports,
  parseWalletStatus,
  type WalletImport,
  type WalletImportStatus,
} from '../domain/walletImport'

type Result = { data: unknown; error: unknown }

/**
 * Narrow view of the client for the wallet RPCs and table, which are not in the generated database types yet.
 * Methods are always called on the client itself so `this` stays bound.
 */
interface WalletClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<Result>
  from(table: 'wallet_imports'): {
    select(columns: string): {
      order(column: string, options: { ascending: boolean }): { limit(count: number): PromiseLike<Result> }
    }
  }
}

const client = () => getSupabase() as unknown as WalletClient

export const RECENT_IMPORTS_LIMIT = 10

export async function getWalletStatus(): Promise<WalletImportStatus> {
  const { data, error } = await client().rpc('get_wallet_import_status')
  if (error) throw error
  return parseWalletStatus(data)
}

/**
 * Creates (or rotates) the Shortcut token and returns it in plain text. The server keeps only a hash: this is the one
 * and only time it can be read. Callers must keep it in component state only (never a query, storage or a log).
 */
export async function createWalletToken(): Promise<string> {
  assertOnline()
  const { data, error } = await client().rpc('create_wallet_token')
  if (error) throw error
  if (typeof data !== 'string' || data === '') throw new Error('wallet_token_missing')
  return data
}

export async function revokeWalletToken(): Promise<void> {
  assertOnline()
  const { error } = await client().rpc('revoke_wallet_token')
  if (error) throw error
}

export async function setWalletDefaultAccount(accountId: string | null): Promise<void> {
  assertOnline()
  const { error } = await client().rpc('set_wallet_default_account', { p_account_id: accountId })
  if (error) throw error
}

export async function listRecentWalletImports(): Promise<WalletImport[]> {
  const { data, error } = await client()
    .from('wallet_imports')
    .select('id, transaction_id, amount, merchant, card, outcome, reason, received_at')
    .order('received_at', { ascending: false })
    .limit(RECENT_IMPORTS_LIMIT)
  if (error) throw error
  return parseWalletImports(data)
}
