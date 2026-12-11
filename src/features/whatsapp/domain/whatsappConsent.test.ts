import {
  readWhatsappConsent,
  revokeWhatsappConsent,
  whatsappConsentKey,
  writeWhatsappConsent,
} from './whatsappConsent'

describe('whatsappConsent', () => {
  beforeEach(() => localStorage.clear())

  it('is per user, versioned and starts with "moni" so the account wipe clears it', () => {
    expect(whatsappConsentKey('u1').startsWith('moni')).toBe(true)
    expect(readWhatsappConsent('u1')).toBe(false)
    writeWhatsappConsent('u1')
    expect(readWhatsappConsent('u1')).toBe(true)
    expect(readWhatsappConsent('u2')).toBe(false)
    revokeWhatsappConsent('u1')
    expect(readWhatsappConsent('u1')).toBe(false)
  })

  it('ignores a stored record from another version and corrupt values', () => {
    localStorage.setItem(whatsappConsentKey('u1'), JSON.stringify({ version: 0 }))
    expect(readWhatsappConsent('u1')).toBe(false)
    localStorage.setItem(whatsappConsentKey('u1'), '{not json')
    expect(readWhatsappConsent('u1')).toBe(false)
  })

  it('is independent of the AI consent key', () => {
    expect(whatsappConsentKey('u1')).not.toContain('aiConsent')
  })
})
