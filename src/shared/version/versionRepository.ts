import type { RemoteVersion } from './compareVersions'

const FETCH_TIMEOUT_MS = 8000

/** Defensive shape check for the `/version.json` body. */
export function parseRemoteVersion(raw: unknown): RemoteVersion | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { version, commit } = raw as Record<string, unknown>
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version.trim())) return null
  if (commit !== undefined && typeof commit !== 'string') return null
  return { version: version.trim(), commit: typeof commit === 'string' ? commit.trim() : '' }
}

/**
 * Fetches the published `/version.json` bypassing every cache. Resolves to null on any failure
 * (offline, timeout, non-200, malformed body): the caller reports "unknown".
 */
export async function fetchRemoteVersion(): Promise<RemoteVersion | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(`/version.json?ts=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) return null
    return parseRemoteVersion(await response.json())
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
