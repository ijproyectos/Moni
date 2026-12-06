export type VersionStatus = 'up-to-date' | 'update-available' | 'unknown'

export type RemoteVersion = { version: string; commit: string }

/** Splits "0.6.0+abc1234" into its version and commit parts (commit is '' when absent). */
export function parseAppVersion(value: string): { version: string; commit: string } {
  const [version = '', commit = ''] = value.split('+')
  return { version: version.trim(), commit: commit.trim() }
}

/**
 * Compares the installed build ("0.6.0+abc1234") with what the server publishes. Equal strings are
 * up to date; otherwise `version` is compared first and then `commit`. An installed build without a
 * commit (dev) is compared by version only. A missing or invalid remote is 'unknown'.
 */
export function compareVersions(
  installed: string,
  remote: RemoteVersion | null | undefined,
): VersionStatus {
  if (!remote || typeof remote.version !== 'string' || !remote.version.trim()) return 'unknown'
  const local = parseAppVersion(installed)
  if (!local.version) return 'unknown'
  const remoteVersion = remote.version.trim()
  const remoteCommit = typeof remote.commit === 'string' ? remote.commit.trim() : ''
  if (installed === (remoteCommit ? `${remoteVersion}+${remoteCommit}` : remoteVersion))
    return 'up-to-date'
  if (local.version !== remoteVersion) return 'update-available'
  if (!local.commit || !remoteCommit) return 'up-to-date'
  return local.commit === remoteCommit ? 'up-to-date' : 'update-available'
}
