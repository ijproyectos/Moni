// Supabase Edge Function (Deno): receives Kapso's WhatsApp webhooks (event whatsapp.message.received) for Moni.
// Third transport next to ../whatsapp-webhook (Meta Cloud API) and ../twilio-whatsapp-webhook; all three call the
// same core, ../_shared/whatsappExpense.ts, so every transport answers the same text the same way.
//
// Security model:
//   * verify_jwt = false (supabase/config.toml): Kapso calls this URL server-to-server with no Supabase JWT.
//   * Authenticated by X-Webhook-Signature (hex HMAC-SHA256 of the RAW body, KAPSO_WEBHOOK_SECRET, see lib.ts),
//     checked BEFORE any JSON work. Bad/missing signature => 401.
//   * Idempotency: the message id fills whatsapp_inbound_messages.wamid (unique) like the other transports, and
//     X-Idempotency-Key is additionally remembered per isolate (best effort, no new table).
//   * DB access uses the SERVICE ROLE; wa_id is digits-only, no "+", so one number is one Moni link across transports.
//   * Logs carry outcome labels and counts only: never message text, phone numbers, keys or the signature.
//   * Always 200 once authenticated (Kapso expects < 10 s); reply send failures never break it.
//   * Voice notes / photos: the message is RESERVED first (a duplicate id stops everything), the 200 goes out
//     immediately and the download + AI work runs in the background (EdgeRuntime.waitUntil). Files live in memory
//     only for that one message: never stored, never logged.
//   * Questions for the assistant (text the shared core would route to it, see mayBeAssistantQuestion, and voice
//     notes) follow the same pattern because the assistant can take up to ~50 s. Expense text stays synchronous.
//     The assistant reads data through an ephemeral session of the LINKED user (_shared/userScopedClient.ts).

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { createExpensePushNotifier } from '../_shared/pushUserRuntime.ts'
import {
  isAssignButtonId,
  isRecurringButtonId,
  mayBeAssignRequest,
  mayBeAssistantQuestion,
  mayBeRecurringRequest,
  processInboundMessage,
  type ExpenseCard,
  type AssignBridge,
  type ExpenseMessage,
  type RecurringBridge,
} from '../_shared/whatsappExpense.ts'
import type { RecurringDb } from '../_shared/whatsappRecurring.ts'
import type { AssignDb } from '../_shared/whatsappAssign.ts'
import { askAssistant } from '../_shared/whatsappAssistant.ts'
import { buildUserScopedDeps } from '../_shared/userScopedClient.ts'
import type { Db } from '../insights-chat/tools.ts'
import {
  buildKapsoSendBody,
  downloadKapsoMedia,
  kapsoMessagesUrl,
  MAX_BODY_BYTES,
  parseKapsoPayload,
  sendKapsoButtons,
  sendKapsoCard,
  sendKapsoWelcome,
  verifyKapsoSignature,
} from './lib.ts'

// Supabase Edge Runtime global: keeps the isolate alive for background work after the response is sent.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined

const LOG = 'kapso-whatsapp-webhook'
const SEEN_KEYS_MAX = 500
const seenIdempotencyKeys = new Set<string>()

