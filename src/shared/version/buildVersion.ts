/**
 * Single place that composes the app version. Used by vite.config.ts (for `__APP_VERSION__` and for the
 * emitted `/version.json`), so what the app shows and what the server publishes can never drift apart.
 * Keep this file dependency-free: the Vite config imports it directly.
 */

export type VersionPayload = {
  /** package.json version (X.Y.Z). */
  version: string
  /** Short commit of the deploy; empty when unknown. */
  commit: string
  /** ISO timestamp of the build. */
  builtAt: string
}

/** "0.6.0+abc1234", or just "0.6.0" when the commit is unknown. */
export function composeAppVersion(version: string, commit: string): string {
  return commit ? `${version}+${commit}` : version
}

/** Contents of `dist/version.json`. */
export function buildVersionPayload(
  version: string,
  commit: string,
  now: Date = new Date(),
): VersionPayload {
  return { version, commit, builtAt: now.toISOString() }
}
