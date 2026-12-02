import { z } from 'zod'
import { AiError, toAiError } from '@/features/ai/api/aiRepository'
import { assertOnline } from '@/shared/lib/offline'
import { getSupabase } from '@/shared/lib/supabase'
import type { RequestMessage } from '../domain/chat'
import { parseAssistantCards, type AssistantCard } from '../domain/cards'
import { parseMemoryChanges, type MemoryChanges } from '../domain/memory'

const replySchema = z.object({ reply: z.string().min(1), memory: z.unknown().optional(), cards: z.unknown().optional() })

export interface AssistantReply {
  reply: string
  /** What Moni saved or forgot in this turn; absent when nothing changed or the server does not report it. */
  memory?: MemoryChanges
  /** Structured results of read-only tools, computed by the server; absent when there is nothing to draw. */
  cards?: AssistantCard[]
}

/**
 * Asks Moni. Needs a connection (offline raises OfflineError before any request). HTTP 402 / `plus_required` becomes
 * a PlusRequiredError (the Plus upsell); every other failure becomes an AiError with the server's short code.
 */
export async function askAssistant(messages: RequestMessage[]): Promise<AssistantReply> {
  assertOnline()
  const { data, error } = await getSupabase().functions.invoke('insights-chat', {
    body: { messages },
  })
  if (error) throw await toAiError(error)
  const parsed = replySchema.safeParse(data)
  if (!parsed.success) throw new AiError('ai_unavailable')
  const memory = parseMemoryChanges(parsed.data.memory)
  const cards = parseAssistantCards(parsed.data.cards)
  return { reply: parsed.data.reply, ...(memory ? { memory } : {}), ...(cards ? { cards } : {}) }
}
