import { Capacitor } from '@capacitor/core'

type Registration = {
  registration: ServiceWorkerRegistration | undefined
  applyWaiting: () => Promise<void>
}

let current: Registration | null = null

/** Called by UpdatePrompt once the service worker is registered. */
export function setSwRegistration(value: Registration | null): void {
  current = value
}

const INSTALL_WAIT_MS = 10_000

/** Resolves once an installing worker finishes (or fails / times out). */
function waitForInstall(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      worker.removeEventListener('statechange', onChange)
      resolve()
    }
    const onChange = () => {
      if (
        worker.state === 'installed' ||
        worker.state === 'activated' ||
        worker.state === 'redundant'
      )
        done()
    }
    const timer = setTimeout(done, INSTALL_WAIT_MS)
    worker.addEventListener('statechange', onChange)
  })
}

/** Asks the browser to look for a new service worker now and waits for it to install (no-op without one). */
async function checkForWaitingWorker(): Promise<void> {
  const registration = current?.registration
  if (!registration) return
  try {
    await registration.update()
    if (registration.installing) await waitForInstall(registration.installing)
  } catch {
    /* offline: the hard reload below still fetches the latest shell */
  }
}

/**
 * Applies the newest build. With a service worker: look for the new one, activate it and reload
 * (vite-plugin-pwa's `updateServiceWorker(true)`). Native Capacitor builds or no service worker: hard reload.
 */
export async function applyAppUpdate(): Promise<void> {
  if (!Capacitor.isNativePlatform() && current) {
    await checkForWaitingWorker()
    const waiting = current.registration?.waiting
    if (waiting) {
      await current.applyWaiting()
      return
    }
  }
  window.location.reload()
}
