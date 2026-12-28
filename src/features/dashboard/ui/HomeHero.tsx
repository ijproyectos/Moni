import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { pendingDebtsCents, type HomeBalance } from '../domain/homeBalance'
import { BalanceCalcSheet } from './BalanceCalcSheet'
import { convertArsCents } from '@/shared/lib/exchangeRates'
import { monthNameOf } from '@/shared/lib/dates'
import { monthStart, todayIso } from '@/shared/lib/month'
import { formatMoney, type Cents } from '@/shared/lib/money'
import { AmountDisplay, MASK } from '@/shared/ui/AmountDisplay'
import { NewYearFireworks } from '@/shared/ui/NewYearFireworks'
import { useDisplayCurrency } from '@/shared/ui/displayCurrencyContext'
import { useHiddenAmounts } from '@/shared/ui/hiddenAmountsContext'
import { useHolidaySeason } from '@/shared/ui/useHolidaySeason'

/**
 * "Te queda" (the real sum of the non-card payment methods) in one line, the eye that hides it, a single small
 * pending-debts line (only with debts) and "Ver cálculo" with the accounts behind the number. With the month's spending
 * it adds a cream band at the bottom ("Gastaste en <mes>") that opens the month report. Compact on purpose.
 */
export function HomeHero({
  balance,
  monthExpenseCents,
  month = monthStart(todayIso()),
}: {
  balance: HomeBalance
  /** What was spent this month; without it the cream band is left out. */
  monthExpenseCents?: Cents
  month?: string
}) {
  const { hidden, toggle } = useHiddenAmounts()
  const festive = useHolidaySeason()
  const Eye_ = hidden ? EyeOff : Eye
  const [calcOpen, setCalcOpen] = useState(false)
  const canExplain = balance.accountLines !== undefined
  return (
    <section aria-label="Disponible en cuentas" className="relative mx-[18px] pt-2">
      {/* The card behind, peeking out. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-3 top-0 h-12 -rotate-1 rounded-[26px] bg-[#E2DFC9] dark:bg-[#17291F]"
      />
      <div className="relative flex flex-col overflow-hidden rounded-[26px] text-[#F1EEDD] shadow-[0_18px_40px_rgba(17,34,24,0.22)] [container-type:inline-size]">
        <div className="flex flex-col gap-1 bg-[linear-gradient(135deg,#1B3A2E_0%,#0F2A20_70%)] px-5 pb-2 pt-2 dark:bg-[linear-gradient(135deg,#2B4A3C_0%,#16291F_75%)]">
        <div className="flex items-start justify-between gap-2">
          <h2 className="pt-1 text-[14px] font-bold text-[#D4DCCB]">Te queda</h2>
          <button
            type="button"
            onClick={toggle}
            aria-pressed={hidden}
            aria-label={hidden ? 'Mostrar montos' : 'Ocultar montos'}
            className="-mr-1 -mt-1 flex size-11 items-center justify-center rounded-full bg-white/10 text-[#F1EEDD] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F1EEDD]"
          >
            <Eye_ aria-hidden="true" className="size-5" strokeWidth={2.2} />
          </button>
        </div>
        <Link
          to="/cuentas"
          aria-label="Ver mis cuentas y saldos"
          className="-mx-1 block rounded-xl px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F1EEDD]"
        >
          <Figure cents={balance.totalCents} />
        </Link>
        <Distribution balance={balance} onExplain={canExplain ? () => setCalcOpen(true) : undefined} />
        </div>
        {monthExpenseCents !== undefined && <MonthBand cents={monthExpenseCents} month={month} />}
      </div>
      {calcOpen && <BalanceCalcSheet balance={balance} onClose={() => setCalcOpen(false)} />}
      {/* Holiday season only: on the card's top edge, shifted left of the corner (the eye button is 60 px wide) so it never covers it. */}
      {festive && <NewYearFireworks tone="onDark" className="right-[68px] top-0.5 z-10" />}
    </section>
  )
}

/** Cream band flush with the card's rounded bottom: what was spent this month, a link to the month report. */
function MonthBand({ cents, month }: { cents: Cents; month: string }) {
  const monthName = monthNameOf(month)
  return (
    <Link
      to="/este-mes"
      aria-label={`Ver detalle de los gastos de ${monthName}`}
      className="flex items-center justify-between gap-3 bg-[#F1EEDD] px-5 py-3.5 text-[#0E1A13] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#0E1A13]"
    >
      <span className="min-w-0 truncate text-[14px] font-semibold">Gastaste en {monthName}</span>
      <span className="shrink-0 font-display text-[20px] font-extrabold leading-none tracking-tight tabular-nums">
        <AmountDisplay cents={cents} />
      </span>
    </Link>
  )
}

/**
 * Under the figure, one compact row: "Ver cálculo" and, only with pending debts, a single small "Deudas pendientes" line.
 * Text only, nothing decorative: no bar, no distribution line.
 */
function Distribution({ balance, onExplain }: { balance: HomeBalance; onExplain?: () => void }) {
  const { hidden } = useHiddenAmounts()
  const { currency, rates } = useDisplayCurrency()
  const pending = pendingDebtsCents(balance)
  if (!onExplain && pending <= 0) return null
  const money = (cents: Cents) => {
    const converted = currency !== 'ARS' && rates ? convertArsCents(cents, currency, rates) : null
    return hidden ? MASK : formatMoney(converted ?? cents, converted !== null ? currency : 'ARS')
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      {onExplain && (
        <button
          type="button"
          onClick={onExplain}
          className="-ml-1 min-h-10 rounded-lg px-1 text-[14px] font-bold text-[#F1EEDD] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F1EEDD]"
        >
          Ver cálculo
        </button>
      )}
      {pending > 0 && (
        <p className="text-[13px] font-semibold text-[#D4DCCB]">
          Deudas pendientes {hidden ? MASK : `−${money(pending)}`}
        </p>
      )}
    </div>
  )
}

/** Width of a digit in Nunito ExtraBold, with the tight tracking, in em (a little generous so it never overflows). */
const CHAR_EM = 0.64
const MAX_FIGURE_PX = 40
const MIN_FIGURE_PX = 20

/**
 * The big figure in ONE line: the font size follows the card's width (container query units) and the number of
 * characters, so a long amount shrinks instead of wrapping, and never scrolls sideways.
 */
function Figure({ cents }: { cents: Cents }) {
  const { hidden } = useHiddenAmounts()
  const { currency, rates } = useDisplayCurrency()
  const converted = currency !== 'ARS' && rates ? convertArsCents(cents, currency, rates) : null
  const text = hidden
    ? MASK
    : formatMoney(converted ?? cents, converted !== null ? currency : 'ARS')
  const size = `clamp(${MIN_FIGURE_PX}px, ${(100 / (text.length * CHAR_EM)).toFixed(2)}cqw, ${MAX_FIGURE_PX}px)`
  return (
    <p
      className="whitespace-nowrap font-display font-extrabold leading-none tracking-[-0.04em] tabular-nums"
      style={{ fontSize: size }}
      data-testid="hero-figure"
    >
      <AmountDisplay cents={cents} />
    </p>
  )
}
