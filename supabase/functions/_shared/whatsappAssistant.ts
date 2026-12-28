// Bridge from WhatsApp to the app's Asistente (insights-chat): ONE user question in, ONE plain-text answer out.
// Read-only use, no thread (a single user message), same tools, system prompt, memories and tool-use loop as the app.
// Data access runs through an ephemeral session of the linked user (see userScopedClient.ts), so RLS applies exactly
// as it does in the app. The userId passed in must come from the phone link, never from message content.
//
// Never throws and never returns raw errors: every failure becomes a short Spanish reply. No message text, tool
// results, tokens or personal data are logged.

import { callAnthropic } from './http.ts'
import {
  ANTHROPIC_URL,
  ANTHROPIC_VERSION,
  buildSystemPromptWithMemories,
  classifyChatFailure,
  formatReply,
  LIMITS,
  parseChatRequest,
  resolveModel,
  runChat,
  serverToday,
} from '../insights-chat/lib.ts'
import { executeTool, loadDisplayName, loadMemories, type Db } from '../insights-chat/tools.ts'
import { withUserScopedClient, type UserScopedDeps } from './userScopedClient.ts'

/** Same feature and daily cap as the app's assistant, so the quota is shared between app and WhatsApp. */
export const ASSISTANT_FEATURE = 'insights_chat'
export const ASSISTANT_DAILY_LIMIT = 30

export const REPLY_ASSISTANT_UNAVAILABLE = 'No pude responderte ahora, probá de nuevo en un rato.'
export const REPLY_ASSISTANT_TIMEOUT = 'Uf, me colgué armando la respuesta. Probá con una pregunta más puntual.'
export const REPLY_ASSISTANT_DATA_FAILED = 'No pude consultar tus datos ahora, probá en un rato.'

const LOG = 'whatsappAssistant'

export interface AssistantConfig {
  scoped: UserScopedDeps<Db>
  anthropicKey: string
  /** Value of INSIGHTS_CHAT_MODEL (same override the app's function honors). */
  modelEnv?: string | null
  /** Test seams. */
  callModel?: (body: unknown, timeoutMs: number) => Promise<unknown | null>
  now?: () => number
  today?: () => string
}

/** Answers one question as `userId`. Always resolves to the text to send back. */
export async function askAssistant(config: AssistantConfig, userId: string, text: string): Promise<string> {
  // Same validation as the app (trim, control chars, 1..1000 chars); an over-long voice transcript is cut first.
  const parsed = parseChatRequest({
    messages: [{ role: 'user', content: Array.from(text.trim()).slice(0, LIMITS.maxMessageChars).join('') }],
  })
  if (!parsed.ok) return REPLY_ASSISTANT_UNAVAILABLE
  const messages = parsed.messages

  try {
    const outcome = await withUserScopedClient(config.scoped, userId, async (db) => {
      const today = (config.today ?? serverToday)()
      const [memories, displayName] = await Promise.all([loadMemories(db), loadDisplayName(db, userId)])
      return runChat(
        {
          callModel:
            config.callModel ??
            ((body, timeoutMs) =>
              callAnthropic(ANTHROPIC_URL, ANTHROPIC_VERSION, config.anthropicKey, body, timeoutMs, LOG)),
          runTool: (name, input) => executeTool(db, name, input, { today, userId }),
          now: config.now ?? (() => Date.now()),
        },
        {
          model: resolveModel(config.modelEnv),
          system: buildSystemPromptWithMemories(today, memories, displayName, 'whatsapp'),
          messages,
          channel: 'whatsapp',
        },
      )
    })
    if (!outcome.ok) return REPLY_ASSISTANT_DATA_FAILED
    const chat = outcome.value
    if (!chat.ok) {
      console.error(`${LOG}: chat failed`, chat.reason)
      return classifyChatFailure(chat.reason).error === 'ai_timeout'
        ? REPLY_ASSISTANT_TIMEOUT
        : REPLY_ASSISTANT_UNAVAILABLE
    }
    // Already formatted/capped by runChat; repeated (idempotent) so the contract holds whatever runChat changes.
    return formatReply(chat.reply, 'whatsapp')
  } catch (error) {
    console.error(`${LOG}: unexpected error`, error instanceof Error ? error.name : 'unknown')
    return REPLY_ASSISTANT_UNAVAILABLE
  }
}
