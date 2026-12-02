import { describe, expect, it } from 'vitest'
import { MAX_PDF_BYTES, PdfError, isPdfFile, preparePdf } from './receiptPdf'

describe('isPdfFile', () => {
  it('detects PDFs by type, or by extension when the type is empty', () => {
    expect(isPdfFile({ type: 'application/pdf' })).toBe(true)
    expect(isPdfFile({ type: '', name: 'Factura.PDF' })).toBe(true)
    expect(isPdfFile({ type: 'image/jpeg', name: 'a.jpg' })).toBe(false)
    expect(isPdfFile({ type: 'image/png', name: 'a.pdf' })).toBe(false)
  })
})

describe('preparePdf', () => {
  it('returns the base64 untouched, without the data: prefix', async () => {
    const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    const out = await preparePdf(file, async () => 'data:application/pdf;base64,QUJD')
    expect(out).toEqual({ base64: 'QUJD', mediaType: 'application/pdf', bytes: file.size })
  })

  it('rejects over the cap but accepts exactly the cap', async () => {
    const read = async () => 'data:application/pdf;base64,QUJD'
    await expect(
      preparePdf({ size: MAX_PDF_BYTES + 1, type: 'application/pdf' } as Blob, read),
    ).rejects.toMatchObject({ code: 'pdf_too_large' })
    await expect(
      preparePdf({ size: MAX_PDF_BYTES, type: 'application/pdf' } as Blob, read),
    ).resolves.toMatchObject({ base64: 'QUJD' })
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
