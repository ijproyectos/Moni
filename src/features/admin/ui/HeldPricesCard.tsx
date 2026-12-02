import { useMutation, useQueryClient } from '@tanstack/react-query'
import { findService } from '@/features/subscriptions/domain/catalog'
import { Button } from '@/shared/ui/Button'
import { adminApi } from '../api/adminRepository'
import { describeReferencePriceError } from '../domain/messages'
import { describeHeldChange } from '../domain/referencePriceStatus'
import type { ReferencePriceRow } from '../domain/types'
import { PanelCard } from './widgets'

/** Changes the automatic check did not apply because they were too big. Nothing here is shown to users. */
export function HeldPricesCard({ rows }: { rows: readonly ReferencePriceRow[] }) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'precios'] })
  const confirm = useMutation({ mutationFn: adminApi.confirmReferencePriceHold, onSuccess: refresh })
  const reject = useMutation({ mutationFn: adminApi.rejectReferencePriceHold, onSuccess: refresh })

  const held = rows.flatMap((row) => {
    const change = describeHeldChange(row, findService(row.service_id)?.name ?? row.service_id)
    return change ? [change] : []
  })
  if (held.length === 0) return null
  const busy = confirm.isPending || reject.isPending
  const failed = confirm.isError ? confirm.error : reject.isError ? reject.error : null

  return (
    <PanelCard title="Cambios grandes en espera">
      <p className="text-[14px] text-text-muted">
        La verificación automática encontró estos precios, pero el cambio es muy grande y no se
        aplicó. Mientras tanto la app sigue mostrando el precio anterior.
      </p>
      <ul className="flex flex-col gap-3">
        {held.map((change) => (
          <li
            key={change.key}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3"
          >
            <span className="text-[15px] font-bold">{change.text}</span>
            <span className="flex gap-2">
              <Button
                variant="dark"
                className="min-h-9 w-auto px-4 text-[14px]"
                disabled={busy}
                onClick={() => confirm.mutate({ serviceId: change.serviceId, plan: change.plan })}
              >
                Confirmar
              </Button>
              <Button
                variant="secondary"
                className="min-h-9 w-auto px-4 text-[14px]"
                disabled={busy}
                onClick={() => reject.mutate({ serviceId: change.serviceId, plan: change.plan })}
              >
                Descartar
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="text-[15px] font-semibold text-expense">
          {describeReferencePriceError(failed)}
        </p>
      )}
    </PanelCard>
  )
}
