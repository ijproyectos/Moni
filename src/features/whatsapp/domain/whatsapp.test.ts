import {
  formatCountdown,
  formatWhatsappNumber,
  parseLinkCode,
  parseWhatsAppStatus,
  secondsLeft,
  whatsappErrorMessage,
  whatsappLink,
  whatsappNumber,
} from './whatsapp'

describe('whatsapp domain', () => {
  it('reads the status row and treats anything unexpected as not linked', () => {
    expect(parseWhatsAppStatus([{ linked: true, phone_last4: '1234', linked_at: '2027-01-01T00:00:00Z' }])).toEqual({
      linked: true,
      phoneLast4: '1234',
      linkedAt: '2027-01-01T00:00:00Z',
    })
    const none = { linked: false, phoneLast4: null, linkedAt: null }
    expect(parseWhatsAppStatus([{ linked: false, phone_last4: null, linked_at: null }])).toEqual(none)
    expect(parseWhatsAppStatus(null)).toEqual(none)
    expect(parseWhatsAppStatus([])).toEqual(none)
  })

  it('reads the code row and rejects unusable shapes', () => {
    expect(parseLinkCode([{ code: 'ABCD2345', expires_at: '2027-01-01T00:10:00Z' }])).toEqual({
      code: 'ABCD2345',
      expiresAt: '2027-01-01T00:10:00Z',
    })
    expect(parseLinkCode([{ code: '', expires_at: '2027-01-01T00:10:00Z' }])).toBeNull()
    expect(parseLinkCode([{ code: 'ABCD2345', expires_at: 'nope' }])).toBeNull()
    expect(parseLinkCode(null)).toBeNull()
  })

  it('normalizes the configured number to digits and builds the wa.me link with the command typed', () => {
    expect(whatsappNumber('+54 9 11 5555-6666')).toBe('5491155556666')
    expect(whatsappNumber('')).toBe('')
    expect(whatsappNumber(undefined)).toBe('')
    expect(formatWhatsappNumber('5491155556666')).toBe('+5491155556666')
    expect(formatWhatsappNumber('')).toBe('')
    expect(whatsappLink('5491155556666', 'ABCD2345')).toBe('https://wa.me/5491155556666?text=VINCULAR%20ABCD2345')
  })

  it('counts down in whole seconds and never goes negative', () => {
    const now = Date.parse('2027-01-01T00:00:00Z')
    expect(secondsLeft('2027-01-01T00:10:00Z', now)).toBe(600)
    expect(secondsLeft('2026-12-31T23:59:00Z', now)).toBe(0)
    expect(formatCountdown(600)).toBe('10:00')
    expect(formatCountdown(65)).toBe('1:05')
    expect(formatCountdown(-3)).toBe('0:00')
  })

  it('maps the RPC error codes to Spanish and falls back to the app-wide message', () => {
    expect(whatsappErrorMessage({ message: 'plus_required' })).toMatch(/Moni Plus/)
    expect(whatsappErrorMessage({ message: 'already_linked' })).toMatch(/Desvinculalo/)
    expect(typeof whatsappErrorMessage(new Error('boom'))).toBe('string')
  })
})
