import { assertOnline } from '@/shared/lib/offline'
import { getSupabase } from '@/shared/lib/supabase'
import { parseAssistantMemories, type AssistantMemory } from '../domain/memory'

/** The caller's notes, newest first (RLS: only theirs). Capped by the server at 30 per person. */
export async function listAssistantMemories(): Promise<AssistantMemory[]> {
  const { data, error } = await getSupabase()
    .from('assistant_memories')
    .select('id, kind, content, created_at')
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return parseAssistantMemories(data)
}

/** Deletes one note (RLS allows only the owner's). Needs a connection. */
export async function deleteAssistantMemory(id: string): Promise<void> {
  assertOnline()
  const { error } = await getSupabase().from('assistant_memories').delete().eq('id', id)
  if (error) throw error
}

/** Deletes every note of the caller: RLS limits the delete to their own rows. */
export async function deleteAllAssistantMemories(): Promise<void> {
  assertOnline()
  const { error } = await getSupabase()
    .from('assistant_memories')
    .delete()
    .gte('created_at', '1970-01-01T00:00:00Z')
  if (error) throw error
}
