// Supabase Edge Function (Deno): evaluates the assistant's standing tasks ("encargos") and tells the person on their own when
// something they asked Moni to watch changed. Cron-triggered only (supabase/migrations/20270111000000_assistant_watches.sql,
// registered OFF until the owner enables it). Deterministic: no model call. See docs/AGENTE_ENCARGOS.md.
//
// Security model (same pattern as generate-insight-push, with its OWN endpoint and secret):
//   * verify_jwt = false (supabase/config.toml): the caller is pg_cron (via pg_net) or the owner testing with curl.
//   * The `x-moni-watch-secret` header is compared in constant time against WATCH_EVAL_ADMIN_SECRET (owner) or
//     WATCH_EVAL_CRON_SECRET (pg_cron) BEFORE any database work. Any failure answers 401 with no detail.
//   * The body is exactly `{ "job": "evaluate_watches" }`.
//   * Data access: only the two service-role RPCs assistant_watch_batch / record_assistant_watch_check (no direct table reads).
//   * Delivery: web push through push-send (same secret and shape every other scheduled push uses). No WhatsApp: this repo
//     has no outbound WhatsApp path that respects the 24 h customer-service window (no approved templates), see the doc.
//   * Nothing about a person's finances is logged; only short failure labels.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { jsonResponse, readBodyCapped } from '../_shared/http.ts'
import { parseEvaluateJob, runEvaluation, verifyAnyWatchSecret, type WatchMessage } from './lib.ts'

const LOG = 'evaluate-watches'
const MAX_BODY_BYTES = 256
/** pg_net waits 55 s; finish well before. */
const RUN_BUDGET_MS = 45_000

function rtrimSlash(value: string): string {
  return value.endsWith('/') ? value.slice(0, -1) : value
}

/** Calls push-send exactly the way generate-insight-push does; push-send is not modified. */
async function sendViaPushSend(supabaseUrl: string, pushCronSecret: string, userId: string, message: WatchMessage): Promise<boolean> {
  try {
    const response = await fetch(`${rtrimSlash(supabaseUrl)}/functions/v1/push-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-moni-push-secret': pushCronSecret },
      body: JSON.stringify({
        kind: 'reminder',
        title: message.title,
        body: message.body,
        url: message.url,
        audience: 'user',
        user_id: userId,
      }),
    })
    if (!response.ok) return false
    const result = (await response.json()) as { sent?: number }
    return (result.sent ?? 0) > 0
  } catch {
    return false
  }
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' }, null)
  if (
    !(await verifyAnyWatchSecret(req.headers.get('x-moni-watch-secret'), [
      Deno.env.get('WATCH_EVAL_ADMIN_SECRET'),
      Deno.env.get('WATCH_EVAL_CRON_SECRET'),
    ]))
  ) {
    return jsonResponse(401, { error: 'unauthorized' }, null)
  }

  const raw = await readBodyCapped(req, MAX_BODY_BYTES)
  if (raw === null) return jsonResponse(413, { error: 'invalid_request' }, null)
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch {
    return jsonResponse(400, { error: 'invalid_request' }, null)
  }
  const job = parseEvaluateJob(parsedJson)
  if (!job.ok) return jsonResponse(400, { error: 'invalid_request', reason: job.reason }, null)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const pushCronSecret = Deno.env.get('PUSH_CRON_SECRET')
  if (!supabaseUrl || !serviceKey || !pushCronSecret) {
    console.error(`${LOG}: missing environment configuration`)
    return jsonResponse(500, { error: 'server_misconfigured' }, null)
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const started = Date.now()
  const summary = await runEvaluation({
    nowIso: new Date().toISOString(),
    loadBatch: async (after, limit) => {
      const { data, error } = await admin.rpc('assistant_watch_batch', { p_after: after, p_limit: limit })
      if (error) throw new Error('batch')
      return data
    },
    record: async (input) => {
      const { data, error } = await admin.rpc('record_assistant_watch_check', {
        p_watch: input.watchId,
        p_prev_state: input.prevState,
        p_state: input.nextState,
        p_status: input.status,
        p_threshold: input.threshold,
      })
      if (error) throw new Error('record')
      return data === true
    },
    sendPush: (ownerId, message) => sendViaPushSend(supabaseUrl, pushCronSecret, ownerId, message),
    timeLeftMs: () => RUN_BUDGET_MS - (Date.now() - started),
    log: (label) => console.error(label),
  })
  return jsonResponse(200, summary, null)
}

Deno.serve(async (req) => {
  try {
    return await handle(req)
  } catch {
    console.error(`${LOG}: unexpected error`)
    return jsonResponse(500, { error: 'internal_error' }, null)
  }
})
