import { ArrowDownUp } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useDollarCardRate } from '@/features/subscriptions/api/useDollarCardRate'
import { parseAmountInput } from '@/shared/lib/amountInput'
import { convertFromArs, convertToArs, quoteArsPerUnit } from '@/shared/lib/currencyConversion'
import { currencySymbol } from '@/shared/lib/currencies'
import { useExchangeRates } from '@/shared/lib/useExchangeRates'
import { formatArs, formatMoney } from '@/shared/lib/money'
import { AmountInput } from '@/shared/ui/AmountInput'
import { cn } from '@/shared/ui/cn'
import { CurrencyPickerSheet } from '@/shared/ui/CurrencyPickerSheet'

const QUICK = ['USD', 'BRL', 'EUR', 'GBP'] as const
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink dark:focus-visible:outline-lime'

type Direction = 'toArs' | 'fromArs'

const dateTime = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const dateOnly = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })

function formatStamp(iso: string | undefined, withTime: boolean): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return (withTime ? dateTime : dateOnly).format(date)
}

/** A peso rate for display: 2 decimals, 4 when it is below 1 peso (e.g. VND). */
function formatRate(arsPerUnit: number): string {
  const digits = arsPerUnit < 1 ? 4 : 2
  return `$${arsPerUnit.toLocaleString('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

/** Calculator of Explorar: foreign currency <-> pesos, always through the dólar tarjeta (see `currencyConversion`). */
export function CurrencyConverterCard() {
  const ids = useId()
  const [currency, setCurrency] = useState<string>('USD')
  const [direction, setDirection] = useState<Direction>('toArs')
  const [text, setText] = useState('')
  const [picking, setPicking] = useState(false)

  const reference = useExchangeRates(true)
  const card = useDollarCardRate(true)
  const referenceRates = reference.data ?? null
  const dollarCardRate = card.data ?? null

  const amount = useMemo(() => {
    const cents = parseAmountInput(text)
    return cents === null ? null : cents / 100
  }, [text])

  const pickable = useMemo(
    () => (referenceRates ? Object.keys(referenceRates.rates).filter((code) => code !== 'ARS') : undefined),
    [referenceRates],
  )

  const quote = quoteArsPerUnit({ currency, referenceRates, dollarCardRate })
  const conversion =
    amount === null
      ? null
      : direction === 'toArs'
        ? convertToArs({ amount, currency, referenceRates, dollarCardRate })
        : convertFromArs({ arsAmount: amount, currency, referenceRates, dollarCardRate })

  const toArs = direction === 'toArs'
  const inputPrefix = toArs ? currencySymbol(currency) : '$'
  const inputLabel = toArs ? `Monto en ${currency}` : 'Monto en pesos'
  const loading = (reference.isLoading || card.isLoading) && !referenceRates && !dollarCardRate
  const quickSelected = (QUICK as readonly string[]).includes(currency)
  const staleRates = (reference.isError && !!referenceRates) || (card.isError && !!dollarCardRate)

  return (
    <section
      aria-labelledby={`${ids}-title`}
      className="relative flex min-w-0 w-full flex-col gap-3 rounded-[26px] bg-card p-4 shadow-[0_8px_22px_-16px_rgba(12,36,24,0.35)] dark:border dark:border-white/[0.06] dark:shadow-none"
    >
      <header className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${ids}-title`} className="text-[17px] font-extrabold leading-5">
            Conversor de divisas
          </h2>
          <p className="mt-0.5 text-[13px] leading-[18px] text-text-muted">
            {toArs ? `De ${currency} a pesos` : `De pesos a ${currency}`} · cotización estimada
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDirection(toArs ? 'fromArs' : 'toArs')}
          aria-label={toArs ? 'Invertir: de pesos a otra moneda' : 'Invertir: de otra moneda a pesos'}
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-full bg-sand text-forest dark:text-lime',
            FOCUS,
          )}
        >
          <ArrowDownUp aria-hidden="true" className="size-5" strokeWidth={2.4} />
        </button>
      </header>

      <div role="radiogroup" aria-label="Moneda" className="flex min-w-0 flex-wrap gap-2">
        {QUICK.map((code) => (
          <Chip key={code} selected={currency === code} onClick={() => setCurrency(code)}>
            {code}
          </Chip>
        ))}
        <Chip selected={!quickSelected} onClick={() => setPicking(true)} popup>
          {quickSelected ? 'Otra' : currency}
        </Chip>
      </div>

      <div className="min-w-0">
        <label htmlFor={`${ids}-amount`} className="text-[13px] font-semibold text-text-muted">
          {inputLabel}
        </label>
        <AmountInput
          id={`${ids}-amount`}
          scale="md"
          prefix={inputPrefix}
          value={text}
          onChange={(e) => setText(e.target.value)}
          invalid={text !== '' && amount === null}
        />
      </div>

      <div aria-live="polite" className="min-w-0 rounded-[18px] bg-mint-soft p-3 dark:bg-white/[0.06]">
        {loading ? (
          <p className="text-[14px] text-text-muted">Buscando la cotización…</p>
        ) : 'kind' in quote ? (
          <p className="text-[14px] text-ink">
            {quote.reason === 'unknown-currency'
              ? `No tenemos cotización para ${currency}. Probá con otra moneda.`
              : 'No pudimos traer la cotización y no hay una guardada. Conectate a internet y probá de nuevo.'}
          </p>
        ) : (
          <>
            {conversion?.kind === 'ok' ? (
              <>
                <p className="break-words font-display text-[clamp(24px,8vw,32px)] font-extrabold leading-[1.05] tracking-[-0.02em] text-ink">
                  {toArs ? formatArs(conversion.cents) : formatMoney(conversion.cents, currency)}
                </p>
                <p className="mt-1 text-[13px] leading-[18px] text-text-muted">
                  1 {currency} = {formatRate(quote.arsPerUnit)}
                </p>
              </>
            ) : (
              <p className="text-[14px] text-text-muted">
                {text !== '' && amount === null ? 'Escribí un monto válido.' : 'Escribí un monto para ver cuánto es.'}
              </p>
            )}
            <div className="mt-1 text-[12px] leading-4 text-text-muted">
              {quote.method === 'tarjeta' && (
                <p>
                  Dólar tarjeta {formatArs(Math.round((dollarCardRate?.sell ?? 0) * 100))}
                  {formatStamp(quote.cardUpdatedAt, true) ? ` · actualizado ${formatStamp(quote.cardUpdatedAt, true)}` : ''}.
                  Es una estimación.
                </p>
              )}
              {quote.method === 'reference' && (
                <p>
                  Sin dólar tarjeta: usamos la cotización de referencia
                  {formatStamp(quote.referenceUpdatedAt, false) ? ` del ${formatStamp(quote.referenceUpdatedAt, false)}` : ''}.
                  Es una estimación.
                </p>
              )}
              {quote.method === 'identity' && <p>Es la misma moneda.</p>}
              {staleRates && <p>Sin conexión: usamos la última cotización guardada.</p>}
            </div>
          </>
        )}
      </div>

      {picking && (
        <CurrencyPickerSheet
          title="Elegí una moneda"
          selected={currency}
          codes={pickable}
          onSelect={setCurrency}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  )
}

function Chip({
  selected,
  onClick,
  popup = false,
  children,
}: {
  selected: boolean
  onClick: () => void
  popup?: boolean
  children: string
}) {
  return (
    <button
      type="button"
      role={popup ? undefined : 'radio'}
      aria-checked={popup ? undefined : selected}
      aria-haspopup={popup ? 'dialog' : undefined}
      onClick={onClick}
      className={cn(
        'min-h-11 min-w-[56px] truncate rounded-full px-4 text-[14px] font-bold',
        selected ? 'bg-forest text-cream dark:bg-lime dark:text-forest' : 'bg-sand text-ink',
        FOCUS,
      )}
    >
      {children}
    </button>
  )
}
