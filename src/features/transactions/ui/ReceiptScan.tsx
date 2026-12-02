import { useState } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { useDefaultAccountId } from '@/features/accounts/api/useDefaultAccount'
import type { useParseReceipt } from '@/features/ai/api/useParseReceipt'
import { warningsNotice, type ParseResponse } from '@/features/ai/domain/draft'
import { useCategories } from '@/features/categories/api/useCategories'
import { PlusPromoDialog } from '@/features/plus/ui/PlusPromoDialog'
import { isPlusRequired, toUserMessage } from '@/shared/lib/errors'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { prepareDrafts } from '../domain/prepareDrafts'
import { DraftConfirmation } from './DraftConfirmation'
import { ReceiptScanPreview } from './ReceiptScanPreview'

interface ReceiptScanProps {
  scan: ReturnType<typeof useParseReceipt>
  /** The photo being read, shown under the scan sweep while it is analyzed. */
  file: File | null
  /** Opens the camera / file picker again. */
  onRetry: () => void
  onClose: () => void
}

/**
 * "Sacar foto": analyzing state (with cancel), error state, and the shared confirmation list prefilled from the
 * receipt. Nothing is saved until the person taps "Guardar" in the list.
 */
export function ReceiptScan({ scan, file, onRetry, onClose }: ReceiptScanProps) {
  const accountsQuery = useAccounts()
  const defaultAccount = useDefaultAccountId()

  function cancel() {
    scan.cancel()
    onClose()
  }

  if (scan.isError && isPlusRequired(scan.error)) {
    return <PlusPromoDialog feature="photo" onClose={onClose} />
  }

  if (scan.isError) {
    return (
      <BottomSheet title="No pudimos leer la factura" onClose={onClose}>
        <p role="alert" className="text-[16px] leading-6 text-expense">
          {toUserMessage(scan.error)}
        </p>
        <Button variant="dark" className="mt-4" onClick={onRetry}>
          Probar con otra foto
        </Button>
        <div className="mt-1 flex justify-center">
          <Button variant="ghost" onClick={onClose}>
            Cerrar
          </Button>
        </div>
      </BottomSheet>
    )
  }

  if (scan.isSuccess && !accountsQuery.isLoading && !defaultAccount.isLoading) {
    return <ReceiptConfirmation response={scan.data} onClose={onClose} />
  }

  return (
    <BottomSheet title="Analizando tu factura…" onClose={() => cancel()}>
      <div className="flex flex-col items-center gap-3 text-center">
        <ReceiptScanPreview file={file} />
        <p role="status" className="text-[16px] leading-6 text-text-muted">
          Estoy leyendo el total, la fecha y el comercio. Puede tardar unos segundos.
        </p>
      </div>
      <Button variant="ghost" className="mt-3 w-full" onClick={() => cancel()}>
        Cancelar
      </Button>
    </BottomSheet>
  )
}

function ReceiptConfirmation({
  response,
  onClose,
}: {
  response: ParseResponse
  onClose: () => void
}) {
  const accounts = useAccounts().data ?? []
  const categories = useCategories().data ?? []
  const { defaultAccountId } = useDefaultAccountId()
  // Drafts are computed once: from then on the confirmation list owns (and edits) them.
  const [drafts] = useState(() => prepareDrafts(response, accounts, categories, defaultAccountId))
  const [notice] = useState(() => warningsNotice(response.warnings))
  return <DraftConfirmation initialDrafts={drafts} notice={notice} allowGroupSplit onClose={onClose} />
}
