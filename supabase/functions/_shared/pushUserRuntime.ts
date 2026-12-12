// Deno wiring for pushUser.ts: real admin client + web-push. Not unit-tested (Deno-only imports); the logic it feeds is.
// Edge secrets are shared across the project, so VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT set for push-send
// are visible here. Without them (or with an invalid key) push is simply disabled: createExpensePushNotifier returns null.

import type { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import webpush from 'npm:web-push@3.6.7'
import {
  notifyExpenseLogged,
  type ExpensePushContent,
  type PushUserDeps,
} from './pushUser.ts'
import type { PushSubscriptionRow } from '../push-send/lib.ts'

type Admin = ReturnType<typeof createClient>

/** A purchase notification older than this is noise. */
const EXPENSE_PUSH_TTL_SECONDS = 60 * 60

export type ExpensePushNotifier = (userId: string, content: ExpensePushContent) => Promise<void>

export function createExpensePushNotifier(admin: Admin, logLabel: string): ExpensePushNotifier | null {
  const subject = Deno.env.get('VAPID_SUBJECT')
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  if (!subject?.startsWith('mailto:') || !publicKey || !privateKey) return null
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey)
  } catch {
    console.error(`${logLabel}: invalid VAPID configuration, push disabled`)
    return null
  }

  const deps: PushUserDeps = {
    loadSubscriptions: async (userId) => {
      const { data, error } = await admin
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth')
        .eq('user_id', userId)
      if (error) throw new Error('load_subscriptions')
      return data as PushSubscriptionRow[]
    },
    loadSuspendedIds: async (userIds) => {
      const { data, error } = await admin.from('account_suspensions').select('user_id').in('user_id', [...userIds])
      if (error) throw new Error('load_suspensions')
      return new Set((data as Array<{ user_id: string }>).map((row) => row.user_id))
    },
    isHideDetails: async (userId) => {
      const { data, error } = await admin
        .from('notification_prefs')
        .select('hide_details')
        .eq('user_id', userId)
        .maybeSingle()
      if (error) return true // fail closed
      return (data as { hide_details?: boolean } | null)?.hide_details === true
    },
    send: (s, payload) =>
      webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
        TTL: EXPENSE_PUSH_TTL_SECONDS,
      }),
    prune: async (ids) => {
      const { error } = await admin.from('push_subscriptions').delete().in('id', ids)
      if (error) throw new Error('prune')
    },
    log: (label) => console.error(`${logLabel}: ${label}`),
  }
  return (userId, content) => notifyExpenseLogged(deps, { userId, ...content })
}
