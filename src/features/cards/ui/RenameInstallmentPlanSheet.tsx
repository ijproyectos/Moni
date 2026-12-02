import { useState } from 'react'
import { toUserMessage } from '@/shared/lib/errors'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { NameForm } from '@/shared/ui/NameForm'
import { useToast } from '@/shared/ui/toastContext'
import { useRenameInstallmentPlan } from '../api/useCards'
import { PLAN_NAME_MAX, type InstallmentPlanView } from '../domain/plans'

/** Renames an installment purchase; its cuotas show the new name too. Nothing else about the plan changes. */
export function RenameInstallmentPlanSheet({
  plan,
  onClose,
}: {
  plan: Pick<InstallmentPlanView, 'id' | 'description'>
  onClose: () => void
}) {
  const rename = useRenameInstallmentPlan()
  const toast = useToast()
  const [error, setError] = useState<string | null>(null)

  async function save(name: string) {
    setError(null)
    try {
      await rename.mutateAsync({ planId: plan.id, name })
      toast.show('Nombre actualizado')
      onClose()
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  return (
    <BottomSheet title="Cambiar nombre de la compra" onClose={onClose}>
      <NameForm
        label="Nombre"
        placeholder="Ej: Heladera, notebook"
        initialValue={plan.description}
        maxLength={PLAN_NAME_MAX}
        required
        isSubmitting={rename.isPending}
        submitError={error}
        onSubmit={(name) => void save(name)}
      />
    </BottomSheet>
  )
}
