import { useRef, useState } from 'react'

/** Taps must land within this window of the previous one, or the burst resets. */
const TAP_RESET_MS = 2000
/** Taps needed in one unbroken burst to unlock the secret action (Android "developer mode" style). */
const TAPS_TO_UNLOCK = 7

type AppVersionProps = {
  /** Fires once a 7-tap burst (each tap within TAP_RESET_MS of the last) completes. Omit to keep this inert. */
  onSecretUnlock?: () => void
}

/** Muted "Moni vX.Y.Z" line; the value comes from package.json via the Vite `define` build step. */
export function AppVersion({ onSecretUnlock }: AppVersionProps) {
  const [tapCount, setTapCount] = useState(0)
  const lastTapAt = useRef(0)

  function handleTap() {
    if (!onSecretUnlock) return
    const now = Date.now()
    const withinBurst = now - lastTapAt.current <= TAP_RESET_MS
    lastTapAt.current = now
    const nextCount = (withinBurst ? tapCount : 0) + 1
    if (nextCount >= TAPS_TO_UNLOCK) {
      setTapCount(0)
      onSecretUnlock()
    } else {
      setTapCount(nextCount)
    }
  }

  return (
    <button type="button" onClick={handleTap} className="text-center text-[13px] text-text-muted">
      Moni v{__APP_VERSION__}
    </button>
  )
}
