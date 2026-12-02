// Supabase Edge Function (Deno): keeps public.subscription_reference_prices current. Cron-triggered (see
// supabase/migrations/20261222000000_subscription_price_refresh.sql: days 1 and 16, 07:00 UTC); the owner can also
// run it by hand with curl. Thin wiring only: every decision lives in lib.ts (unit-tested under Vitest) and every
// tunable in config.ts.
//
// Security model (same pattern as generate-insight-push, with its OWN secret):
//   * verify_jwt = false (supabase/config.toml): the caller is pg_cron (via pg_net) or the owner with curl.
//   * The `x-moni-price-refresh-secret` header is compared in constant time against the Edge secrets
//     PRICE_REFRESH_CRON_SECRET (pg_cron) or PRICE_REFRESH_ADMIN_SECRET (owner) BEFORE any other work. Any failure
//     answers 401 with no detail.
//   * The body is exactly `{ "job": "refresh_prices" }`.
//   * The only pages fetched are the https URLs stored in public.subscription_price_sources (admin-managed), with an
//     SSRF guard, a timeout, a size cap and a same-registrable-domain redirect rule (lib.ts).
//   * The Anthropic call is a plain fetch (no SDK). The key lives only in ANTHROPIC_API_KEY. Page content is never
//     stored or logged; only short reason codes and token counts are.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { callAnthropic, jsonResponse, readBodyCapped } from '../_shared/http.ts'
import { priceRefreshConfig } from './config.ts'
import {
  ANTHROPIC_URL,
  ANTHROPIC_VERSION,
  fetchPageText,
  parseRefreshJob,
  resolveModel,
  runRefresh,
  verifySecret,
  type Currency,
  type RefreshDeps,
} from './lib.ts'

const MAX_BODY_BYTES = 256
const LOG = 'refresh-subscription-prices'

type ServiceClient = ReturnType<typeof createClient>

