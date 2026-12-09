import { useState } from 'react'
import { useNavigate } from 'react-router'
import { usePlus } from '@/features/plus/api/usePlus'
import { PlusPromoDialog } from '@/features/plus/ui/PlusPromoDialog'
import { PlusTag } from '@/features/plus/ui/PlusTag'
import { useOnlineStatus } from '@/shared/lib/useOnlineStatus'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { SettingRow } from '@/shared/ui/SettingRow'
import { useToast } from '@/shared/ui/toastContext'
import { cn } from '@/shared/ui/cn'
import { useRevokeWalletToken, useWalletStatus } from '../api/useWalletImport'
import { LAPSED_TOKEN_NOTICE, WALLET_IMPORT_PATH, walletErrorMessage } from '../domain/walletImport'

/**
 * Configuración › Cuenta row for Apple Pay (Atajos de iOS). Plus opens the screen and Free gets the Moni Plus promo,
 * except a Free person whose token is still active (their Plus lapsed): they get an inline «Desactivar» instead, since
 * revoking never needs Plus.
 */
export function WalletImportSettingRow() {
  const plus = usePlus()
  const navigate = useNavigate()
  const toast = useToast()
  const online = useOnlineStatus()
  const status = useWalletStatus(plus.isFree)
  const revoke = useRevokeWalletToken()
  const [promo, setPromo] = useState(false)
  const [confirming, setConfirming] = useState(false)

  async function deactivate() {
    try {
      await revoke.mutateAsync()
      toast.show('Apple Pay desactivado. El código ya no funciona.')
    } catch (e) {
      toast.show(walletErrorMessage(e), { tone: 'error' })
    }
    setConfirming(false)
  }

  if (plus.isFree && status.data?.enabled === true) {
    return (
      <>
        <SettingRow
          title="Apple Pay (Atajos de iOS)"
          subtitle={LAPSED_TOKEN_NOTICE}
          trailing={
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={!online || revoke.isPending}
              aria-label="Desactivar Apple Pay"
              className={cn(
                'min-h-10 shrink-0 rounded-full px-3 text-[14px] font-bold text-expense disabled:opacity-60',
                FOCUS_RING,
              )}
            >
              Desactivar
            </button>
          }
        />
        {confirming && (
          <ConfirmDialog
            title="¿Desactivar Apple Pay?"
            message="El código deja de funcionar y el atajo ya no va a registrar pagos. Lo que ya se cargó se mantiene."
            confirmLabel="Sí, desactivar"
            isBusy={revoke.isPending}
            onConfirm={() => void deactivate()}
            onCancel={() => setConfirming(false)}
          />
        )}
      </>
    )
  }

  return (
    <>
      <SettingRow
        title="Apple Pay (Atajos de iOS)"
        badge={<PlusTag />}
        subtitle="Registrá solos tus pagos con Apple Pay"
        onClick={() => (plus.isFree ? setPromo(true) : navigate(WALLET_IMPORT_PATH))}
      />
      {promo && <PlusPromoDialog feature="apple_pay" onClose={() => setPromo(false)} />}
    </>
  )
}
