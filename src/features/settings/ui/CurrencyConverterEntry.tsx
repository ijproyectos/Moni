import { ChevronRight, Coins } from 'lucide-react'
import { useState } from 'react'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { cn } from '@/shared/ui/cn'
import { CurrencyConverter } from './CurrencyConverterCard'

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink dark:focus-visible:outline-lime'

/**
 * Explorar card that opens the currency converter as a full screen. The converter (and its rate fetching)
 * is not mounted until the card is tapped.
 */
export function CurrencyConverterEntry() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={cn(
          'relative flex min-h-11 w-full min-w-0 items-center gap-4 rounded-[26px] bg-card p-4 text-left shadow-[0_8px_22px_-16px_rgba(12,36,24,0.35)] dark:border dark:border-white/[0.06] dark:shadow-none',
          FOCUS,
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-mint-soft text-forest dark:bg-white/[0.08] dark:text-lime"
        >
          <Coins className="size-6" strokeWidth={2.2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-extrabold leading-5">Conversor de divisas</span>
          <span className="mt-0.5 block text-[13px] leading-[18px] text-text-muted">Dólares, reales, euros y más a pesos</span>
        </span>
        <span aria-hidden="true" className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-sand text-text-muted">
          <ChevronRight className="size-4" strokeWidth={2.4} />
        </span>
      </button>
      {open && (
        <BottomSheet title="Conversor de divisas" variant="screen" onClose={() => setOpen(false)}>
          <CurrencyConverter />
        </BottomSheet>
      )}
    </>
  )
}
