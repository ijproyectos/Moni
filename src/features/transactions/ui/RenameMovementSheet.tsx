import { useState } from 'react'
import { toUserMessage } from '@/shared/lib/errors'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { NameForm } from '@/shared/ui/NameForm'
import { useToast } from '@/shared/ui/toastContext'
import { useRenameTransaction } from '../api/useTransactions'
import type { Transaction } from '../domain/transaction'

/**
 * Movements paid from savings cannot change amount or account (the withdrawal is tied to them), but their
 * name can: this sheet sends the name only.
 */
export function RenameMovementSheet({
  transaction,
  onClose,
}: {
  transaction: Transaction
  onClose: () => void
}) {
  const rename = useRenameTransaction()
  const toast = useToast()
  const [error, setError] = useState<string | null>(null)

  async function save(name: string) {
    setError(null)
    try {
      await rename.mutateAsync({ id: transaction.id, note: name === '' ? null : name })
      toast.show('Nombre actualizado')
      onClose()
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  return (
    <BottomSheet title="Cambiar nombre" onClose={onClose}>
      <NameForm
        label="Nombre"
        placeholder="Ej: Supermercado, alquiler"
        initialValue={transaction.note ?? ''}
        maxLength={200}
        isSubmitting={rename.isPending}
        submitError={error}
        onSubmit={(name) => void save(name)}
      />
    </BottomSheet>
  )
}
