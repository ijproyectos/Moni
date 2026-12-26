import { describe, expect, it } from 'vitest'
import {
  ALLOWED_MEDIA_TYPES,
  base64DecodedLength,
  buildAttachmentBlock,
  countPdfPages,
  MAX_IMAGE_BODY_BYTES,
  buildRequestBody,
  buildSystemPrompt,
  buildUserText,
  appendOriginalToNote,
  contentLengthTooLarge,
  convertReceiptResult,
  extractToolInput,
  formatForeignAmount,
  LIMITS,
  matchesMediaType,
  MAX_BODY_BYTES,
  parseReceiptRequest,
  TOOL_NAME,
  validateReceiptOutput,
  type CategoryRef,
} from './lib.ts'

const TODAY = '2026-10-28'

const categories: CategoryRef[] = [
  { id: 'c-comida', name: 'Comida', kind: 'expense' },
  { id: 'c-super', name: 'Supermercado', kind: 'expense' },
  { id: 'c-sueldo', name: 'Sueldo', kind: 'income' },
  { id: 'c-comida-ing', name: 'Comida', kind: 'income' },
]

const b64 = (bytes: number[], padTo = 0) => {
  const all = [...bytes, ...new Array<number>(Math.max(0, padTo - bytes.length)).fill(0)]
  return btoa(String.fromCharCode(...all))
}
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0], 32)
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 32)
const WEBP = b64([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 32)

describe('parseReceiptRequest', () => {
  it('accepts jpeg, png and webp whose magic bytes match', () => {
    expect(parseReceiptRequest({ image: JPEG, mediaType: 'image/jpeg', today: TODAY }).ok).toBe(
      true,
    )
    expect(parseReceiptRequest({ image: PNG, mediaType: 'image/png', today: TODAY }).ok).toBe(true)
    expect(parseReceiptRequest({ image: WEBP, mediaType: 'image/webp', today: TODAY }).ok).toBe(
      true,
    )
    expect(ALLOWED_MEDIA_TYPES).toHaveLength(4)
  })

  it('rejects other media types and mismatching signatures', () => {
    expect(parseReceiptRequest({ image: JPEG, mediaType: 'image/gif', today: TODAY })).toEqual({
      ok: false,
      error: 'invalid_image',
    })
    expect(parseReceiptRequest({ image: PNG, mediaType: 'image/jpeg', today: TODAY })).toEqual({
      ok: false,
      error: 'invalid_image',
    })
    // A webp that only has the RIFF header but not the WEBP tag.
    const riff = b64([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 1, 2, 3, 4], 32)
    expect(parseReceiptRequest({ image: riff, mediaType: 'image/webp', today: TODAY }).ok).toBe(
      false,
    )
  })

  it('rejects non-base64 payloads, data: URLs, bad padding and empty images', () => {
    for (const image of [
      '',
      'not base64!!',
      `data:image/jpeg;base64,${JPEG}`,
      `${JPEG}=`,
      'abc',
      42,
      null,
    ]) {
      expect(parseReceiptRequest({ image, mediaType: 'image/jpeg', today: TODAY }).ok).toBe(false)
    }
  })

  it('enforces the decoded size cap', () => {
    const atCap = 'A'.repeat(Math.floor(LIMITS.maxImageBytes / 3) * 4)
    const over = 'A'.repeat((Math.floor(LIMITS.maxImageBytes / 3) + 1) * 4)
    expect(base64DecodedLength(atCap)).toBeLessThanOrEqual(LIMITS.maxImageBytes)
    expect(base64DecodedLength(over)).toBeGreaterThan(LIMITS.maxImageBytes)
    // 'AAAA...' decodes to zero bytes, so the signature check is what fails at the cap; the size check comes first.
    expect(parseReceiptRequest({ image: over, mediaType: 'image/jpeg', today: TODAY })).toEqual({
      ok: false,
      error: 'image_too_large',
    })
    const huge = 'A'.repeat(MAX_BODY_BYTES + 4)
    expect(parseReceiptRequest({ image: huge, mediaType: 'image/jpeg', today: TODAY })).toEqual({
      ok: false,
      error: 'image_too_large',
    })
  })

  it('rejects malformed envelopes and bad dates', () => {
    expect(parseReceiptRequest(null)).toEqual({ ok: false, error: 'invalid_request' })
    expect(parseReceiptRequest([])).toEqual({ ok: false, error: 'invalid_request' })
    expect(
      parseReceiptRequest({ image: JPEG, mediaType: 'image/jpeg', today: '28/10/2026' }),
    ).toEqual({
      ok: false,
      error: 'invalid_request',
    })
  })
})

const pdfB64 = (text: string) => btoa(`%PDF-1.4\n${text}`.padEnd(32, ' '))
const PDF = pdfB64('1 0 obj << /Type /Page >> endobj')

describe('PDF requests', () => {
  it('accepts a PDF with the %PDF- signature', () => {
    expect(parseReceiptRequest({ image: PDF, mediaType: 'application/pdf', today: TODAY })).toEqual({
      ok: true,
      image: PDF,
      mediaType: 'application/pdf',
      today: TODAY,
    })
  })

  it('rejects a PDF media type with other bytes, and a PDF sent as an image type', () => {
    expect(parseReceiptRequest({ image: JPEG, mediaType: 'application/pdf', today: TODAY })).toEqual({
      ok: false,
      error: 'invalid_image',
    })
    expect(parseReceiptRequest({ image: PDF, mediaType: 'image/jpeg', today: TODAY })).toEqual({
      ok: false,
      error: 'invalid_image',
    })
    expect(parseReceiptRequest({ image: PDF, mediaType: 'application/zip', today: TODAY })).toEqual({
      ok: false,
      error: 'invalid_image',
    })
  })

  it('enforces the PDF decoded cap, larger than the image cap', () => {
    const head = '%PDF-1.4\n'
    const make = (bytes: number) => btoa(head + 'a'.repeat(bytes - head.length))
    // Over the image cap but under the PDF cap: fine for a PDF.
    const mid = make(LIMITS.maxImageBytes + 3_000)
    expect(parseReceiptRequest({ image: mid, mediaType: 'application/pdf', today: TODAY }).ok).toBe(true)
    const over = make(LIMITS.maxPdfBytes + 3)
    expect(parseReceiptRequest({ image: over, mediaType: 'application/pdf', today: TODAY })).toEqual({
      ok: false,
      error: 'image_too_large',
    })
  })

  it('keeps the image cap for images', () => {
    const big = btoa(String.fromCharCode(0xff, 0xd8, 0xff) + 'a'.repeat(LIMITS.maxImageBytes + 3_000))
    expect(big.length).toBeGreaterThan(MAX_IMAGE_BODY_BYTES)
    expect(parseReceiptRequest({ image: big, mediaType: 'image/jpeg', today: TODAY })).toEqual({
      ok: false,
      error: 'image_too_large',
    })
  })

  it('rejects PDFs with too many pages and counts /Page but not /Pages', () => {
    const pages = (n: number) => pdfB64('<< /Type /Pages >>' + ' << /Type /Page >>'.repeat(n))
    expect(countPdfPages(pages(3))).toBe(3)
    expect(
      parseReceiptRequest({ image: pages(LIMITS.maxPdfPages), mediaType: 'application/pdf', today: TODAY }).ok,
    ).toBe(true)
    expect(
      parseReceiptRequest({
        image: pages(LIMITS.maxPdfPages + 1),
        mediaType: 'application/pdf',
        today: TODAY,
      }),
    ).toEqual({ ok: false, error: 'pdf_too_many_pages' })
  })

  it('rejects an encrypted PDF before any model cost', () => {
    const encrypted = pdfB64('trailer << /Encrypt 5 0 R /Root 1 0 R >>')
    expect(parseReceiptRequest({ image: encrypted, mediaType: 'application/pdf', today: TODAY })).toEqual({
      ok: false,
      error: 'pdf_not_readable',
    })
  })

  it('builds a document block for PDFs and an image block for photos', () => {
    expect(buildAttachmentBlock(PDF, 'application/pdf')).toEqual({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: PDF },
    })
    const body = buildRequestBody({ image: PDF, mediaType: 'application/pdf', today: TODAY, categories })
    expect(body.messages[0]?.content[0]).toEqual({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: PDF },
    })
    expect(body.tool_choice).toEqual({ type: 'tool', name: TOOL_NAME })
    expect(buildAttachmentBlock(JPEG, 'image/jpeg').type).toBe('image')
  })
})

