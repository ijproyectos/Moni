import mascotHappy from '@/assets/mascot/expresion_feliz.svg'
import { toUserMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/ui/cn'
import { useToast } from '@/shared/ui/toastContext'
import { useDefaultAccountId, useSetDefaultAccount } from '../api/useDefaultAccount'
import type { Account } from '../domain/account'

export interface DefaultAccountToggleProps {
  isDefault: boolean
  /** True while the profile loads or the change is being saved. */
  busy: boolean
  onToggle: () => void
}

/** Presentational switch: "Usar como predeterminada". Its state is also written in text, never only by color. */
export function DefaultAccountToggle({ isDefault, busy, onToggle }: DefaultAccountToggleProps) {
  return (
    <section className="flex items-center justify-between gap-3 rounded-[24px] border border-line bg-card p-4">
      <div className="min-w-0">
        <p id="default-account-label" className="text-[16px] font-extrabold leading-6">
          Usar como predeterminada
        </p>
        <p className="text-[14px] text-text-muted">
          {isDefault
            ? 'Es el medio con el que arrancan tus movimientos nuevos.'
            : 'Tus movimientos nuevos arrancan con este medio.'}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={isDefault}
        aria-labelledby="default-account-label"
        disabled={busy}
        onClick={onToggle}
        className={cn(
          'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-ink transition-colors disabled:opacity-60',
          isDefault ? 'bg-ink' : 'bg-canvas',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'inline-block size-5 rounded-full transition-transform',
            isDefault ? 'translate-x-7 bg-canvas' : 'translate-x-1 bg-ink',
          )}
        />
      </button>
    </section>
  )
}

/** Marks (or unmarks) this account as the default of the profile. Only one account can be the default at a time. */
export function DefaultAccountSection({ account }: { account: Account }) {
  const { defaultAccountId, isLoading } = useDefaultAccountId()
  const save = useSetDefaultAccount()
  const toast = useToast()
  const isDefault = defaultAccountId === account.id

  async function toggle() {
    try {
      await save.mutateAsync(isDefault ? null : account.id)
      toast.show(
        isDefault ? 'Ya no es tu medio predeterminado' : 'Listo, ahora es tu medio predeterminado',
        { mascotUrl: mascotHappy },
      )
    } catch (e) {
      toast.show(toUserMessage(e), { tone: 'error' })
    }
  }

  return (
    <DefaultAccountToggle
      isDefault={isDefault}
      busy={isLoading || save.isPending}
      onToggle={() => void toggle()}
    />
  )
}
