import { useMemo, useRef, useState } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { useDefaultAccountId } from '@/features/accounts/api/useDefaultAccount'
import { isCreditCard } from '@/features/accounts/domain/account'
import { pickDefaultAccountId } from '@/features/accounts/domain/defaultAccount'
import { useCategories } from '@/features/categories/api/useCategories'
import { formatAmountInput, parseAmountInput } from '@/shared/lib/amountInput'
import { formatArs } from '@/shared/lib/money'
import { toUserMessage } from '@/shared/lib/errors'
import { argentinaTodayIso, isIsoDate } from '@/shared/lib/month'
import { weeklyRhythmText } from '@/shared/lib/recurrence'
import { AmountInput } from '@/shared/ui/AmountInput'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { CategoryChip } from '@/shared/ui/CategoryChip'
import { getCategoryIcon } from '@/shared/ui/categoryIcons'
import { ChoiceChip, SectionLabel, Toggle } from '@/shared/ui/kit'
import { SegmentedControl } from '@/shared/ui/SegmentedControl'
import { useToast } from '@/shared/ui/toastContext'
import { useDollarCardRate } from '../api/useDollarCardRate'
import { useReferencePrices } from '../api/useReferencePrices'
import { useCreateSubscription, useUpdateSubscription } from '../api/useSubscriptions'
import {
  CATEGORY_HINTS,
  CUSTOM_SERVICE_ID,
  findService,
  type CatalogService,
} from '../domain/catalog'
import { formatIsoDate, formatRateDate, usdToArsCents } from '../domain/conversion'
import {
  hasAnyReferencePrice,
  mayNeedDollarRate,
  resolveReferencePrice,
} from '../domain/referencePriceTable'
import {
  formatUsdCents,
  periodRhythm,
  type Subscription,
  type SubscriptionCurrency,
  type SubscriptionPeriod,
} from '../domain/subscription'
import { ServiceLogo } from './ServiceLogo'

const fieldClass =
  'h-14 w-full rounded-[18px] border border-line bg-card px-4 text-[17px] text-ink placeholder:text-text-muted'

type Target =
  | { kind: 'catalog'; service: CatalogService }
  | { kind: 'custom'; name: string }
  | { kind: 'edit'; subscription: Subscription }

/**
 * Screen 075 — Nueva suscripción / Editar. A subscription is billed in pesos (ARS, fixed amount) or in dollars
 * (USD): a dollar one keeps its US$ price and each charge converts it to pesos at that day's dólar tarjeta, so
 * the real price (in US$) can be told apart from the dollar moving. For services with a verified reference price
 * (owner-maintained table, bundled prices as fallback), the amount is prefilled until the person edits it: ARS
 * prices as is; USD prices as is in dollar mode, or × dólar tarjeta in peso mode. Edits (currency included) apply
 * to the next charges.
 */