function buildDeps(admin: ServiceClient, anthropicKey: string, trigger: 'cron' | 'manual'): RefreshDeps {
  const cfg = priceRefreshConfig
  return {
    nowMs: () => Date.now(),
    loadSources: async () => {
      const { data, error } = await admin
        .from('subscription_price_sources')
        .select('service_id, source_url, expected_currency')
        .eq('enabled', true)
        .order('service_id')
      if (error) return null
      return (data as Array<{ service_id: string; source_url: string; expected_currency: Currency }>).map((row) => ({
        serviceId: row.service_id,
        sourceUrl: row.source_url,
        expectedCurrency: row.expected_currency,
      }))
    },
    loadPrices: async (serviceId) => {
      const { data, error } = await admin
        .from('subscription_reference_prices')
        .select('plan, currency, monthly_amount')
        .eq('service_id', serviceId)
      if (error) return null
      return (data as Array<{ plan: string | null; currency: string; monthly_amount: number | null }>).map((row) => ({
        plan: row.plan,
        currency: row.currency,
        monthlyAmount: row.monthly_amount === null ? null : Number(row.monthly_amount),
      }))
    },
    startRun: async () => {
      const { data, error } = await admin.rpc('job_start_price_run', { p_trigger: trigger })
      return error ? null : (data as string)
    },
    fetchPageText: (sourceUrl) => fetchPageText(sourceUrl, cfg, fetch),
    callModel: (body) =>
      callAnthropic(ANTHROPIC_URL, ANTHROPIC_VERSION, anthropicKey, body, cfg.modelCallTimeoutMs, LOG),
    applyPrice: async (args) => {
      const { data, error } = await admin.rpc('job_apply_reference_price', {
        p_run_id: args.runId,
        p_service_id: args.serviceId,
        p_plan: args.plan,
        p_amount: args.amount,
        p_tax_included: args.taxIncluded,
        p_input_tokens: args.usage?.inputTokens ?? null,
        p_output_tokens: args.usage?.outputTokens ?? null,
      })
      if (error) {
        console.error(`${LOG}: apply failed`, error.code ?? 'unknown')
        return null
      }
      return data === 'unchanged' ? 'unchanged' : 'applied'
    },
    holdPrice: async (args) => {
      const { data, error } = await admin.rpc('job_hold_reference_price', {
        p_run_id: args.runId,
        p_service_id: args.serviceId,
        p_plan: args.plan,
        p_amount: args.amount,
        p_change_pct: args.changePct,
        p_input_tokens: args.usage?.inputTokens ?? null,
        p_output_tokens: args.usage?.outputTokens ?? null,
      })
      if (error) {
        console.error(`${LOG}: hold failed`, error.code ?? 'unknown')
        return false
      }
      return data === true
    },
    recordFailure: async (args) => {
      const { error } = await admin.rpc('job_record_price_failure', {
        p_run_id: args.runId,
        p_service_id: args.serviceId,
        p_plan: args.plan,
        p_status: args.status,
        p_reason: args.reason,
        p_input_tokens: args.usage?.inputTokens ?? null,
        p_output_tokens: args.usage?.outputTokens ?? null,
      })
      if (error) console.error(`${LOG}: could not record a failure`, error.code ?? 'unknown')
    },
    recordSourceResult: async (serviceId, ok, status) => {
      const { data, error } = await admin.rpc('job_record_source_result', {
        p_service_id: serviceId,
        p_ok: ok,
        p_status: status,
      })
      return error ? 0 : Number(data ?? 0)
    },
    finishRun: async (summary) => {
      if (summary.runId === null) return
      const { error } = await admin.rpc('job_finish_price_run', {
        p_run_id: summary.runId,
        p_status: summary.status,
        p_sources_total: summary.sourcesTotal,
        p_applied: summary.applied,
        p_unchanged: summary.unchanged,
        p_held: summary.held,
        p_failed: summary.failed,
        p_input_tokens: summary.inputTokens,
        p_output_tokens: summary.outputTokens,
      })
      if (error) console.error(`${LOG}: could not finish the run log`, error.code ?? 'unknown')
    },
  }
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' }, null)

  const header = req.headers.get('x-moni-price-refresh-secret')
  const [isCron, isOwner] = await Promise.all([
    verifySecret(header, Deno.env.get('PRICE_REFRESH_CRON_SECRET')),
    verifySecret(header, Deno.env.get('PRICE_REFRESH_ADMIN_SECRET')),
  ])
  if (!isCron && !isOwner) return jsonResponse(401, { error: 'unauthorized' }, null)

  const raw = await readBodyCapped(req, MAX_BODY_BYTES)
  if (raw === null) return jsonResponse(413, { error: 'invalid_request' }, null)
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return jsonResponse(400, { error: 'invalid_request' }, null)
  }
  const job = parseRefreshJob(json)
  if (!job.ok) return jsonResponse(400, { error: 'invalid_request', reason: job.reason }, null)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!supabaseUrl || !serviceKey || !anthropicKey) {
    console.error(`${LOG}: missing environment configuration`)
    return jsonResponse(500, { error: 'server_misconfigured' }, null)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const deps = buildDeps(admin, anthropicKey, isCron ? 'cron' : 'manual')

  try {
    const summary = await runRefresh(deps, priceRefreshConfig, resolveModel(Deno.env.get('PRICE_REFRESH_MODEL')))
    if (summary.alerts.held.length > 0 || summary.alerts.unreadable.length > 0) {
      // No admin push mechanism exists in this project: the admin page (Precios) is where this is surfaced.
      console.error(
        `${LOG}: needs attention: ${summary.alerts.held.length} held change(s), ${summary.alerts.unreadable.length} unreadable source(s)`,
      )
    }
    return jsonResponse(200, summary, null)
  } catch {
    console.error(`${LOG}: the run failed`)
    return jsonResponse(500, { error: 'internal_error' }, null)
  }
}

Deno.serve(async (req) => {
  try {
    return await handle(req)
  } catch {
    console.error(`${LOG}: unexpected error`)
    return jsonResponse(500, { error: 'internal_error' }, null)
  }
})
