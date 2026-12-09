import { useState } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { envResult } from '@/shared/lib/env'
import { useOnlineStatus } from '@/shared/lib/useOnlineStatus'
import { Button } from '@/shared/ui/Button'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { FIELD_CLASS } from '@/shared/ui/fieldStyles'
import { Page } from '@/shared/ui/kit'
import { MentaHeader } from '@/shared/ui/MentaHeader'
import { useToast } from '@/shared/ui/toastContext'
import {
  useCreateWalletToken,
  useRecentWalletImports,
  useRevokeWalletToken,
  useSetWalletDefaultAccount,
  useWalletStatus,
} from '../api/useWalletImport'
import { LAPSED_TOKEN_NOTICE, formatWalletDate, walletErrorMessage, walletIngestUrl } from '../domain/walletImport'
import { CopyField } from './CopyField'
import { ShortcutInstructions } from './ShortcutInstructions'
import { WalletImportsList } from './WalletImportsList'

const CARD = 'flex flex-col gap-3 rounded-[20px] border border-line bg-card px-4 py-4'

/** The token, right after it was created: the only time it can be seen. */
function NewTokenCard({ token, onDone }: { token: string; onDone: () => void }) {
  return (
    <section aria-label="Código nuevo" className={CARD}>
      <CopyField label="Tu código" value={token} />
      <p role="alert" className="text-[14px] font-semibold leading-5 text-expense">
        Guardalo en el atajo: no lo vas a volver a ver. Si lo perdés, generá uno nuevo.
      </p>
      <Button variant="secondary" onClick={onDone}>
        Listo, ya lo guardé
      </Button>
    </section>
  )
}

function DefaultAccountPicker({ value }: { value: string | null }) {
  const accounts = useAccounts()
  const setDefault = useSetWalletDefaultAccount()
  const online = useOnlineStatus()
  const toast = useToast()
  const list = (accounts.data ?? []).filter((a) => a.archivedAt == null)

  async function change(next: string) {
    try {
      await setDefault.mutateAsync(next === '' ? null : next)
      toast.show('Cuenta para Apple Pay actualizada')
    } catch (e) {
      toast.show(walletErrorMessage(e), { tone: 'error' })
    }
  }

  return (
    <label className="flex flex-col gap-1">
      <span className="text-[14px] font-semibold text-ink">Cuenta para Apple Pay</span>
      <select
        className={FIELD_CLASS}
        value={value ?? ''}
        disabled={!online || setDefault.isPending}
        onChange={(event) => void change(event.target.value)}
      >
        <option value="">Sin elegir</option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      <span className="text-[13px] leading-5 text-text-muted">
        Si el nombre de la tarjeta coincide con una de tus cuentas, uso esa; si no, esta.
      </span>
    </label>
  )
}

type Confirm = 'rotate' | 'revoke' | null

/**
 * Apple Pay (Atajos de iOS): an iOS Shortcuts automation posts every Apple Pay payment to the wallet-ingest Edge
 * Function with a personal token. Here the person activates it, sees the token ONCE, rotates or revokes it, picks the
 * fallback account and checks what arrived. Plus only (the route is gated; the server enforces it again); if the status says
 * the plan lapsed, only the way to revoke a still-active token is shown.
 */