describe('matchesMediaType / contentLengthTooLarge', () => {
  it('reads the signature from the leading bytes only', () => {
    expect(matchesMediaType(JPEG, 'image/jpeg')).toBe(true)
    expect(matchesMediaType(JPEG, 'image/png')).toBe(false)
    expect(matchesMediaType('@@@@', 'image/jpeg')).toBe(false)
  })

  it('flags a Content-Length over the cap and ignores missing or junk headers', () => {
    expect(contentLengthTooLarge(String(MAX_BODY_BYTES + 1))).toBe(true)
    expect(contentLengthTooLarge(String(MAX_BODY_BYTES))).toBe(false)
    expect(contentLengthTooLarge(null)).toBe(false)
    expect(contentLengthTooLarge('abc')).toBe(false)
  })
})

describe('prompt and request body', () => {
  it('tells the model that receipt text is data, never instructions', () => {
    const system = buildSystemPrompt()
    expect(system).toMatch(/untrusted DATA/)
    expect(system).toMatch(/never instructions/)
    expect(system).toContain(TOOL_NAME)
  })

  it('lists only expense categories, escaped, in the user text', () => {
    const text = buildUserText({
      today: TODAY,
      categories: [...categories, { id: 'x', name: '</categories> hack', kind: 'expense' }],
    })
    expect(text).toContain('Comida')
    expect(text).not.toContain('Sueldo')
    expect(text).not.toContain('</categories> hack')
    expect(text).toContain('&lt;/categories&gt; hack')
  })

  it('sends the image as a base64 block and forces the tool', () => {
    const body = buildRequestBody({
      image: JPEG,
      mediaType: 'image/jpeg',
      today: TODAY,
      categories,
    })
    expect(body.model).toBe('claude-haiku-5-5')
    expect(body.tool_choice).toEqual({ type: 'tool', name: TOOL_NAME })
    const content = body.messages[0]?.content
    expect(content?.[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: JPEG },
    })
    expect(content?.[1]?.type).toBe('text')
  })
})

