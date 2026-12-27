import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'
import { writeAiConsent } from '@/features/ai/domain/aiConsent'

afterEach(() => {
  cleanup()
})

// The AI features ask for consent before first use. Most tests exercise those flows, so they start with the consent
// given (the usual test user and the no-auth case); consent tests clear it with `localStorage.clear()`.
// Files that opt into `@vitest-environment node` have no `localStorage` (Node 25+ ships one, CI's Node 24 does not).
beforeEach(() => {
  if (typeof localStorage === 'undefined') return
  writeAiConsent('u1')
  writeAiConsent(null)
})

// jsdom ships its own AbortController/AbortSignal, which undici's native Request rejects ("Expected signal to
// be an instance of AbortSignal"). react-router's data routers build `new Request(url, { signal })` on every
// navigation, so wrap Request: a signal native Request refuses is kept as the request's `signal` without being
// handed to the native constructor.
const NativeRequest = globalThis.Request

function acceptsSignal(signal: AbortSignal): boolean {
  try {
    new NativeRequest('http://localhost/', { signal })
    return true
  } catch {
    return false
  }
}

class JsdomSafeRequest extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    const signal = init?.signal
    if (signal && !acceptsSignal(signal)) {
      super(input, { ...init, signal: undefined })
      Object.defineProperty(this, 'signal', { value: signal, configurable: true })
    } else {
      super(input, init)
    }
  }
}

globalThis.Request = JsdomSafeRequest as typeof Request

// Node 25+ exposes its own file-backed `localStorage` global, which shadows jsdom's. Files running in parallel
// forks then share one store and leak keys into each other (flaky "guide-pending" style assertions). Use jsdom's
// per-environment in-memory storage instead.
const jsdomWindow = (globalThis as { jsdom?: { window: Window } }).jsdom?.window
if (jsdomWindow) {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, name, {
      value: jsdomWindow[name],
      configurable: true,
      writable: true,
    })
  }
}
