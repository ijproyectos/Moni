// Client-side handling of a PDF invoice. Unlike photos, a PDF is NOT recompressed: it is read as base64 and sent
// as is (the function forwards it to the model as a document). Plus only: the server enforces it again.

export const PDF_MEDIA_TYPE = 'application/pdf'
/** What the receipt picker offers: photos and PDF invoices. */
export const RECEIPT_ACCEPT = `image/*,${PDF_MEDIA_TYPE}`
/** Largest PDF we send. Keep in sync with `LIMITS.maxPdfBytes` of supabase/functions/parse-receipt/lib.ts. */
export const MAX_PDF_BYTES = 5_000_000

/** Image types accepted by the "Archivo" picker (the photo pipeline downscales them). */
export const FILE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

export type ReceiptFileProblem = 'unsupported_file' | 'pdf_too_large'

/**
 * Pure pre-check of a file picked with "Archivo": PDF, JPEG, PNG or WEBP only, and a PDF within the size cap.
 * Images keep the photo pipeline's own limits (it downscales them). Returns the problem code, or null when fine.
 */
export function validateReceiptFile(file: { type: string; size: number; name?: string }): ReceiptFileProblem | null {
  if (isPdfFile(file)) return file.size > MAX_PDF_BYTES ? 'pdf_too_large' : null
  return (FILE_IMAGE_TYPES as readonly string[]).includes(file.type) ? null : 'unsupported_file'
}

/** True when base64 starts with the "%PDF-" signature (base64 "JVBERi0"). Cheap magic-bytes check, no decoding. */
export function hasPdfSignature(base64: string): boolean {
  return base64.startsWith('JVBERi0')
}

export type PdfErrorCode = 'pdf_too_large' | 'pdf_not_readable'

export class PdfError extends Error {
  constructor(readonly code: PdfErrorCode) {
    super(code)
    this.name = 'PdfError'
  }
}

export interface PreparedPdf {
  /** Raw base64 (no `data:` prefix). */
  base64: string
  mediaType: typeof PDF_MEDIA_TYPE
  bytes: number
}

export function isPdfFile(file: Pick<Blob, 'type'> & { name?: string }): boolean {
  return file.type === PDF_MEDIA_TYPE || (file.type === '' && /\.pdf$/i.test(file.name ?? ''))
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('read_failed'))
    reader.readAsDataURL(file)
  })
}

/** Validates the size and reads the PDF as base64 without touching its bytes. */
export async function preparePdf(
  file: Blob,
  readDataUrl: (file: Blob) => Promise<string> = readAsDataUrl,
): Promise<PreparedPdf> {
  if (file.size > MAX_PDF_BYTES) throw new PdfError('pdf_too_large')
  let dataUrl: string
  try {
    dataUrl = await readDataUrl(file)
  } catch {
    throw new PdfError('pdf_not_readable')
  }
  const comma = dataUrl.indexOf(',')
  const base64 = comma === -1 ? dataUrl : dataUrl.slice(comma + 1)
  if (base64 === '' || !hasPdfSignature(base64)) throw new PdfError('pdf_not_readable')
  return { base64, mediaType: PDF_MEDIA_TYPE, bytes: file.size }
}
