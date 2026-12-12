// Supabase Edge Function (Deno): Apple Wallet / Apple Pay purchases sent by an iOS Shortcuts personal automation.
// See lib.ts for the request/response format and supabase/migrations/20270102000000_wallet_ingest.sql for the database side.
//
// Security model:
//   * verify_jwt = false (supabase/config.toml): the Shortcut has no Supabase session. Authentication is the per-user token in
//     the `x-moni-wallet-token` header; only its sha256 hex reaches public.ingest_wallet_transaction() (service_role only).
//   * The token is never logged or returned. Logs carry outcome labels only (no amounts, merchants, cards or user ids).
//   * No CORS: the caller is the Shortcuts app, not a browser.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { handleWalletIngest, formatArs, MESSAGES } from './lib.ts'
import { buildApplePayPush } from '../_shared/pushUser.ts'
import { createExpensePushNotifier } from '../_shared/pushUserRuntime.ts'

function serverError(): Response {
  return new Response(JSON.stringify({ ok: false, status: 'error', message: MESSAGES.server_error }), {
    status: 500,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

Deno.serve(async (req: Request): Promise<Response> => {
  if (!supabaseUrl || !serviceKey) {
    console.error('wallet-ingest: missing environment configuration')
    return serverError()
  }
  try {
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const notifyPush = createExpensePushNotifier(admin, 'wallet-ingest')
    return await handleWalletIngest(req, {
      ingest: async (args) => {
        const { data, error } = await admin.rpc('ingest_wallet_transaction', args)
        return { data, error: error ? { code: error.code } : null }
      },
      now: () => new Date(),
      log: (label) => console.log(label),
      // Best-effort push for a newly created movement. The RPC does not return the owner, so it is read from the transaction.
      onCreated: notifyPush
        ? async ({ transactionId, amount, merchant }) => {
            if (!transactionId) return
            const { data } = await admin.from('transactions').select('owner_id').eq('id', transactionId).maybeSingle()
            const ownerId = (data as { owner_id?: string } | null)?.owner_id
            if (!ownerId) return
            await notifyPush(ownerId, buildApplePayPush(formatArs(amount), merchant))
          }
        : undefined,
    })
  } catch (error) {
    console.error('wallet-ingest: unexpected error', error instanceof Error ? error.name : 'unknown')
    return serverError()
  }
})
