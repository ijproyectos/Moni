import { CircleDollarSign } from 'lucide-react'
import { toUserMessage } from '@/shared/lib/errors'
import { formatArs, formatRate, formatUsd } from '@/shared/lib/money'
import { MASK } from '@/shared/ui/AmountDisplay'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { useHiddenAmounts } from '@/shared/ui/hiddenAmountsContext'
import { useToast } from '@/shared/ui/toastContext'
import { usePendingWalletFxChoices, useResolveWalletFxChoice } from '../api/useWalletFxChoices'
import { formatForeign, type WalletFxChoice, type WalletFxDecision } from '../domain/walletFxChoice'

interface WalletFxPromptProps {
  choices: readonly WalletFxChoice[]
  onResolve: (choice: WalletFxChoice, decision: WalletFxDecision) => void
  /** The prompt whose answer is being saved: its buttons are disabled meanwhile. */
  busyId?: string | null
}

const BUTTON =
  'min-h-11 flex-1 rounded-full px-3 text-[14px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-60'

/**
 * Apple Pay purchases charged in another currency, already recorded in pesos: one card each with "Dejar en pesos" (what
 * happens anyway if nobody answers) and "Pasar a dólares". Renders nothing without pending choices. Amounts follow the
 * hide-amounts eye.
 */
export function WalletFxPrompt({ choices, onResolve, busyId = null }: WalletFxPromptProps) {
  const { hidden } = useHiddenAmounts()
  if (choices.length === 0) return null
  const money = (text: string) => (hidden ? MASK : text)
  return (
    <section aria-labelledby="wallet-fx-title" className="mx-[18px] flex flex-col gap-2">
      <h2 id="wallet-fx-title" className="sr-only">
        Pagos en otra moneda
      </h2>
      {choices.map((choice) => {
        const busy = busyId === choice.id
        return (
          <article
            key={choice.id}
            aria-label={`Pago en ${choice.merchant}`}
            className="rounded-[18px] bg-mint-soft px-3 py-3 text-mint-ink"
          >
            <div className="flex items-start gap-2">
              <CircleDollarSign aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-display text-[15px] font-extrabold leading-tight">
                  <span className="break-words">{choice.merchant}</span> · {money(formatForeign(choice.currency, choice.originalCents))}
                </p>
                <p className="mt-1 text-[13px] leading-snug">
                  Lo cargué en pesos: {money(formatArs(choice.arsCents))}. En dólares son{' '}
                  {money(formatUsd(choice.usdCents))} (dólar tarjeta {money(formatRate(choice.rate))}). ¿Lo pasás a dólares?
                </p>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve(choice, 'pesos')}
                className={cn(BUTTON, 'border border-mint-ink/30 bg-transparent', FOCUS_RING)}
              >
                Dejar en pesos
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve(choice, 'usd')}
                className={cn(BUTTON, 'bg-mint text-[#F1EEDD]', FOCUS_RING)}
              >
                Pasar a dólares
              </button>
            </div>
          </article>
        )
      })}
    </section>
  )
}

/** Inicio wiring: the pending prompts and their answer. Nothing while loading, on error or without pending choices. */
export function WalletFxPrompts() {
  const pending = usePendingWalletFxChoices()
  const resolve = useResolveWalletFxChoice()
  const toast = useToast()
  const busyId = resolve.isPending ? (resolve.variables?.choiceId ?? null) : null
  return (
    <WalletFxPrompt
      choices={pending.data ?? []}
      busyId={busyId}
      onResolve={(choice, decision) =>
        resolve.mutate(
          { choiceId: choice.id, choice: decision },
          {
            onSuccess: () => toast.show(decision === 'usd' ? 'Listo, quedó en dólares' : 'Listo, quedó en pesos'),
            onError: (error) => toast.show(toUserMessage(error), { tone: 'error' }),
          },
        )
      }
    />
  )
}