export function SubscriptionFormSheet({
  target,
  onClose,
  onSaved,
}: {
  target: Target
  onClose: () => void
  onSaved?: () => void
}) {
  const toast = useToast()
  const accounts = useAccounts()
  const { defaultAccountId } = useDefaultAccountId()
  const categories = useCategories('expense')
  const create = useCreateSubscription()
  const update = useUpdateSubscription()
  const requestKey = useRef(crypto.randomUUID())
  const saving = useRef(false)
  const today = argentinaTodayIso()

  const editing = target.kind === 'edit' ? target.subscription : null
  const service =
    target.kind === 'catalog'
      ? target.service
      : editing
        ? findService(editing.serviceId)
        : undefined
  const serviceId =
    target.kind === 'catalog' ? target.service.id : (editing?.serviceId ?? CUSTOM_SERVICE_ID)

  const accountList = useMemo(() => accounts.data ?? [], [accounts.data])
  const expenseCategories = useMemo(
    () => (categories.data ?? []).filter((c) => c.archivedAt === null),
    [categories.data],
  )

  const [name, setName] = useState(
    target.kind === 'custom' ? target.name : (editing?.name ?? service?.name ?? ''),
  )
  const [plan, setPlan] = useState(editing?.plan ?? '')
  const [currency, setCurrency] = useState<SubscriptionCurrency>(editing?.currency ?? 'ARS')
  const [text, setText] = useState(editing ? formatAmountInput(editing.amountCents) : '')
  const [usdText, setUsdText] = useState(
    editing?.usdAmountCents != null ? formatAmountInput(editing.usdAmountCents) : '',
  )
  const [period, setPeriod] = useState<SubscriptionPeriod>(editing?.period ?? 'monthly')
  const [nextOn, setNextOn] = useState(editing?.nextChargeOn ?? today)
  const [accountId, setAccountId] = useState(editing?.accountId ?? '')
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? '')
  const [remind, setRemind] = useState(editing?.remind ?? true)
  const [error, setError] = useState<string | null>(null)
  // Once the person types an amount (or edits an existing subscription) it is never auto-updated again.
  const [amountTouched, setAmountTouched] = useState(editing !== null)

  const pricesQuery = useReferencePrices(!editing)
  const priceRows = pricesQuery.data
  const isUsd = currency === 'USD'
  const rateQuery = useDollarCardRate(isUsd || (!editing && mayNeedDollarRate(priceRows, serviceId)))
  const rate = rateQuery.data
  const hint = editing ? undefined : resolveReferencePrice(priceRows, serviceId, plan, period)
  let suggestedCents: number | null = null
  if (hint?.currency === 'ARS') suggestedCents = Math.round(hint.amount * 100)
  else if (hint && rate) suggestedCents = usdToArsCents(hint.amount, rate.sell)
  // Dollar mode: a USD reference price goes in as is (no conversion); a peso one is not a dollar price.
  const suggestedUsdCents = hint?.currency === 'USD' ? Math.round(hint.amount * 100) : null
  const showSuggestion = !amountTouched && (isUsd ? suggestedUsdCents !== null : suggestedCents !== null)
  const amountText =
    showSuggestion && suggestedCents !== null && !isUsd ? formatAmountInput(suggestedCents) : text
  const usdAmountText =
    showSuggestion && suggestedUsdCents !== null && isUsd
      ? formatAmountInput(suggestedUsdCents)
      : usdText

  // Defaults once the lists arrive: the default (or first) account, and a category that suits the kind of service.
  const effectiveAccountId = pickDefaultAccountId({
    explicit: accountId,
    defaultAccountId,
    accounts: accountList,
  })
  const hintedCategory = useMemo(() => {
    const hints = service ? CATEGORY_HINTS[service.category] : CATEGORY_HINTS.memberships
    return expenseCategories.find((c) => hints.includes(c.name.toLowerCase()))?.id
  }, [service, expenseCategories])
  const effectiveCategoryId = categoryId || hintedCategory || ''

  const usdAmountCents = parseAmountInput(usdAmountText) ?? 0
  // Dollar mode: pesos shown and sent are today's equivalent (the server recomputes it from its own stored rate;
  // this one is only its fallback). With no rate at all an edit keeps the current peso estimate.
  const estimatedCents = isUsd
    ? usdAmountCents > 0 && rate
      ? usdToArsCents(usdAmountCents / 100, rate.sell)
      : (editing?.amountCents ?? 0)
    : (parseAmountInput(amountText) ?? 0)
  const amountCents = estimatedCents
  const valid =
    name.trim().length > 0 &&
    (isUsd ? usdAmountCents > 0 : amountCents > 0) &&
    isIsoDate(nextOn) &&
    nextOn >= today &&
    effectiveAccountId !== '' &&
    effectiveCategoryId !== ''

  async function save() {
    if (!valid || saving.current) return
    saving.current = true
    setError(null)
    const input = {
      serviceId,
      name: name.trim(),
      plan: plan.trim() || null,
      amountCents,
      currency,
      usdAmountCents: isUsd ? usdAmountCents : null,
      period,
      nextChargeOn: nextOn,
      accountId: effectiveAccountId,
      categoryId: effectiveCategoryId,
      remind,
    }
    try {
      if (editing) await update.mutateAsync({ id: editing.id, input })
      else await create.mutateAsync({ input, requestKey: requestKey.current })
      toast.show(editing ? `${input.name} actualizada` : `${input.name} agregada`)
      if (onSaved) onSaved()
      else onClose()
    } catch (e) {
      setError(toUserMessage(e))
      saving.current = false
    }
  }

  const busy = create.isPending || update.isPending

  return (
    <BottomSheet title={editing ? 'Editar suscripción' : 'Nueva suscripción'} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <ServiceLogo serviceId={serviceId} size="lg" />
          {target.kind === 'custom' || serviceId === CUSTOM_SERVICE_ID ? (
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              placeholder="Nombre"
              aria-label="Nombre de la suscripción"
              className={fieldClass}
            />
          ) : (
            <p className="font-display text-[24px] font-extrabold leading-7 text-ink">{name}</p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <SectionLabel>Plan</SectionLabel>
          {service?.plans && service.plans.length > 0 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Planes habituales">
              {service.plans.map((p) => (
                <ChoiceChip
                  key={p}
                  selected={plan === p}
                  onClick={() => setPlan(plan === p ? '' : p)}
                >
                  {p}
                </ChoiceChip>
              ))}
            </div>
          )}
          <input
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            maxLength={40}
            placeholder={service?.plans?.length ? 'Otro plan (opcional)' : 'Plan (opcional)'}
            aria-label="Plan"
            className={fieldClass}
          />
          {service?.plans && service.plans.length > 0 && (
            <p className="text-[14px] leading-5 text-text-muted">
              {hasAnyReferencePrice(priceRows, serviceId)
                ? 'Son los planes habituales; algunos traen un precio de referencia.'
                : 'Son los planes habituales; no incluyen precios.'}
            </p>
          )}
        </div>

        <SegmentedControl
          label="Moneda"
          value={currency}
          onChange={setCurrency}
          options={[
            { value: 'ARS', label: 'Pesos' },
            { value: 'USD', label: 'Dólares' },
          ]}
        />

        <div>
          <SectionLabel>{isUsd ? 'Cuánto pagás en dólares' : 'Cuánto pagás en pesos'}</SectionLabel>
          <div className="flex items-end gap-2">
            {isUsd ? (
              <AmountInput
                aria-label="Monto en US$"
                prefix="US$"
                value={usdAmountText}
                onChange={(e) => {
                  setAmountTouched(true)
                  setUsdText(e.target.value)
                }}
                className="min-w-0 flex-1"
              />
            ) : (
              <AmountInput
                aria-label="Monto en pesos"
                prefix="$"
                value={amountText}
                onChange={(e) => {
                  setAmountTouched(true)
                  setText(e.target.value)
                }}
                className="min-w-0 flex-1"
              />
            )}
            <span className="pb-3 text-[15px] text-text-muted">
              {periodRhythm(period)}
            </span>
          </div>
          {isUsd ? (
            <div className="mt-1 flex flex-col gap-1 text-[14px] leading-5 text-text-muted">
              {usdAmountCents > 0 && rate ? (
                <p aria-live="polite">
                  Equivale a ≈ {formatArs(estimatedCents)} hoy (dólar tarjeta{' '}
                  {formatArs(Math.round(rate.sell * 100))}, {formatRateDate(rate.updatedAt)}).
                  {(rateQuery.isError || rateQuery.fetchStatus === 'paused') &&
                    ' No pudimos actualizar la cotización.'}
                </p>
              ) : usdAmountCents > 0 ? (
                <p>No pudimos traer la cotización de hoy. Igual podés guardarla.</p>
              ) : null}
              {showSuggestion && hint?.currency === 'USD' && (
                <p>
                  Precio de referencia, puede variar: {formatUsdCents(suggestedUsdCents ?? 0)} al{' '}
                  {formatIsoDate(hint.checkedOn)}. Podés cambiarlo.
                </p>
              )}
              <p>
                Cada cobro se pasa a pesos al dólar tarjeta de ese día y Moni guarda los dólares:
                así ves si el servicio subió de verdad. Sin impuestos: ajustalo a lo que te cobra
                tu banco.
              </p>
            </div>
          ) : showSuggestion && hint?.currency === 'ARS' ? (
            <p className="mt-1 text-[14px] leading-5 text-text-muted">
              Precio de referencia al {formatIsoDate(hint.checkedOn)}
              {hint.taxIncluded === true
                ? ', con impuestos'
                : hint.taxIncluded === false
                  ? ', sin impuestos'
                  : ''}
              . Podés cambiarlo.
            </p>
          ) : showSuggestion && hint && rate ? (
            <p className="mt-1 text-[14px] leading-5 text-text-muted">
              Precio de referencia, puede variar: USD {hint.amount} ×{' '}
              {formatArs(Math.round(rate.sell * 100))} (dólar tarjeta,{' '}
              {formatRateDate(rate.updatedAt)}).
              {(rateQuery.isError || rateQuery.fetchStatus === 'paused') &&
                ` Cotización del ${formatRateDate(rate.updatedAt)} (no pudimos actualizarla).`}{' '}
              Sin impuestos: ajustalo a lo que te cobra tu banco. En pesos el monto queda fijo; si
              querés que siga al dólar, elegí «Dólares». Precio en dólares al{' '}
              {formatIsoDate(hint.checkedOn)}.
            </p>
          ) : (
            <p className="mt-1 text-[14px] leading-5 text-text-muted">
              Poné lo que te cobra el banco en pesos, con impuestos incluidos. Moni no calcula
              impuestos.
            </p>
          )}
        </div>

        <SegmentedControl
          label="Frecuencia"
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'weekly', label: 'Semanal' },
            { value: 'monthly', label: 'Mensual' },
            { value: 'yearly', label: 'Anual' },
          ]}
        />

        <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[13px] font-extrabold uppercase tracking-[0.1em] text-text-muted">
              Próximo cobro
            </span>
            <input
              type="date"
              value={nextOn}
              min={today}
              onChange={(e) => setNextOn(e.target.value)}
              className={fieldClass}
            />
            {period === 'weekly' && isIsoDate(nextOn) && (
              <span className="text-[14px] leading-5 text-text-muted">
                {weeklyRhythmText(nextOn)}, desde esta fecha.
              </span>
            )}
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[13px] font-extrabold uppercase tracking-[0.1em] text-text-muted">
              Cuenta o tarjeta
            </span>
            <select
              value={effectiveAccountId}
              onChange={(e) => setAccountId(e.target.value)}
              className={fieldClass}
            >
              {accountList.map((a) => (
                <option key={a.id} value={a.id}>
                  {isCreditCard(a) ? `${a.name} · Tarjeta` : a.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <fieldset>
          <legend className="mb-2 text-[13px] font-extrabold uppercase tracking-[0.1em] text-text-muted">
            Categoría del gasto
          </legend>
          <div className="flex flex-wrap gap-2">
            {expenseCategories.map((c) => (
              <CategoryChip
                key={c.id}
                label={c.name}
                icon={getCategoryIcon(c.icon)}
                color={c.color}
                selected={effectiveCategoryId === c.id}
                onClick={() => setCategoryId(c.id)}
              />
            ))}
          </div>
        </fieldset>

        <div className="flex items-center gap-3 rounded-[18px] border border-line bg-card px-4 py-3">
          <span className="flex-1">
            <span className="block text-[17px] font-extrabold">Avisarme antes del cobro</span>
            <span className="block text-[14px] text-text-muted">
              Un día antes, en Moni y con una notificación push
            </span>
          </span>
          <Toggle label="Avisarme antes del cobro" checked={remind} onChange={setRemind} />
        </div>

        {editing && (
          <p className="text-[14px] leading-5 text-text-muted">
            Los cambios valen para los próximos cobros. Los que ya se registraron no se modifican.
          </p>
        )}
        {error && (
          <p role="alert" className="text-center text-sm text-expense">
            {error}
          </p>
        )}
        <Button disabled={!valid || busy} onClick={() => void save()}>
          {busy ? 'Guardando…' : 'Guardar'}
        </Button>
      </div>
    </BottomSheet>
  )
}
