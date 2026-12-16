import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'
import { todayIso } from '@/shared/lib/month'
import { AiError, parseReceipt } from './aiRepository'
import { DownscaleError, downscaleImage } from '../domain/imageDownscale'
import { PdfError, isPdfFile, preparePdf, validateReceiptFile } from '../domain/receiptPdf'

/**
 * Photo -> downscale in the browser (a PDF is read as is) -> parse-receipt -> single-expense draft. Pure query: it does not touch the
 * person's data. `cancel()` aborts the request and resets the mutation (the day's quota use is already spent).
 */
export function useParseReceipt() {
  const controllerRef = useRef<AbortController | null>(null)
  const mutation = useMutation({
    // `strict` is the "Archivo" picker: only PDF/JPEG/PNG/WEBP. Camera photos (e.g. HEIC) skip the type check.
    mutationFn: async ({ file, strict = false }: { file: File; strict?: boolean }) => {
      if (strict) {
        const problem = validateReceiptFile(file)
        if (problem) throw new AiError(problem)
      }
      const controller = new AbortController()
      controllerRef.current = controller
      let image
      try {
        // PDFs skip the canvas downscale: they are sent as they are (size-capped).
        image = isPdfFile(file) ? await preparePdf(file) : await downscaleImage(file)
      } catch (error) {
        if (error instanceof PdfError) throw new AiError(error.code)
        if (error instanceof DownscaleError) {
          throw new AiError(error.code === 'too_large' ? 'image_too_large' : 'image_not_readable')
        }
        throw error
      }
      if (controller.signal.aborted) throw new AiError('cancelled')
      return parseReceipt(image, todayIso(), controller.signal)
    },
  })
  const { reset } = mutation

  const cancel = useCallback(() => {
    controllerRef.current?.abort()
    reset()
  }, [reset])

  // Leaving the screen mid-request must not leave the call (and its result) dangling.
  useEffect(() => () => controllerRef.current?.abort(), [])

  return { ...mutation, cancel }
}