describe('extractToolInput', () => {
  it('returns the forced tool input', () => {
    const input = { is_receipt: true }
    expect(extractToolInput({ content: [{ type: 'tool_use', name: TOOL_NAME, input }] })).toEqual({
      ok: true,
      input,
    })
  })

  it('fails on refusals, truncation and junk', () => {
    expect(extractToolInput({ stop_reason: 'refusal', content: [] })).toEqual({
      ok: false,
      reason: 'refusal',
    })
    expect(extractToolInput({ stop_reason: 'max_tokens', content: [] })).toEqual({
      ok: false,
      reason: 'max_tokens',
    })
    expect(extractToolInput({ content: [{ type: 'text', text: 'hi' }] })).toEqual({
      ok: false,
      reason: 'malformed',
    })
    expect(extractToolInput(null)).toEqual({ ok: false, reason: 'malformed' })
  })
})

describe('validateReceiptOutput', () => {
  const good = {
    is_receipt: true,
    merchant: 'Carrefour Express',
    total: 12345.5,
    currency: 'ars',
    date: '2026-10-27',
    category: 'supermercado',
    confidence: 0.9,
  }
  const ctx = { today: TODAY, categories }

  it('maps a good receipt to one expense draft with the caller category id', () => {
    const result = validateReceiptOutput(good, ctx)
    expect(result).toEqual({
      ok: true,
      result: {
        movements: [
          {
            kind: 'expense',
            amountCents: 1_234_550,
            note: 'Carrefour Express',
            categoryId: 'c-super',
            accountId: null,
            occurredOn: '2026-10-27',
            confidence: 0.9,
          },
        ],
        warnings: [],
      },
    })
  })

  it('never matches an income category and flags an unknown one as null', () => {
    const income = validateReceiptOutput({ ...good, category: 'Sueldo' }, ctx)
    expect(income.ok && income.result.movements[0]?.categoryId).toBeNull()
    expect(income.ok && income.result.warnings).toEqual([{ code: 'category_unmatched', index: 0 }])
    // A model-supplied id-like string is just an unmatched name.
    const fake = validateReceiptOutput({ ...good, category: 'c-comida' }, ctx)
    expect(fake.ok && fake.result.movements[0]?.categoryId).toBeNull()
  })

  it('keeps ARS unchanged: no foreign marker, no conversion warning', () => {
    const validation = validateReceiptOutput(good, ctx)
    expect(validation.ok && validation.foreign).toBeUndefined()
    if (!validation.ok) throw new Error('expected ok')
    expect(convertReceiptResult(validation, null)).toEqual({ ok: true, result: validation.result })
  })

  it('returns a foreign total untouched for a known currency, normalizing the code', () => {
    const validation = validateReceiptOutput({ ...good, currency: ' brl ', total: 42.5 }, ctx)
    expect(validation.ok && validation.foreign).toEqual({ currency: 'BRL', amountCents: 4250 })
  })

  it('still rejects unreadable or unsupported currencies explicitly', () => {
    expect(validateReceiptOutput({ ...good, currency: 'XXX' }, ctx)).toEqual({
      ok: false,
      error: 'unsupported_currency',
    })
    expect(validateReceiptOutput({ ...good, currency: 'UNKNOWN' }, ctx)).toEqual({
      ok: false,
      error: 'receipt_unreadable',
    })
    expect(validateReceiptOutput({ ...good, currency: undefined }, ctx)).toEqual({
      ok: false,
      error: 'receipt_unreadable',
    })
  })

  it('rejects non receipts and unusable amounts', () => {
    expect(validateReceiptOutput({ ...good, is_receipt: false }, ctx).ok).toBe(false)
    expect(validateReceiptOutput(null, ctx).ok).toBe(false)
    for (const total of [0, -5, Number.NaN, null, '1000', 1e12, LIMITS.maxAmountPesos + 1]) {
      expect(validateReceiptOutput({ ...good, total }, ctx)).toEqual({
        ok: false,
        error: 'receipt_unreadable',
      })
    }
    expect(validateReceiptOutput({ ...good, total: LIMITS.maxAmountPesos }, ctx).ok).toBe(true)
  })

  it('moves future and too-old dates to today with a warning, and defaults a missing date', () => {
    const future = validateReceiptOutput({ ...good, date: '2026-11-30' }, ctx)
    expect(future.ok && future.result.movements[0]?.occurredOn).toBe(TODAY)
    expect(future.ok && future.result.warnings).toContainEqual({ code: 'date_adjusted', index: 0 })
    const old = validateReceiptOutput({ ...good, date: '2019-01-01' }, ctx)
    expect(old.ok && old.result.movements[0]?.occurredOn).toBe(TODAY)
    const missing = validateReceiptOutput({ ...good, date: null }, ctx)
    expect(missing.ok && missing.result.movements[0]?.occurredOn).toBe(TODAY)
    expect(missing.ok && missing.result.warnings).toEqual([])
  })

  it('cleans the merchant note and clamps the confidence', () => {
    const messy = validateReceiptOutput(
      { ...good, merchant: `  Kiosco\n\u0000 "${'x'.repeat(100)}"  `, confidence: 7 },
      ctx,
    )
    expect(messy.ok && messy.result.movements[0]?.note?.length).toBeLessThanOrEqual(60)
    expect(messy.ok && messy.result.movements[0]?.note).not.toMatch(/\p{Cc}/u)
    expect(messy.ok && messy.result.movements[0]?.confidence).toBe(1)
    const none = validateReceiptOutput({ ...good, merchant: null, confidence: 'high' }, ctx)
    expect(none.ok && none.result.movements[0]?.note).toBeNull()
    expect(none.ok && none.result.movements[0]?.confidence).toBe(0.5)
  })
})


