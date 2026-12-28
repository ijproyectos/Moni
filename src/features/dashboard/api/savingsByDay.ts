import { toCents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'
import { getSupabase } from '@/shared/lib/supabase'

/** What the person moved to savings, per day, in [from, to) (RLS limits it to their own movements). */
export async function fetchSavingsByDay(from: IsoDate, to: IsoDate): Promise<Map<string, number>> {
  const { data, error } = await getSupabase()
    .from('transactions')
    .select('occurred_on, amount')
    .eq('kind', 'savings_out')
    .eq('status', 'posted')
    .gte('occurred_on', from)
    .lt('occurred_on', to)
  if (error) throw error
  const byDay = new Map<string, number>()
  for (const row of data ?? []) {
    byDay.set(row.occurred_on, (byDay.get(row.occurred_on) ?? 0) + toCents(row.amount))
  }
  return byDay
}
