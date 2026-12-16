import { describe, expect, it } from 'vitest'
import { MAX_PDF_BYTES, PdfError, hasPdfSignature, isPdfFile, preparePdf, validateReceiptFile } from './receiptPdf'

describe('isPdfFile', () => {
  it('detects PDFs by type, or by extension when the type is empty', () => {
    expect(isPdfFile({ type: 'application/pdf' })).toBe(true)
    expect(isPdfFile({ type: '', name: 'Factura.PDF' })).toBe(true)
    expect(isPdfFile({ type: 'image/jpeg', name: 'a.jpg' })).toBe(false)
    expect(isPdfFile({ type: 'image/png', name: 'a.pdf' })).toBe(false)
  })
})

describe('validateReceiptFile', () => {
  const f = (type: string, size = 100, name = 'x') => ({ type, size, name })
  it('accepts PDF, JPEG, PNG and WEBP', () => {
    for (const type of ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']) {
      expect(validateReceiptFile(f(type))).toBeNull()
    }
    expect(validateReceiptFile(f('', 100, 'factura.PDF'))).toBeNull()
  })
  it('rejects other types', () => {
    for (const type of ['application/zip', 'text/plain', 'image/gif', '']) {
      expect(validateReceiptFile(f(type))).toBe('unsupported_file')
    }
  })
  it('caps a PDF at 5 MB, exactly the cap is fine', () => {
    expect(validateReceiptFile(f('application/pdf', MAX_PDF_BYTES))).toBeNull()
    expect(validateReceiptFile(f('application/pdf', MAX_PDF_BYTES + 1))).toBe('pdf_too_large')
  })
})

describe('hasPdfSignature', () => {
  it('matches only base64 that decodes to "%PDF-"', () => {
    expect(hasPdfSignature(btoa('%PDF-1.7 ...'))).toBe(true)
    expect(hasPdfSignature(btoa('PK\u0003\u0004'))).toBe(false)
    expect(hasPdfSignature('')).toBe(false)
  })
})

describe('preparePdf', () => {
  it('returns the base64 untouched, without the data: prefix', async () => {
    const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    const out = await preparePdf(file, async () => 'data:application/pdf;base64,JVBERi0xLjQ=')
    expect(out).toEqual({ base64: 'JVBERi0xLjQ=', mediaType: 'application/pdf', bytes: file.size })
  })

  it('rejects over the cap but accepts exactly the cap', async () => {
    const read = async () => 'data:application/pdf;base64,JVBERi0xLjQ='
    await expect(
      preparePdf({ size: MAX_PDF_BYTES + 1, type: 'application/pdf' } as Blob, read),
    ).rejects.toMatchObject({ code: 'pdf_too_large' })
    await expect(
      preparePdf({ size: MAX_PDF_BYTES, type: 'application/pdf' } as Blob, read),
    ).resolves.toMatchObject({ base64: 'JVBERi0xLjQ=' })
  })

  it('rejects a file without the %PDF- signature', async () => {
    await expect(
      preparePdf(new Blob(['x']), async () => 'data:application/pdf;base64,QUJD'),
    ).rejects.toMatchObject({ code: 'pdf_not_readable' })
  })

  it('maps read failures and empty payloads to pdf_not_readable', async () => {
    const file = new Blob(['x'])
    await expect(
      preparePdf(file, async () => {
        throw new Error('boom')
      }),
    ).rejects.toBeInstanceOf(PdfError)
    await expect(preparePdf(file, async () => 'data:application/pdf;base64,')).rejects.toMatchObject({
      code: 'pdf_not_readable',
    })
  })
})
