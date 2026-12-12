import {
  buildKapsoSendBody,
  computeKapsoSignature,
  kapsoMessagesUrl,
  normalizeWhatsAppNumber,
  parseKapsoEvent,
  parseKapsoPayload,
  timingSafeEqualStrings,
  verifyKapsoSignature,
} from './lib.ts'

const textEvent = (overrides: Record<string, unknown> = {}, messageOverrides: Record<string, unknown> = {}) => ({
  message: {
    id: 'wamid.ABC',
    timestamp: '1730092800',
    type: 'text',
    from: '16315551181',
    text: { body: 'almuerzo 2500' },
    kapso: { direction: 'inbound', content: 'almuerzo 2500' },
    ...messageOverrides,
  },
  conversation: { id: 'c1', contact_name: 'Test', phone_number: '+16315551181' },
  is_new_conversation: false,
  phone_number_id: '1514110878447723',
  ...overrides,
})

describe('timingSafeEqualStrings', () => {
  it('compares equal, different and different-length strings', () => {
    expect(timingSafeEqualStrings('abc', 'abc')).toBe(true)
    expect(timingSafeEqualStrings('abc', 'abd')).toBe(false)
    expect(timingSafeEqualStrings('abc', 'ab')).toBe(false)
  })
})

describe('computeKapsoSignature / verifyKapsoSignature', () => {
  const secret = 'whsec_test'
  const body = JSON.stringify(textEvent())

  it('produces lowercase hex HMAC-SHA256 (known vector)', async () => {
    // RFC 4231-style check computed independently: HMAC-SHA256(key="key", "The quick brown fox jumps over the lazy dog")
    expect(await computeKapsoSignature('key', 'The quick brown fox jumps over the lazy dog')).toBe(
      'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
    )
  })

  it('accepts a valid signature', async () => {
    expect(await verifyKapsoSignature(secret, body, await computeKapsoSignature(secret, body))).toBe(true)
  })

  it('rejects wrong secret, missing header, different length and altered body', async () => {
    const signature = await computeKapsoSignature(secret, body)
    expect(await verifyKapsoSignature('other', body, signature)).toBe(false)
    expect(await verifyKapsoSignature(secret, body, null)).toBe(false)
    expect(await verifyKapsoSignature(secret, body, signature.slice(0, -2))).toBe(false)
    expect(await verifyKapsoSignature(secret, body + ' ', signature)).toBe(false)
    expect(await verifyKapsoSignature(secret, body, 'z'.repeat(signature.length))).toBe(false)
  })
})

describe('normalizeWhatsAppNumber', () => {
  it('keeps digits only', () => {
    expect(normalizeWhatsAppNumber('+54 9 11 3880-7642')).toBe('5491138807642')
    expect(normalizeWhatsAppNumber('16315551181')).toBe('16315551181')
    expect(normalizeWhatsAppNumber('whatsapp:+5491138807642')).toBe('5491138807642')
  })
})

describe('parseKapsoEvent', () => {
  it('parses a direct text message', () => {
    expect(parseKapsoEvent(textEvent())).toEqual({
      kind: 'message',
      message: { messageId: 'wamid.ABC', waId: '16315551181', body: 'almuerzo 2500', phoneNumberId: '1514110878447723' },
    })
  })

  it('falls back to conversation.phone_number when from is missing', () => {
    const event = textEvent({}, { from: undefined })
    expect(parseKapsoEvent(event)).toMatchObject({ kind: 'message', message: { waId: '16315551181' } })
  })

  it('reports no_phone when only a BSUID is present', () => {
    const event = textEvent({ conversation: { id: 'c1' } }, { from: undefined, from_user_id: 'US.13491208655302741918' })
    expect(parseKapsoEvent(event)).toEqual({ kind: 'no_phone' })
  })

  it('keeps non-text messages with a null body so the core can answer', () => {
    const event = textEvent({}, { type: 'image', text: undefined })
    expect(parseKapsoEvent(event)).toMatchObject({ kind: 'message', message: { body: null } })
  })

  it('ignores outbound events and garbage', () => {
    expect(parseKapsoEvent(textEvent({}, { kapso: { direction: 'outbound' } }))).toEqual({ kind: 'ignored' })
    expect(parseKapsoEvent(null)).toEqual({ kind: 'ignored' })
    expect(parseKapsoEvent({ message: 'x' })).toEqual({ kind: 'ignored' })
    expect(parseKapsoEvent(textEvent({ phone_number_id: undefined }))).toEqual({ kind: 'ignored' })
  })
})

describe('parseKapsoPayload', () => {
  it('parses a direct event', () => {
    const payload = parseKapsoPayload(JSON.stringify(textEvent()), 'whatsapp.message.received')
    expect(payload?.results).toHaveLength(1)
    expect(payload?.results[0].kind).toBe('message')
  })

  it('processes every item of a batch', () => {
    const body = JSON.stringify({
      type: 'whatsapp.message.received',
      batch: true,
      data: [textEvent(), textEvent({}, { id: 'wamid.DEF' })],
    })
    const payload = parseKapsoPayload(body, 'whatsapp.message.received')
    expect(payload?.results.map((r) => r.kind)).toEqual(['message', 'message'])
  })

  it('ignores other events and rejects invalid JSON', () => {
    expect(parseKapsoPayload(JSON.stringify(textEvent()), 'whatsapp.message.sent')?.results).toEqual([
      { kind: 'ignored' },
    ])
    expect(parseKapsoPayload('not json', null)).toBeNull()
    expect(parseKapsoPayload('[]', null)).toBeNull()
  })
})

describe('kapsoMessagesUrl / buildKapsoSendBody', () => {
  it('builds the proxy url and the outgoing text body', () => {
    expect(kapsoMessagesUrl('1514110878447723')).toBe(
      'https://api.kapso.ai/meta/whatsapp/v24.0/1514110878447723/messages',
    )
    expect(buildKapsoSendBody('16315551181', 'hola')).toEqual({
      messaging_product: 'whatsapp',
      to: '16315551181',
      type: 'text',
      text: { body: 'hola' },
    })
  })
})