export function WalletImportPage() {
  const toast = useToast()
  const online = useOnlineStatus()
  const status = useWalletStatus()
  const create = useCreateWalletToken()
  const revoke = useRevokeWalletToken()
  // Lives only in this component's memory: never in a query, storage or a log. Leaving the screen drops it.
  const [token, setToken] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const enabled = status.data?.enabled === true
  // The status is readable without Plus: a lapsed Plus only gets the way to revoke a token that still works.
  const noPlus = status.data?.plus === false
  const recent = useRecentWalletImports(!noPlus && (enabled || token != null))
  const endpointUrl = envResult.ok ? walletIngestUrl(envResult.env.VITE_SUPABASE_URL, window.location.origin) : null

  async function generate() {
    setConfirm(null)
    try {
      const plain = await create.mutateAsync()
      create.reset()
      setToken(plain)
    } catch (e) {
      toast.show(walletErrorMessage(e), { tone: 'error' })
    }
  }

  async function deactivate() {
    try {
      await revoke.mutateAsync()
      setToken(null)
      toast.show('Apple Pay desactivado. El código ya no funciona.')
    } catch (e) {
      toast.show(walletErrorMessage(e), { tone: 'error' })
    }
    setConfirm(null)
  }

  return (
    <Page className="gap-4 pb-8 pt-5">
      <MentaHeader title="Apple Pay (Atajos de iOS)" backTo="/perfil/configuracion" />

      <p className="px-1 text-[15px] leading-6 text-text-muted">
        Con un atajo del iPhone, cada pago que hagas con Apple Pay llega a Moni y se registra solo.
      </p>

      {token && <NewTokenCard token={token} onDone={() => setToken(null)} />}

      {status.isLoading ? (
        <p className="px-1 text-[15px] text-text-muted">Cargando…</p>
      ) : status.isError ? (
        <p role="alert" className="px-1 text-[15px] text-expense">
          {walletErrorMessage(status.error)}
        </p>
      ) : noPlus ? (
        <section aria-label="Apple Pay sin Plus" className={CARD}>
          {enabled ? (
            <>
              <p className="text-[15px] leading-6 text-ink">{LAPSED_TOKEN_NOTICE}</p>
              <Button
                variant="ghost"
                className="text-expense"
                disabled={!online || revoke.isPending}
                onClick={() => setConfirm('revoke')}
              >
                Desactivar
              </Button>
            </>
          ) : (
            <p className="text-[15px] leading-6 text-ink">Importar pagos de Apple Pay es parte de Moni Plus.</p>
          )}
        </section>
      ) : enabled ? (
        <section aria-label="Estado de Apple Pay" className={CARD}>
          <dl className="flex flex-col gap-1 text-[15px] leading-6">
            <div className="flex justify-between gap-3">
              <dt className="text-text-muted">Activado el</dt>
              <dd className="font-semibold text-ink">{formatWalletDate(status.data?.createdAt ?? null) ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-text-muted">Último uso</dt>
              <dd className="font-semibold text-ink">
                {formatWalletDate(status.data?.lastUsedAt ?? null) ?? 'Todavía no se usó'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-text-muted">Pagos registrados (30 días)</dt>
              <dd className="font-semibold text-ink">{status.data?.imported30d ?? 0}</dd>
            </div>
          </dl>
          <DefaultAccountPicker value={status.data?.defaultAccountId ?? null} />
          <Button variant="secondary" disabled={!online || create.isPending} onClick={() => setConfirm('rotate')}>
            Generar código nuevo
          </Button>
          <Button
            variant="ghost"
            className="text-expense"
            disabled={!online || revoke.isPending}
            onClick={() => setConfirm('revoke')}
          >
            Desactivar
          </Button>
        </section>
      ) : (
        !token && (
          <section aria-label="Activar Apple Pay" className={CARD}>
            <p className="text-[15px] leading-6 text-ink">
              Activalo para obtener tu código personal. Lo vas a pegar en el atajo del iPhone.
            </p>
            <Button variant="dark" disabled={!online || create.isPending} onClick={() => void generate()}>
              {create.isPending ? 'Activando…' : 'Activar'}
            </Button>
          </section>
        )
      )}

      {endpointUrl && !noPlus && <ShortcutInstructions endpointUrl={endpointUrl} />}

      {!noPlus && (enabled || token != null) && (
        <WalletImportsList items={recent.data ?? []} isLoading={recent.isLoading} />
      )}

      {confirm === 'rotate' && (
        <ConfirmDialog
          title="¿Generar un código nuevo?"
          message="El código anterior deja de funcionar al instante. Vas a tener que pegar el nuevo en el atajo del iPhone."
          confirmLabel="Sí, generar"
          isBusy={create.isPending}
          onConfirm={() => void generate()}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === 'revoke' && (
        <ConfirmDialog
          title="¿Desactivar Apple Pay?"
          message="El código deja de funcionar y el atajo ya no va a registrar pagos. Lo que ya se cargó se mantiene."
          confirmLabel="Sí, desactivar"
          isBusy={revoke.isPending}
          onConfirm={() => void deactivate()}
          onCancel={() => setConfirm(null)}
        />
      )}
    </Page>
  )
}
