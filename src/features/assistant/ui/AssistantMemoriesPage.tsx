import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toUserMessage } from '@/shared/lib/errors'
import { DecisionSheet } from '@/shared/ui/DecisionSheet'
import { Page } from '@/shared/ui/kit'
import { MentaHeader } from '@/shared/ui/MentaHeader'
import { useToast } from '@/shared/ui/toastContext'
import { useAssistantMemories, useDeleteAllAssistantMemories, useDeleteAssistantMemory } from '../api/useAssistantMemories'
import type { AssistantMemory } from '../domain/memory'
import { AssistantMemoriesList } from './AssistantMemoriesList'

type Confirm = { kind: 'one'; memory: AssistantMemory } | { kind: 'all' } | null

/** Configuración > "Lo que Moni sabe de vos": container (data, confirmations, toasts); the list itself is presentational. */
export function AssistantMemoriesPage() {
  const toast = useToast()
  const query = useAssistantMemories()
  const deleteOne = useDeleteAssistantMemory()
  const deleteAll = useDeleteAllAssistantMemories()
  const [confirm, setConfirm] = useState<Confirm>(null)
  const busy = deleteOne.isPending || deleteAll.isPending

  async function run() {
    if (!confirm || busy) return
    try {
      if (confirm.kind === 'one') await deleteOne.mutateAsync(confirm.memory.id)
      else await deleteAll.mutateAsync()
      toast.show(confirm.kind === 'one' ? 'Listo, Moni se olvidó de eso' : 'Listo, Moni se olvidó de todo')
    } catch (e) {
      toast.show(toUserMessage(e), { tone: 'error' })
    } finally {
      setConfirm(null)
    }
  }

  return (
    <Page className="gap-4 pb-8 pt-5">
      <MentaHeader title="Lo que Moni sabe de vos" backTo="/perfil/configuracion" />
      <AssistantMemoriesList
        memories={query.data ?? []}
        loading={query.isPending}
        error={query.isError ? toUserMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        onDelete={(memory) => setConfirm({ kind: 'one', memory })}
        onDeleteAll={() => setConfirm({ kind: 'all' })}
      />
      {confirm && (
        <DecisionSheet
          icon={<Trash2 className="size-6" />}
          title={confirm.kind === 'one' ? '¿Borrar esta nota?' : '¿Borrar todo lo que Moni sabe de vos?'}
          onClose={() => !busy && setConfirm(null)}
          actions={[
            { label: 'Cancelar', tone: 'outline', onClick: () => setConfirm(null), disabled: busy },
            { label: busy ? 'Borrando…' : 'Borrar', tone: 'danger', onClick: () => void run(), disabled: busy },
          ]}
        >
          {confirm.kind === 'one'
            ? `Moni se va a olvidar de: «${confirm.memory.content}». No se puede deshacer.`
            : 'Moni se va a olvidar de todas las notas que guardó. No se puede deshacer.'}
        </DecisionSheet>
      )}
    </Page>
  )
}
