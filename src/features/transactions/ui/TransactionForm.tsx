import { zodResolver } from '@hookform/resolvers/zod'
import { Calendar, Check, CreditCard, Pencil, Plus } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import { isCreditCard, type Account } from '@/features/accounts/domain/account'
import { pickDefaultAccountId } from '@/features/accounts/domain/defaultAccount'
import type { Category } from '@/features/categories/domain/category'
import { todayAfterExpense } from '@/features/dashboard/domain/todayLeft'
import { usdToArsCents } from '@/features/subscriptions/domain/conversion'
import {
  applyAmountKey,
  formatAmountInput,
  parseAmountInput,
  type AmountKey,
} from '@/shared/lib/amountInput'
import { formatRelativeDay } from '@/shared/lib/dates'
import { formatArs, formatRate } from '@/shared/lib/money'
import { isIsoDate, todayIso } from '@/shared/lib/month'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { AmountInput } from '@/shared/ui/AmountInput'
import { getCategoryIcon } from '@/shared/ui/categoryIcons'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { MINT_PILL } from '@/shared/ui/mentaStyles'
import { NumericKeypad } from '@/shared/ui/NumericKeypad'
import { SegmentedControl, type SegmentOption } from '@/shared/ui/SegmentedControl'
import { OFFLINE_MESSAGE } from '@/shared/lib/offline'
import { useOnlineStatus } from '@/shared/lib/useOnlineStatus'
import {
  hasUsdOriginal,
  transactionFormSchema,
  type EntryKind,
  type Transaction,
  type TransactionFormInput,
  type TransactionFormValues,
} from '../domain/transaction'
import { PickerRow, ROW_CONTROL, RowIcon } from './FormRows'

/** What has been typed so far; lets the sheet keep it when switching to the shared-expense form. `amount` is ALWAYS pesos. */
export interface TransactionDraft {
  amount: string
  note: string
  categoryId: string
  accountId: string
  occurredOn: string
}

interface TransactionFormProps {
  kind: EntryKind
  accounts: readonly Account[]
  /** Categories of `kind` the person can pick. */
  categories: readonly Category[]
  /** Present in edit mode: the form starts with its values. */
  initial?: Transaction
  /** Restores typed values (wins over the account/date defaults, not over `initial`). */
  draft?: TransactionDraft
  onDraftChange?: (draft: TransactionDraft) => void
  isSubmitting: boolean
  submitError: string | null
  onSubmit: (values: TransactionFormValues) => void
  onCreateCategory: () => void
  /** Extra field rendered just above the save button (e.g. the trip an expense belongs to). */
  extra?: ReactNode
  /** Last row of the white card (e.g. "Dividir con un grupo"). */
  extraRow?: ReactNode
  /** Today's allowance in cents (from "Hoy podés gastar"); null/absent without data: the "Te quedan" line is omitted. */
  dailyCents?: number | null
  /** The person's default account (profile). Used only when neither the movement being edited nor the draft names one. */
  defaultAccountId?: string | null
  /**
   * Dólar tarjeta (venta, ARS per USD) for the "ARS | US$" selector. `undefined` hides the selector; `'loading'` and `null`
   * (no rate and none cached) keep US$ disabled, `null` with an explanation. Editing a movement that already has its
   * original in dollars uses its STORED rate, so it never depends on this.
   */
  usdRate?: number | null | 'loading'
}

type Currency = 'ARS' | 'USD'
const CURRENCY_OPTIONS: readonly SegmentOption<Currency>[] = [
  { value: 'ARS', label: 'Pesos' },
  { value: 'USD', label: 'US$' },
]

/** Rate rounded to what the database keeps (4 decimals); the pesos are computed with this same rate. */
const roundRate = (rate: number) => Math.round(rate * 10_000) / 10_000

/** Presentational form for expenses and incomes. Emits parsed values: amount in integer cents. */
/** A text field that opens the phone's keyboard (the amount uses the on-screen keypad: inputMode none). */
function isNativeKeyboardField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select') &&
    target.getAttribute('inputmode') !== 'none'
  )
}

