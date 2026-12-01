import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { adminApi } from '../api/adminRepository'
import { describeRevokePlusError } from '../domain/messages'
import type { UserDetail } from '../domain/types'
import { PanelCard } from './widgets'

/** "Cortar Plus": ends access right now, whatever granted it (código, Mercado Pago, cualquier duración). */
export function RevokePlusCard({ user }: { user: UserDetail }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)

  const revoke = useMutation({
    mutationFn: () => adminApi.revokePlus(user.user_id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin'] }),
  })

  if (!user.plus.entitlement?.active) return null

  return (
    <PanelCard title="Cortar Plus">
      <p className="text-[14px] text-text-muted">
        Termina el acceso a Moni Plus de esta persona ahora mismo y, si se renovaba solo cada mes,
        deja de renovarse. No se puede deshacer: para volver a darle Plus hay que generar un código
        nuevo.
      </p>
      <Button
        variant="dark"
        className="h-12 w-auto self-start px-8 text-base"
        disabled={revoke.isPending}
        onClick={() => {
          revoke.reset()
          setConfirming(true)
        }}
      >
        Cortar Plus
      </Button>
      {revoke.isError && (
        <p role="alert" className="text-[15px] font-semibold text-expense">
          {describeRevokePlusError(revoke.error)}
        </p>
      )}
      {revoke.isSuccess && (
        <p role="status" className="text-[15px] font-semibold">
          Listo: el Plus de esta persona terminó ahora.
        </p>
      )}
      {confirming && (
        <ConfirmDialog
          title="¿Cortar el Plus de esta persona?"
          message="Pierde el acceso a las funciones de Moni Plus de inmediato."
          confirmLabel="Cortar"
          isBusy={revoke.isPending}
          onConfirm={() => {
            setConfirming(false)
            revoke.mutate()
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </PanelCard>
  )
}
