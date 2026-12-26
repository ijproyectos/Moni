import { ArrowDownUp, ChevronDown } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useDollarCardRate } from '@/features/subscriptions/api/useDollarCardRate'
import { parseAmountInput } from '@/shared/lib/amountInput'
import { convertBetween, quoteBetween } from '@/shared/lib/currencyConversion'
import { currencySymbol } from '@/shared/lib/currencies'
import { useExchangeRates } from '@/shared/lib/useExchangeRates'
import { formatArs, formatMoney } from '@/shared/lib/money'
import { AmountInput } from '@/shared/ui/AmountInput'
import { cn } from '@/shared/ui/cn'
import { CurrencyPickerSheet } from '@/shared/ui/CurrencyPickerSheet'

const QUICK = ['USD', 'BRL', 'EUR', 'GBP', 'ARS'] as const
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink dark:focus-visible:outline-lime'

const dateTime = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const dateOnly = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })

function formatStamp(iso: string | undefined, withTime: boolean): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return (withTime ? dateTime : dateOnly).format(date)
}

/** A unit rate for display: 2 decimals, 4 when it is below 1 (e.g. VND in pesos), with the TO currency symbol. */
function formatRate(rate: number, currency: string): string {
  const digits = rate < 1 ? 4 : 2
  return `${currencySymbol(currency)}${rate.toLocaleString('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

type Picking = 'from' | 'to' | null

/** Calculator of Explorar: any currency to any currency (pesos pairs go through the dólar tarjeta, see `currencyConversion`). */
export function CurrencyConverter() {
  const ids = useId()
  const [from, setFrom] = useState<string>('USD')
  const [to, setTo] = useState<string>('ARS')
  const [text, setText] = useState('')
  const [picking, setPicking] = useState<Picking>(null)

  const reference = useExchangeRates(true)
  const card = useDollarCardRate(true)
  const referenceRates = reference.data ?? null
  const dollarCardRate = card.data ?? null

  const amount = useMemo(() => {
    const cents = parseAmountInput(text)
    return cents === null ? null : cents / 100
  }, [text])

  const pickable = useMemo(
    () => (referenceRates ? ['ARS', ...Object.keys(referenceRates.rates).filter((code) => code !== 'ARS')] : undefined),
    [referenceRates],
  )

  const quote = quoteBetween({ from, to, referenceRates, dollarCardRate })
  const conversion = amount === null ? null : convertBetween({ amount, from, to, referenceRates, dollarCardRate })

  const loading = (reference.isLoading || card.isLoading) && !referenceRates && !dollarCardRate
  const staleRates = (reference.isError && !!referenceRates) || (card.isError && !!dollarCardRate)
  const okQuote = 'kind' in quote ? null : quote
  const involvesArs = from === 'ARS' || to === 'ARS'
  // Name the currency we have no rate for (the quote does not say which side failed).
  const missing = 'kind' in quote && quote.reason === 'unknown-currency' ? unknownSide(from, to, referenceRates) : null

  const picker = (side: 'from' | 'to', code: string) => (
    <button
      type="button"
      onClick={() => setPicking(side)}
      aria-haspopup="dialog"
      aria-label={`${side === 'from' ? 'Moneda de origen' : 'Moneda de destino'}: ${code}`}
      className={cn(
        'flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-sand px-3 text-[15px] font-bold text-ink',
        FOCUS,
      )}
    >
      {code}
      <ChevronDown aria-hidden="true" className="size-4 text-text-muted" strokeWidth={2.4} />
    </button>
  )

  return (
    <section aria-label="Conversor de divisas" className="flex min-w-0 w-full flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-4 rounded-[26px] bg-card p-4 shadow-[0_8px_22px_-16px_rgba(12,36,24,0.35)] dark:border dark:border-white/[0.06] dark:shadow-none">
        <div className="text-center">
          <p className="text-[13px] font-semibold text-text-muted">Valor {from} hoy</p>
          {okQuote && (
            <p className="mt-0.5 font-display text-[20px] font-extrabold leading-6 text-ink">
              {currencySymbol(from)}1 {from} = {formatRate(okQuote.unitRate, to)} {to}
            </p>
          )}
        </div>

        <div role="radiogroup" aria-label="Moneda de origen" className="flex min-w-0 flex-wrap justify-center gap-2">
          {QUICK.map((code) => (
            <Chip key={code} selected={from === code} onClick={() => setFrom(code)}>
              {code}
            </Chip>
          ))}
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${ids}-amount`} className="text-[13px] font-semibold text-text-muted">
            Cantidad a convertir
          </label>
          <div
            className={cn(
              'flex min-w-0 items-center gap-2 rounded-[20px] bg-sand px-4 py-2',
              text !== '' && amount === null && 'ring-2 ring-expense',
            )}
          >
            <AmountInput
              id={`${ids}-amount`}
              aria-label={`Monto en ${from}`}
              scale="md"
              prefix={currencySymbol(from)}
              value={text}
              onChange={(e) => setText(e.target.value)}
              invalid={text !== '' && amount === null}
              className="min-w-0 flex-1 border-b-0! pb-0!"
            />
            {picker('from', from)}
          </div>
        </div>

        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => {
              setFrom(to)
              setTo(from)
            }}
            aria-label="Invertir monedas"
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-full bg-mint-soft text-forest dark:bg-white/[0.08] dark:text-lime',
              FOCUS,
            )}
          >
            <ArrowDownUp aria-hidden="true" className="size-5" strokeWidth={2.4} />
          </button>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[13px] font-semibold text-text-muted">Convertido a</span>
          <div className="flex min-w-0 items-center gap-2 rounded-[20px] bg-sand px-4 py-3">
            <p
              aria-live="polite"
              className="min-w-0 flex-1 break-words font-display text-[clamp(24px,8vw,32px)] font-extrabold leading-[1.05] tracking-[-0.02em] text-ink"
            >
              {conversion?.kind === 'ok' ? (
                formatMoney(conversion.cents, to)
              ) : (
                <span className="text-text-muted/40">0</span>
              )}
            </p>
            {picker('to', to)}
          </div>
        </div>
      </div>

      <div aria-live="polite" className="min-w-0 rounded-[18px] bg-mint-soft p-3 dark:bg-white/[0.06]">
        {loading ? (
          <p className="text-[14px] text-text-muted">Buscando la cotización…</p>
        ) : 'kind' in quote ? (
          <p className="text-[14px] text-ink">
            {quote.reason === 'unknown-currency'
              ? `No tenemos cotización para ${missing ?? from}. Probá con otra moneda.`
              : 'No pudimos traer la cotización y no hay una guardada. Conectate a internet y probá de nuevo.'}
          </p>
        ) : (
          <>
            {conversion?.kind !== 'ok' && (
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
              {quote.method === 'reference' && involvesArs && (
                <p>
                  Sin dólar tarjeta: usamos la cotización de referencia
                  {formatStamp(quote.referenceUpdatedAt, false) ? ` del ${formatStamp(quote.referenceUpdatedAt, false)}` : ''}.
                  Es una estimación.
                </p>
              )}
              {quote.method === 'reference' && !involvesArs && (
                <p>
                  Cotización de referencia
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
          title={picking === 'from' ? 'Moneda de origen' : 'Moneda de destino'}
          selected={picking === 'from' ? from : to}
          codes={pickable}
          onSelect={picking === 'from' ? setFrom : setTo}
          onClose={() => setPicking(null)}
        />
      )}
    </section>
  )
}

/** The side of the pair without a usable reference rate (ARS always has one). */
function unknownSide(from: string, to: string, referenceRates: { rates: Record<string, number> } | null): string | null {
  const known = (code: string) => code === 'ARS' || (referenceRates?.rates[code] ?? 0) > 0
  if (!known(from)) return from
  if (!known(to)) return to
  return null
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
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
