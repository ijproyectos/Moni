import { beforeEach, describe, expect, it } from 'vitest'
import {
  AI_CONSENT_VERSION,
  aiConsentKey,
  readAiConsent,
  revokeAiConsent,
  writeAiConsent,
} from './aiConsent'

describe('aiConsent', () => {
  beforeEach(() => localStorage.clear())

  it('keys by user and starts with "moni" so the account wipe clears it', () => {
    expect(aiConsentKey('u1')).not.toBe(aiConsentKey('u2'))
    expect(aiConsentKey('u1').startsWith('moni')).toBe(true)
  })

  it('is not granted until accepted, and only for that user', () => {
    expect(readAiConsent('u1')).toBe(false)
    writeAiConsent('u1')
    expect(readAiConsent('u1')).toBe(true)
    expect(readAiConsent('u2')).toBe(false)
  })

  it('a different stored version is not granted', () => {
    localStorage.setItem(aiConsentKey('u1'), JSON.stringify({ version: AI_CONSENT_VERSION + 1 }))
    expect(readAiConsent('u1')).toBe(false)
  })

  it('ignores corrupt values', () => {
    localStorage.setItem(aiConsentKey('u1'), '{nope')
    expect(readAiConsent('u1')).toBe(false)
  })

  it('revoke removes the consent', () => {
    writeAiConsent('u1')
    revokeAiConsent('u1')
    expect(readAiConsent('u1')).toBe(false)
  })
})
