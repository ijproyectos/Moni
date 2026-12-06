import { useState } from 'react'
import { composeAppVersion } from '@/shared/version/buildVersion'
import {
  compareVersions,
  parseAppVersion,
  type RemoteVersion,
} from '@/shared/version/compareVersions'
import { fetchRemoteVersion } from '@/shared/version/versionRepository'
import { applyAppUpdate } from './swUpdate'

type Result =
  { status: 'up-to-date' | 'unknown' } | { status: 'update-available'; remote: RemoteVersion }

type UpdateCheckProps = {
  /** Injectable for tests; defaults to the real `/version.json` fetch. */
  fetchRemote?: () => Promise<RemoteVersion | null>
  /** Injectable for tests; defaults to the service-worker update flow (or a hard reload). */
  apply?: () => Promise<void>
}

/** "Buscar actualización": compares this build with the published `/version.json` and can apply the new one. */
export function UpdateCheck({
  fetchRemote = fetchRemoteVersion,
  apply = applyAppUpdate,
}: UpdateCheckProps) {
  const [checking, setChecking] = useState(false)
  const [applying, setApplying] = useState(false)
  const [result, setResult] = useState<Result | null>(null)

  async function check() {
    setChecking(true)
    setResult(null)
    const remote = await fetchRemote()
    const status = compareVersions(__APP_VERSION__, remote)
    setResult(
      status === 'update-available' && remote
        ? { status, remote }
        : { status: status === 'update-available' ? 'unknown' : status },
    )
    setChecking(false)
  }

  async function update() {
    setApplying(true)
    try {
      await apply()
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={() => void check()}
        disabled={checking}
        aria-busy={checking}
        className="min-h-11 rounded-full px-4 text-[13px] font-bold text-text-muted underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink disabled:opacity-60"
      >
        {checking ? 'Buscando…' : 'Buscar actualización'}
      </button>
      <p role="status" aria-live="polite" className="text-center text-[13px] text-text-muted">
        {result?.status === 'up-to-date' &&
          `Estás en la última versión (v${parseAppVersion(__APP_VERSION__).version})`}
        {result?.status === 'unknown' && 'No pudimos verificar. Revisá tu conexión.'}
        {result?.status === 'update-available' && (
          <>
            {`Hay una versión nueva (v${composeAppVersion(result.remote.version, result.remote.commit)}). `}
            <button
              type="button"
              onClick={() => void update()}
              disabled={applying}
              className="font-extrabold text-ink underline disabled:opacity-60"
            >
              Actualizar
            </button>
          </>
        )}
      </p>
    </div>
  )
}
