import { assertOnline } from '@/shared/lib/offline'
import { getSupabase } from '@/shared/lib/supabase'
import {
  parseLinkCode,
  parseWhatsAppStatus,
  type WhatsAppLinkCode,
  type WhatsAppStatus,
} from '../domain/whatsapp'

type Result = { data: unknown; error: unknown }

/**
 * Narrow view of the client for the WhatsApp RPCs, which are not in the generated database types yet.
 * Methods are always called on the client itself so `this` stays bound.
 */
interface WhatsAppClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<Result>
}

const client = () => getSupabase() as unknown as WhatsAppClient

export async function getWhatsAppStatus(): Promise<WhatsAppStatus> {
  const { data, error } = await client().rpc('whatsapp_link_status')
  if (error) throw error
  return parseWhatsAppStatus(data)
}

/** Generates (and replaces any previous) single-use link code. Plus only; the server enforces it. */
export async function requestWhatsAppLinkCode(): Promise<WhatsAppLinkCode> {
  assertOnline()
  const { data, error } = await client().rpc('request_whatsapp_link_code')
  if (error) throw error
  const parsed = parseLinkCode(data)
  if (!parsed) throw new Error('whatsapp_code_missing')
  return parsed
}

export async function unlinkWhatsApp(): Promise<void> {
  assertOnline()
  const { error } = await client().rpc('unlink_whatsapp')
  if (error) throw error
}
