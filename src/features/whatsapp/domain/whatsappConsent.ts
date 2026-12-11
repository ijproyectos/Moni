/**
 * Client-side record of the explicit consent to load expenses by WhatsApp: the messages a person sends are processed
 * with an external AI provider (Anthropic) and kept so they can be undone. Same pattern as the AI consent
 * (features/ai/domain/aiConsent.ts), but with its own key and version so changing one text never re-asks the other.
 * Per user and versioned: changing WHATSAPP_CONSENT_VERSION (because the text changed) asks everyone again.
 * The key starts with `moni`, so wipeLocalAccountData() clears it when the account is deleted.
 * Client-side only: the Edge Functions do not enforce it (linking a number is itself the explicit act).
 */
export const WHATSAPP_CONSENT_VERSION = 1

const KEY_PREFIX = 'moni.whatsappConsent.v'
const ANONYMOUS = 'anonymous'

export function whatsappConsentKey(userId: string | null | undefined): string {
  return `${KEY_PREFIX}${WHATSAPP_CONSENT_VERSION}:${userId || ANONYMOUS}`
}

/** True only when this user accepted the current version of the consent text. */
export function readWhatsappConsent(userId: string | null | undefined, storage: Storage = localStorage): boolean {
  try {
    const raw = storage.getItem(whatsappConsentKey(userId))
    if (!raw) return false
    const parsed: unknown = JSON.parse(raw)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { version?: unknown }).version === WHATSAPP_CONSENT_VERSION
    )
  } catch {
    return false
  }
}

export function writeWhatsappConsent(
  userId: string | null | undefined,
  storage: Storage = localStorage,
  now: Date = new Date(),
): void {
  try {
    storage.setItem(
      whatsappConsentKey(userId),
      JSON.stringify({ version: WHATSAPP_CONSENT_VERSION, acceptedAt: now.toISOString() }),
    )
  } catch {
    // Storage unavailable (private mode / full): the consent then only lasts while the sheet is open.
  }
}

export function revokeWhatsappConsent(userId: string | null | undefined, storage: Storage = localStorage): void {
  try {
    storage.removeItem(whatsappConsentKey(userId))
  } catch {
    // Nothing to remove.
  }
}
