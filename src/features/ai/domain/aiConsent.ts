/**
 * Client-side record of the explicit consent to use the AI features (chat, receipt scan, voice). Moni sends personal
 * financial data to an external AI provider to power them, so nothing is sent before the person accepts.
 * Per user and versioned: changing AI_CONSENT_VERSION (because the text changed) asks everyone again.
 * The key starts with `moni`, so wipeLocalAccountData() clears it when the account is deleted.
 * Client-side only: the Edge Functions do not enforce it.
 */
export const AI_CONSENT_VERSION = 1

const KEY_PREFIX = 'moni.aiConsent.v'
/** Used when there is no signed-in user (never in the real app: every AI screen is behind the login). */
const ANONYMOUS = 'anonymous'

export function aiConsentKey(userId: string | null | undefined): string {
  return `${KEY_PREFIX}${AI_CONSENT_VERSION}:${userId || ANONYMOUS}`
}

/** True only when this user accepted the current version of the consent text. */
export function readAiConsent(userId: string | null | undefined, storage: Storage = localStorage): boolean {
  try {
    const raw = storage.getItem(aiConsentKey(userId))
    if (!raw) return false
    const parsed: unknown = JSON.parse(raw)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { version?: unknown }).version === AI_CONSENT_VERSION
    )
  } catch {
    return false
  }
}

export function writeAiConsent(
  userId: string | null | undefined,
  storage: Storage = localStorage,
  now: Date = new Date(),
): void {
  try {
    storage.setItem(
      aiConsentKey(userId),
      JSON.stringify({ version: AI_CONSENT_VERSION, acceptedAt: now.toISOString() }),
    )
  } catch {
    // Storage unavailable (private mode / full): the consent then only lasts while the screen is open.
  }
}

export function revokeAiConsent(userId: string | null | undefined, storage: Storage = localStorage): void {
  try {
    storage.removeItem(aiConsentKey(userId))
  } catch {
    // Nothing to remove.
  }
}
