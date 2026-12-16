import { getSupabase } from '@/shared/lib/supabase'
import type { ConfirmedIncrease, IncreaseNoticeRow } from '../domain/priceIncreaseNotice'

/** PostgREST / Postgres answer these when the increase-notices migration has not been applied yet. */
export function isIncreaseNoticesNotEnabled(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === 'PGRST205' || code === 'PGRST202' || code === '42P01'
}

interface RawRow {
  event_key: string
  subscription_id: string
  status: 'open' | 'kept' | 'reminder_set'
  remind_on: string | null
}

export function parseIncreaseNoticeRows(rows: readonly RawRow[]): IncreaseNoticeRow[] {
  return rows.map((r) => ({
    eventKey: r.event_key,
    subscriptionId: r.subscription_id,
    status: r.status,
    remindOn: r.remind_on,
  }))
}

/** The person's own decisions (RLS: owner only). `null` when the table is not deployed yet: nothing is claimed from it. */
export async function listIncreaseNotices(): Promise<IncreaseNoticeRow[] | null> {
  const { data, error } = await getSupabase()
    .from('subscription_increase_notices')
    .select('event_key, subscription_id, status, remind_on')
  if (error) {
    if (isIncreaseNoticesNotEnabled(error)) return null
    throw error
  }
  return parseIncreaseNoticeRows(data as RawRow[])
}

/** The subscription a push event refers to, only if it is the signed-in person's (RLS); null for an unknown event or another account. */
export async function findIncreaseNoticeSubscription(eventKey: string): Promise<string | null> {
  const { data, error } = await getSupabase()
    .from('subscription_increase_notices')
    .select('subscription_id')
    .eq('event_key', eventKey)
    .maybeSingle()
  if (error || !data) return null
  return (data as { subscription_id: string }).subscription_id
}

const ids = (i: ConfirmedIncrease) => ({
  p_subscription_id: i.subscription.id,
  p_before_charge_id: i.before.id,
  p_last_charge_id: i.last.id,
})

/** "Mantener": closes the suggestion. Never cancels or edits the subscription. Idempotent. */
export async function keepIncrease(increase: ConfirmedIncrease): Promise<void> {
  const { error } = await getSupabase().rpc('keep_subscription_increase', ids(increase))
  if (error) throw error
}

/** "Recordarme antes de renovar": the server accepts only a day up to the real next charge date. Idempotent. */
export async function remindIncrease(increase: ConfirmedIncrease, remindOn: string): Promise<void> {
  const { error } = await getSupabase().rpc('remind_subscription_increase', { ...ids(increase), p_remind_on: remindOn })
  if (error) throw error
}