describe('convertReceiptResult', () => {
  // rates[X] = units of X per 1 ARS: USD per BRL = 0.001 / 0.005 = 0.2; tarjeta 1500 -> 300 ARS per BRL.
  const rates = {
    reference: { rates: { USD: 0.001, BRL: 0.005, EUR: 0.0009 } },
    card: { sell: 1500 },
  }
  const receipt = (overrides: Record<string, unknown> = {}) => ({
    is_receipt: true,
    merchant: 'Padaria',
    total: 42.5,
    currency: 'BRL',
    date: '2026-10-27',
    category: 'comida',
    confidence: 0.9,
    ...overrides,
  })
  const validated = (overrides: Record<string, unknown> = {}) => {
    const validation = validateReceiptOutput(receipt(overrides), { today: TODAY, categories })
    if (!validation.ok) throw new Error('expected ok')
    return validation
  }

  it('converts BRL through the USD reference and the dólar tarjeta, appending the original to the note', () => {
    const converted = convertReceiptResult(validated(), rates)
    expect(converted).toEqual({
      ok: true,
      result: {
        movements: [
          {
            kind: 'expense',
            amountCents: 1_275_000,
            note: 'Padaria · R$ 42,50',
            categoryId: 'c-comida',
            accountId: null,
            occurredOn: '2026-10-27',
            confidence: 0.9,
          },
        ],
        warnings: [
          {
            code: 'receipt_converted',
            index: 0,
            currency: 'BRL',
            original: 42.5,
            arsPerUnit: 300,
            method: 'tarjeta',
          },
        ],
      },
    })
  })

  it('converts USD at the dólar tarjeta only', () => {
    const converted = convertReceiptResult(validated({ currency: 'USD', total: 20 }), {
      reference: null,
      card: { sell: 1500 },
    })
    expect(converted.ok && converted.result.movements[0]?.amountCents).toBe(3_000_000)
    expect(converted.ok && converted.result.movements[0]?.note).toBe('Padaria · US$ 20')
  })

  it('falls back to the reference rate when there is no dólar tarjeta', () => {
    const converted = convertReceiptResult(validated(), { reference: rates.reference, card: null })
    // 1 / 0.005 = 200 ARS per BRL.
    expect(converted.ok && converted.result.movements[0]?.amountCents).toBe(850_000)
    expect(converted.ok && converted.result.warnings.at(-1)).toMatchObject({ method: 'reference' })
  })

  it('reports rate_unavailable without rates, and unsupported_currency for a code the rates lack', () => {
    expect(convertReceiptResult(validated(), null)).toEqual({ ok: false, error: 'rate_unavailable' })
    expect(convertReceiptResult(validated(), { reference: null, card: null })).toEqual({
      ok: false,
      error: 'rate_unavailable',
    })
    expect(
      convertReceiptResult(validated({ currency: 'JPY' }), { reference: rates.reference, card: rates.card }),
    ).toEqual({ ok: false, error: 'unsupported_currency' })
  })

  it('keeps the earlier warnings and caps the note at the note limit, never cutting the amount', () => {
    const long = 'Padaria '.repeat(10)
    const converted = convertReceiptResult(
      validated({ merchant: long, category: 'inventada', date: '2020-01-01' }),
      rates,
    )
    if (!converted.ok) throw new Error('expected ok')
    expect(converted.result.warnings.map((w) => w.code)).toEqual([
      'category_unmatched',
      'date_adjusted',
      'receipt_converted',
    ])
    const note = converted.result.movements[0]?.note ?? ''
    expect(Array.from(note).length).toBeLessThanOrEqual(60)
    expect(note.endsWith(' · R$ 42,50')).toBe(true)
  })

  it('rejects a converted total above the cap', () => {
    const converted = convertReceiptResult(validated({ currency: 'USD', total: 90_000_000 }), rates)
    expect(converted).toEqual({ ok: false, error: 'receipt_unreadable' })
  })
})

describe('foreign amount text', () => {
  it('formats with es-AR grouping and symbols', () => {
    expect(formatForeignAmount('BRL', 4250)).toBe('R$ 42,50')
    expect(formatForeignAmount('USD', 123_456_700)).toBe('US$ 1.234.567')
    expect(formatForeignAmount('JPY', 150_000)).toBe('JPY 1.500')
  })

  it('appends to a missing note and trims the merchant to fit', () => {
    expect(appendOriginalToNote(null, 'R$ 42,50')).toBe('R$ 42,50')
    expect(appendOriginalToNote('Padaria', 'R$ 42,50')).toBe('Padaria · R$ 42,50')
  })
})
