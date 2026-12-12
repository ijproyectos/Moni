// Supabase Edge Function (Deno): stores the day's dolar tarjeta rate in public.fx_rates_daily so subscriptions billed in
// US dollars can be charged at that day's rate. Cron-triggered (see supabase/migrations/20270105000000_usd_subscriptions.sql:
// 11:30, 13:30 and 15:30 UTC); the owner can also run it by hand with curl. Thin wiring only: the logic lives in
// _shared/dollarCardRate.ts (unit-tested under Vitest).
//
// Security model (same pattern as refresh-subscription-prices, with its OWN secret):
//   * verify_jwt = false (supabase/config.toml): the caller is pg_cron (via pg_net) or the owner with curl.
//   * The `x-moni-dollar-rate-secret` header is compared in constant time against the Edge secrets
//     DOLLAR_RATE_CRON_SECRET (pg_cron) or DOLLAR_RATE_ADMIN_SECRET (owner) BEFORE any other work. Any failure
//     answers 401 with no detail.
//   * The body is exactly `{ "job": "refresh_dollar_rate" }`. The only URL fetched is the fixed dolarapi.com endpoint.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { jsonResponse, readBodyCapped } from '../_shared/http.ts'
import { parseRateJob, runRateRefresh } from '../_shared/dollarCardRate.ts'
import { verifyAnySecret } from '../refresh-subscription-prices/lib.ts'

const MAX_BODY_BYTES = 256
const LOG = 'refresh-dollar-card-rate'

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' }, null)

  const header = req.headers.get('x-moni-dollar-rate-secret')
  const allowed = await verifyAnySecret(header, [
    Deno.env.get('DOLLAR_RATE_CRON_SECRET'),
    Deno.env.get('DOLLAR_RATE_ADMIN_SECRET'),
  ])
  if (!allowed) return jsonResponse(401, { error: 'unauthorized' }, null)

  const raw = await readBodyCapped(req, MAX_BODY_BYTES)
  if (raw === null) return jsonResponse(413, { error: 'invalid_request' }, null)
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return jsonResponse(400, { error: 'invalid_request' }, null)
  }
  const job = parseRateJob(json)
  if (!job.ok) return jsonResponse(400, { error: 'invalid_request', reason: job.reason }, null)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) {
    console.error(`${LOG}: missing environment configuration`)
    return jsonResponse(500, { error: 'server_misconfigured' }, null)
  }
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  const result = await runRateRefresh({
    nowMs: () => Date.now(),
    fetchImpl: fetch,
    hasRateFor: async (day) => {
      const { data, error } = await admin
        .from('fx_rates_daily')
        .select('day')
        .eq('day', day)
        .eq('pair', 'USD_ARS_CARD')
        .limit(1)
      return error ? null : (data?.length ?? 0) > 0
    },
    storeRate: async (day, rate) => {
      const { data, error } = await admin.rpc('job_upsert_dollar_card_rate', {
        p_day: day,
        p_rate: rate,
        p_source: 'dolarapi.com',
      })
      if (error) {
        console.error(`${LOG}: store failed`, error.code ?? 'unknown')
        return null
      }
      return data === 'inserted' ? 'inserted' : 'unchanged'
    },
  })
  if (result.status === 'error') console.error(`${LOG}: ${result.reason}`)
  return jsonResponse(result.status === 'error' ? 502 : 200, result, null)
}

Deno.serve(async (req) => {
  try {
    return await handle(req)
  } catch {
    console.error(`${LOG}: unexpected error`)
    return jsonResponse(500, { error: 'internal_error' }, null)
  }
})
