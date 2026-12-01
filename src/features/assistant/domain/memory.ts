import { z } from 'zod'

export const MEMORY_KINDS = ['goal', 'concern', 'preference', 'context'] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]

/** Plain words for each kind of note, in the order the screen lists them. */
export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  goal: 'Objetivo',
  concern: 'Preocupación',
  preference: 'Preferencia',
  context: 'Contexto',
}

export const assistantMemorySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(MEMORY_KINDS),
  content: z.string().min(1),
  created_at: z.string().min(1),
})

export interface AssistantMemory {
  id: string
  kind: MemoryKind
  content: string
  /** Date of the note, YYYY-MM-DD, Argentina time. */
  createdOn: string
}

const ARGENTINA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Parses the rows of `assistant_memories`; rows that do not match (a future kind, say) are skipped, never fatal. */
export function parseAssistantMemories(rows: unknown): AssistantMemory[] {
  if (!Array.isArray(rows)) return []
  const memories: AssistantMemory[] = []
  for (const row of rows) {
    const parsed = assistantMemorySchema.safeParse(row)
    if (!parsed.success) continue
    const date = new Date(parsed.data.created_at)
    if (Number.isNaN(date.getTime())) continue
    memories.push({
      id: parsed.data.id,
      kind: parsed.data.kind,
      content: parsed.data.content,
      createdOn: ARGENTINA_DAY.format(date),
    })
  }
  return memories
}

/** What the reply of insights-chat reports about the notes it saved or forgot in that turn. */
export const memoryChangesSchema = z.object({
  saved: z.number().int().min(0),
  forgotten: z.number().int().min(0),
})
export type MemoryChanges = z.infer<typeof memoryChangesSchema>

/** `undefined` when the server did not send it (an older function) or sent something unexpected, or nothing changed. */
export function parseMemoryChanges(value: unknown): MemoryChanges | undefined {
  const parsed = memoryChangesSchema.safeParse(value)
  return parsed.success && parsed.data.saved + parsed.data.forgotten > 0 ? parsed.data : undefined
}

/** The small note under a Moni message that saved or forgot something. */
export function memoryNote(changes: MemoryChanges): string {
  if (changes.saved > 0 && changes.forgotten > 0) return 'Moni actualizó lo que recuerda de vos'
  if (changes.saved > 0) return changes.saved === 1 ? 'Moni va a recordar esto' : 'Moni va a recordar estas cosas'
  return changes.forgotten === 1 ? 'Moni se olvidó de eso' : 'Moni se olvidó de esas cosas'
}

/** Groups the notes by kind, in a fixed order, leaving out the kinds without notes. */
export function groupMemoriesByKind(memories: readonly AssistantMemory[]): { kind: MemoryKind; items: AssistantMemory[] }[] {
  return MEMORY_KINDS.map((kind) => ({ kind, items: memories.filter((m) => m.kind === kind) })).filter((g) => g.items.length > 0)
}

/** Where the person sees and deletes what Moni remembers (Configuración). */
export const ASSISTANT_MEMORY_PATH = '/perfil/configuracion/memoria'