export function TransactionForm({
  kind,
  accounts,
  categories,
  initial,
  draft,
  onDraftChange,
  isSubmitting,
  submitError,
  onSubmit,
  onCreateCategory,
  extra,
  extraRow,
  dailyCents = null,
  defaultAccountId = null,
  usdRate,
}: TransactionFormProps) {
  const online = useOnlineStatus()
  const [nativeKeyboard, setNativeKeyboard] = useState(false)
  // While a finger/mouse is down on the footer (Guardar), the field that loses focus must not rearrange the form: the
  // keypad would come back and push the button away from under the finger, and the tap would land on nothing.
  const pressingFooter = useRef(false)
  const initialUsd = initial ? hasUsdOriginal(initial) : false
  const [currency, setCurrency] = useState<Currency>(initialUsd ? 'USD' : 'ARS')
  // Editing a movement in dollars keeps the rate it was saved with; a new one (or one switched to USD) uses today's.
  const storedRate = initialUsd ? (initial?.fxRate ?? null) : null
  const todayRate = typeof usdRate === 'number' ? usdRate : null
  const rate = storedRate ?? todayRate
  const fxRate = rate === null ? null : roundRate(rate)

  /** Pesos of a USD amount (USD cents) at the rate in use, or null without a rate. */
  const usdCentsToPesos = useCallback(
    (usdCents: number): number | null => {
      if (usdCents <= 0 || fxRate === null || fxRate <= 0) return null
      // The original did not change on an existing movement: keep its exact stored pesos.
      if (initial && initialUsd && usdCents === initial.originalAmountCents && fxRate === storedRate) {
        return initial.amountCents
      }
      return usdToArsCents(usdCents / 100, fxRate)
    },
    [fxRate, initial, initialUsd, storedRate],
  )

  /** Pesos for the typed text in the current currency, or null when it cannot be computed. */
  const pesosFor = useCallback(
    (text: string, cur: Currency): number | null => {
      const typed = parseAmountInput(text)
      if (typed === null || typed <= 0) return null
      return cur === 'ARS' ? typed : usdCentsToPesos(typed)
    },
    [usdCentsToPesos],
  )

  // Adds the USD facts (not typed text) before zod validates, so the schema sees the three together or none.
  const resolver: Resolver<TransactionFormInput, unknown, TransactionFormValues> = (values, ctx, options) => {
    const typed = parseAmountInput(values.amount ?? '')
    const withUsd: TransactionFormInput =
      currency === 'USD'
        ? {
            ...values,
            currency: 'USD',
            fxRate,
            originalAmountCents: typed !== null && typed > 0 ? typed : null,
          }
        : { ...values, currency: 'ARS', fxRate: null, originalAmountCents: null }
    return zodResolver(transactionFormSchema)(withUsd, ctx, options)
  }

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    getValues,
    formState: { errors },
  } = useForm<TransactionFormInput, unknown, TransactionFormValues>({
    resolver,
    defaultValues: {
      kind,
      accountId: pickDefaultAccountId({
        explicit: initial?.accountId,
        draft: draft?.accountId,
        defaultAccountId,
        accounts,
      }),
      categoryId: initial?.categoryId ?? draft?.categoryId ?? '',
      amount: initial
        ? formatAmountInput(initialUsd ? (initial.originalAmountCents ?? initial.amountCents) : initial.amountCents)
        : (draft?.amount ?? ''),
      occurredOn: initial?.occurredOn ?? draft?.occurredOn ?? todayIso(),
      note: initial?.note ?? draft?.note ?? '',
    },
  })

  // Switching Gasto <-> Ingreso keeps what was typed but drops a category of the other kind.
  useEffect(() => {
    setValue('kind', kind)
    const current = watch('categoryId')
    if (current && !categories.some((c) => c.id === current)) setValue('categoryId', '')
  }, [kind, categories, setValue, watch])

  const categoryId = watch('categoryId')
  const amountText = watch('amount') ?? ''
  const accountId = watch('accountId')
  const occurredOn = watch('occurredOn') ?? ''

  useEffect(() => {
    if (!onDraftChange) return
    const subscription = watch((values) => {
      // The draft (it feeds the shared-expense form) is always in pesos.
      const pesos = currency === 'USD' ? pesosFor(values.amount ?? '', 'USD') : null
      onDraftChange({
        amount: currency === 'USD' ? (pesos === null ? '' : formatAmountInput(pesos)) : (values.amount ?? ''),
        note: values.note ?? '',
        categoryId: values.categoryId ?? '',
        accountId: values.accountId ?? '',
        occurredOn: values.occurredOn ?? '',
      })
    })
    return () => subscription.unsubscribe()
  }, [watch, onDraftChange, currency, pesosFor])

  // Switching the currency re-emits the draft (the amount text did not change, its meaning did).
  useEffect(() => {
    if (!onDraftChange) return
    const values = getValues()
    const pesos = currency === 'USD' ? pesosFor(values.amount ?? '', 'USD') : null
    onDraftChange({
      amount: currency === 'USD' ? (pesos === null ? '' : formatAmountInput(pesos)) : (values.amount ?? ''),
      note: values.note ?? '',
      categoryId: values.categoryId ?? '',
      accountId: values.accountId ?? '',
      occurredOn: values.occurredOn ?? '',
    })
  }, [currency, fxRate]) // eslint-disable-line react-hooks/exhaustive-deps

  function pressKey(key: AmountKey) {
    setValue('amount', applyAmountKey(amountText, key), {
      shouldDirty: true,
      shouldValidate: Boolean(errors.amount),
    })
  }

  /** With USD the schema output carries the original; `amount` becomes the peso equivalent (the ledger is in pesos). */
  function submit(values: TransactionFormValues) {
    if (values.currency !== 'USD') {
      const { currency: _c, fxRate: _f, originalAmountCents: _o, ...rest } = values
      void _c
      void _f
      void _o
      onSubmit(rest)
      return
    }
    const pesos = usdCentsToPesos(values.originalAmountCents ?? 0)
    if (pesos === null) return
    onSubmit({ ...values, amount: pesos })
  }

  const today = todayIso()
  const typedCents = parseAmountInput(amountText) ?? 0
  const usdPesos = currency === 'USD' ? usdCentsToPesos(typedCents) : null
  const showSelector = usdRate !== undefined || initialUsd
  const usdDisabled = !initialUsd && todayRate === null
  const rateMissing = usdRate === null && !initialUsd
  const showLeft = kind === 'expense' && dailyCents !== null && occurredOn === today
  const left = showLeft ? todayAfterExpense(dailyCents, currency === 'USD' ? (usdPesos ?? 0) : typedCents).leftCents : 0
  const accountName = accounts.find((a) => a.id === accountId)?.name ?? ''
  const submitLabel = isSubmitting
    ? 'Guardando…'
    : initial
      ? 'Guardar'
      : kind === 'expense'
        ? 'Guardar gasto'
        : 'Guardar ingreso'

  return (
    <form
      onSubmit={handleSubmit(submit)}
      noValidate
      className="flex flex-1 flex-col gap-3"
      // The phone's own keyboard is up while a field other than the amount (which uses the on-screen keypad) has focus.
      onFocusCapture={(event) => {
        if (pressingFooter.current) return
        setNativeKeyboard(isNativeKeyboardField(event.target))
      }}
      onBlurCapture={(event) => {
        if (pressingFooter.current) return
        if (!isNativeKeyboardField(event.relatedTarget)) setNativeKeyboard(false)
      }}
    >
      {showSelector && (
        <div className="flex flex-col gap-1">
          <SegmentedControl
            label="Moneda"
            variant="menta"
            options={CURRENCY_OPTIONS.map((o) => (o.value === 'USD' ? { ...o, disabled: usdDisabled } : o))}
            value={currency}
            onChange={setCurrency}
          />
          {rateMissing && (
            <p role="alert" className="text-center text-[13px] text-text-muted">
              No pudimos traer la cotización del dólar. Probá de nuevo.
            </p>
          )}
        </div>
      )}
      <div className="flex flex-col items-center gap-0.5 py-1">
        <AmountInput
          scale="hero"
          prefix={currency === 'USD' ? 'US$' : '$'}
          aria-label="Monto"
          // The on-screen keypad types; the native keyboard stays closed here (it opens for the other fields).
          inputMode="none"
          invalid={Boolean(errors.amount)}
          size={Math.max(1, amountText.length)}
          data-autofocus
          {...register('amount')}
        />
        {currency === 'USD' && usdPesos !== null && fxRate !== null && (
          <span className="text-[13px] text-text-muted">
            ≈ {formatArs(usdPesos)} al dólar tarjeta {formatRate(fxRate)}
          </span>
        )}
        {showLeft && (
          <span className="text-[13px] text-text-muted">
            Te quedan <AmountDisplay cents={left} className="font-semibold text-ink" /> para hoy
          </span>
        )}
        {errors.currency && (
          <p role="alert" className="text-sm text-expense">
            {errors.currency.message}
          </p>
        )}
        {errors.amount && (
          <p role="alert" className="text-sm text-expense">
            {errors.amount.message}
          </p>
        )}
      </div>

      <div className="shrink-0">
        <div
          role="group"
          aria-label="Categoría"
          className="-mx-[18px] -my-1 flex gap-2 overflow-x-auto px-[18px] py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {categories.map((category) => {
            const Icon = getCategoryIcon(category.icon)
            const selected = category.id === categoryId
            return (
              <button
                key={category.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setValue('categoryId', category.id, { shouldValidate: true })}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-full px-[13px] py-2 font-display text-[13.5px] font-semibold',
                  FOCUS_RING,
                  selected ? 'bg-mint text-white' : 'bg-card text-ink',
                )}
              >
                <Icon aria-hidden="true" className="size-[15px]" strokeWidth={2} />
                {category.name}
              </button>
            )
          })}
          <button
            type="button"
            aria-label="Nueva categoría"
            onClick={onCreateCategory}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full bg-card px-[13px] py-2 font-display text-[13.5px] font-semibold text-text-muted',
              FOCUS_RING,
            )}
          >
            <Plus aria-hidden="true" className="size-[15px]" strokeWidth={2} />
            Nueva
          </button>
        </div>
        {errors.categoryId && (
          <p role="alert" className="mt-2 text-sm text-expense">
            {errors.categoryId.message}
          </p>
        )}
      </div>

      <div className="divide-y divide-line rounded-[26px] bg-card px-4 py-0.5">
        <PickerRow icon={CreditCard} label="Medio de pago" value={accountName}>
          <select aria-label="Cuenta" className={ROW_CONTROL} {...register('accountId')}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {isCreditCard(a) ? `${a.name} · Tarjeta` : a.name}
              </option>
            ))}
          </select>
        </PickerRow>
        {errors.accountId && (
          <p role="alert" className="py-1 text-sm text-expense">
            {errors.accountId.message}
          </p>
        )}
        <PickerRow
          icon={Calendar}
          label="Fecha"
          value={isIsoDate(occurredOn) ? formatRelativeDay(occurredOn, today) : ''}
        >
          <input
            type="date"
            aria-label="Fecha"
            className={ROW_CONTROL}
            {...register('occurredOn')}
          />
        </PickerRow>
        {errors.occurredOn && (
          <p role="alert" className="py-1 text-sm text-expense">
            {errors.occurredOn.message}
          </p>
        )}
        <label
          className={cn(
            'grid grid-cols-[34px_1fr] items-center gap-3 py-2',
            'rounded-xl has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-mint-ink',
          )}
        >
          <RowIcon icon={Pencil} />
          <input
            type="text"
            aria-label="Nombre"
            placeholder="Ej: Supermercado, alquiler"
            maxLength={200}
            className="min-w-0 bg-transparent text-[14.5px] font-medium text-ink outline-none placeholder:text-text-muted"
            {...register('note')}
          />
        </label>
        {errors.note && (
          <p role="alert" className="py-1 text-sm text-expense">
            {errors.note.message}
          </p>
        )}
        {extraRow}
      </div>

      {extra}

      {/* With the phone's keyboard open the on-screen keypad would only take room: it steps aside. */}
      {!nativeKeyboard && <NumericKeypad onKey={pressKey} />}

      {/* mt-auto pins the footer below the keypad; with the phone's keyboard open there's no keypad to pin against, so it would otherwise leave an empty gap above the button. */}
      <div
        onPointerDownCapture={() => {
          pressingFooter.current = true
          const release = () => {
            window.removeEventListener('pointerup', release)
            window.removeEventListener('pointercancel', release)
            // After the click has been delivered (it comes right after pointerup).
            window.setTimeout(() => {
              pressingFooter.current = false
            }, 100)
          }
          window.addEventListener('pointerup', release)
          window.addEventListener('pointercancel', release)
        }}
        className={cn(
          'sticky bottom-0 z-10 flex flex-col gap-2 bg-canvas pb-1 pt-2',
          !nativeKeyboard && 'mt-auto',
        )}
      >
        {submitError && (
          <p role="alert" className="text-center text-sm text-expense">
            {submitError}
          </p>
        )}
        {!online && (
          <p role="status" className="text-center text-sm font-semibold text-text-muted">
            {OFFLINE_MESSAGE}
          </p>
        )}
        <button
          type="submit"
          disabled={isSubmitting || !online}
          // Pressing Guardar must not take the focus away from the field being typed in: that closes the keyboard and
          // moves the button before the tap is registered.
          onMouseDown={(event) => event.preventDefault()}
          className={cn(MINT_PILL, 'h-[54px] text-[16px] font-bold')}
        >
          {!isSubmitting && <Check aria-hidden="true" className="size-5" strokeWidth={2.6} />}
          {submitLabel}
        </button>
      </div>
    </form>
  )
}