function reply(status: number, body: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

/** Reads the body as text, stopping as soon as it exceeds the byte cap. Returns null when over the cap. */
async function readBodyCapped(req: Request, maxBytes: number): Promise<string | null> {
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

function makeSendReply(apiKey: string, phoneNumberId: string): (to: string, text: string) => Promise<void> {
  return async (toWaId, text) => {
    try {
      const response = await fetch(kapsoMessagesUrl(phoneNumberId), {
        method: 'POST',
        headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildKapsoSendBody(toWaId, text)),
      })
      if (!response.ok) console.error(`${LOG}: reply send failed`, response.status)
    } catch (error) {
      console.error(`${LOG}: reply send failed`, error instanceof Error ? error.name : 'unknown')
    }
  }
}

/** Rich sends (expense card, welcome) for one conversation. Both are best-effort; see lib.ts for the fallbacks. */
function makeRichSenders(apiKey: string, phoneNumberId: string) {
  const params = { apiKey, phoneNumberId }
  return {
    sendCard: (to: string, card: ExpenseCard) => sendKapsoCard({ ...params, to, card }),
    sendWelcome: async (to: string, text: string) => {
      const outcome = await sendKapsoWelcome({ ...params, to, text })
      if (!outcome.image) console.error(`${LOG}: welcome image failed`, outcome.text ? 'sent as text' : 'text failed too')
    },
  }
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' })

  const webhookSecret = Deno.env.get('KAPSO_WEBHOOK_SECRET')
  const kapsoApiKey = Deno.env.get('KAPSO_API_KEY')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!webhookSecret || !kapsoApiKey || !supabaseUrl || !serviceKey) {
    console.error(`${LOG}: missing environment configuration`)
    return reply(500, { error: 'server_misconfigured' })
  }

  const raw = await readBodyCapped(req, MAX_BODY_BYTES)
  if (raw === null) return reply(413, { error: 'payload_too_large' })
  if (!(await verifyKapsoSignature(webhookSecret, raw, req.headers.get('x-webhook-signature')))) {
    console.error(`${LOG}: signature rejected`)
    return reply(401, { error: 'invalid_signature' })
  }

  const idempotencyKey = req.headers.get('x-idempotency-key')
  if (idempotencyKey) {
    if (seenIdempotencyKeys.has(idempotencyKey)) return reply(200, { ignored: 'duplicate' })
    if (seenIdempotencyKeys.size >= SEEN_KEYS_MAX) seenIdempotencyKeys.clear()
    seenIdempotencyKeys.add(idempotencyKey)
  }

  const payload = parseKapsoPayload(raw, req.headers.get('x-webhook-event'))
  if (!payload) return reply(200, { ignored: 'unexpected_shape' })

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')
  const notifyPush = createExpensePushNotifier(admin, LOG) ?? undefined
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  // Without the anon key (or the Anthropic key) there is no assistant: every text keeps being read as an expense.
  const assistant =
    anonKey && anthropicKey
      ? {
          ask: (userId: string, text: string) =>
            askAssistant(
              {
                scoped: buildUserScopedDeps<Db>({
                  admin: admin as unknown as Parameters<typeof buildUserScopedDeps>[0]['admin'],
                  supabaseUrl,
                  anonKey,
                  createClient: createClient as never,
                }),
                anthropicKey,
                modelEnv: Deno.env.get('INSIGHTS_CHAT_MODEL'),
              },
              userId,
              text,
            ),
        }
      : undefined

  // Recurring items (create / mark as paid) need the same pieces as the assistant: anon key (user sessions) + model key.
  const recurringScoped =
    anonKey && anthropicKey
      ? buildUserScopedDeps<RecurringDb>({
          admin: admin as unknown as Parameters<typeof buildUserScopedDeps>[0]['admin'],
          supabaseUrl,
          anonKey,
          createClient: createClient as never,
        })
      : undefined

  // Assigning an existing expense to a trip is deterministic (no model key needed) but runs as the person: anon key only.
  const assignScoped = anonKey
    ? buildUserScopedDeps<AssignDb>({
        admin: admin as unknown as Parameters<typeof buildUserScopedDeps>[0]['admin'],
        supabaseUrl,
        anonKey,
        createClient: createClient as never,
      })
    : undefined

  let handled = 0
  const background: Promise<void>[] = []
  let noPhone = 0
  for (const result of payload.results) {
    if (result.kind === 'no_phone') {
      noPhone++
      continue
    }
    if (result.kind !== 'message') continue
    const { messageId, waId, body, phoneNumberId, kind, media, action } = result.message
    const mediaKind = kind === 'audio' || kind === 'image' ? kind : null
    const isMedia = mediaKind !== null && media !== undefined
    // Paid and slow work (download + AI, or the assistant's tool loop): reserved first, answered in the background.
    const recurringEnabled = recurringScoped !== undefined
    const isSlow =
      isMedia ||
      (assistant !== undefined && kind === 'text' && mayBeAssistantQuestion(body, recurringEnabled)) ||
      (recurringEnabled && kind === 'text' && mayBeRecurringRequest(body)) ||
      (recurringEnabled && kind === 'button' && action !== undefined && isRecurringButtonId(action.id)) ||
      (assignScoped !== undefined && kind === 'text' && mayBeAssignRequest(body)) ||
      (assignScoped !== undefined && kind === 'button' && action !== undefined && isAssignButtonId(action.id))
    const recurring: RecurringBridge | undefined = recurringScoped
      ? {
          scoped: recurringScoped,
          sendButtons: (to, text, buttons) =>
            sendKapsoButtons({ apiKey: kapsoApiKey, phoneNumberId, to, body: text, buttons }),
        }
      : undefined
    const assign: AssignBridge | undefined = assignScoped
      ? {
          scoped: assignScoped,
          sendButtons: (to, text, buttons) =>
            sendKapsoButtons({ apiKey: kapsoApiKey, phoneNumberId, to, body: text, buttons }),
        }
      : undefined
    const { error } = await admin.from('whatsapp_inbound_messages').insert({
      wamid: messageId,
      wa_id: waId,
      message_type: kind === 'other' ? 'unknown' : kind, // 'button' fits the 30-char column, no migration needed
      body,
      sent_at: new Date().toISOString(),
    })
    const duplicate = error?.code === '23505'
    // Slow work is paid (download + AI, assistant quota): a redelivery must not run it again, so a duplicate stops
    // here. Expense text keeps flowing on a duplicate (as before): it is cheap, and the expense log makes it
    // idempotent, so a text whose first attempt died midway still gets processed on Kapso's retry.
    // A button tap is not idempotent by itself (a redelivery would answer twice), so a duplicate stops here too.
    if (duplicate && (isSlow || kind === 'button')) continue
    if (error && !duplicate) {
      console.error(`${LOG}: insert failed`, error.code)
      if (idempotencyKey) seenIdempotencyKeys.delete(idempotencyKey)
      return reply(500, { error: 'server_error' })
    }
    const message: ExpenseMessage = { waId, wamid: messageId, body }
    if (action) message.action = { type: 'button', id: action.id }
    if (mediaKind && media) {
      message.media = {
        kind: mediaKind,
        mimeType: media.mimeType,
        byteSize: media.byteSize,
        transcript: media.transcript,
        caption: media.caption,
        fetchBytes: (maxBytes) =>
          downloadKapsoMedia({ apiKey: kapsoApiKey, mediaId: media.mediaId, phoneNumberId, maxBytes }),
      }
    }
    const work = processInboundMessage(
      {
        admin,
        anthropicKey,
        assistant,
        recurring,
        assign,
        notifyPush,
        sendReply: makeSendReply(kapsoApiKey, phoneNumberId),
        ...makeRichSenders(kapsoApiKey, phoneNumberId),
        logLabel: LOG,
      },
      message,
    ).catch((e: unknown) => console.error(`${LOG}: background processing failed`, e instanceof Error ? e.name : 'unknown'))
    if (isSlow) background.push(work)
    else await work
    handled++
  }
  if (background.length > 0) {
    const all = Promise.all(background)
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime) EdgeRuntime.waitUntil(all)
    else await all // no background runtime (local/tests): finish before answering
  }
  if (noPhone > 0) console.error(`${LOG}: skipped events without a phone number`, noPhone)

  return reply(200, { handled })
}

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    return await handle(req)
  } catch (error) {
    console.error(`${LOG}: unexpected error`, error instanceof Error ? error.name : 'unknown')
    return reply(500, { error: 'server_error' })
  }
})
