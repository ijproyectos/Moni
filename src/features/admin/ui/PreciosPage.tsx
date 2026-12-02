import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { CATALOG, findService } from '@/features/subscriptions/domain/catalog'
import { formatIsoDate } from '@/features/subscriptions/domain/conversion'
import { argentinaTodayIso } from '@/shared/lib/month'
import { Button } from '@/shared/ui/Button'
import { adminApi } from '../api/adminRepository'
import { useAdminQuery } from '../api/useAdminQuery'
import { describeReferencePriceError } from '../domain/messages'
import {
  daysSinceChecked,
  STALE_PRICE_DAYS,
  validateReferencePriceForm,
  type ReferencePriceFormErrors,
  type TaxChoice,
  type ReferencePriceFormValues,
} from '../domain/referencePriceForm'
import {
  formatReferenceAmount,
  originText,
  priceStatusText,
  taxChoiceOf,
  taxText,
  UNREADABLE_ALERT_RUNS,
} from '../domain/referencePriceStatus'
import type { ReferenceCurrency, ReferencePriceRow } from '../domain/types'
import { HeldPricesCard } from './HeldPricesCard'
import { PriceSourcesCard } from './PriceSourcesCard'
import { ErrorBlock, LoadingBlock, PanelCard, TABLE, TD, TH, TR, TableWrap } from './widgets'

const FIELD =
  'w-full rounded-2xl border border-line bg-card px-4 py-3 text-[16px] text-ink placeholder:text-placeholder'
const NO_PLAN = ''

const emptyForm = (): ReferencePriceFormValues => ({
  serviceId: '',
  plan: NO_PLAN,
  currency: 'ARS',
  monthly: '',
  yearly: '',
  sourceUrl: '',
  checkedOn: argentinaTodayIso(),
  taxIncluded: '',
})

const amountText = (value: number | null) => (value === null ? '' : String(value).replace('.', ','))

const serviceName = (id: string) => findService(id)?.name ?? id

/** Reference prices the subscription form prefills. The owner maintains them here; no app release needed. */
export function PreciosPage() {
  const query = useAdminQuery(['precios'], adminApi.precios)
  const queryClient = useQueryClient()
  const [form, setForm] = useState<ReferencePriceFormValues>(emptyForm)
  const [errors, setErrors] = useState<ReferencePriceFormErrors>({})
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'precios'] })
  const save = useMutation({
    mutationFn: adminApi.upsertReferencePrice,
    onSuccess: async () => {
      await refresh()
      setForm(emptyForm())
    },
  })
  const remove = useMutation({
    mutationFn: adminApi.deleteReferencePrice,
    onSuccess: async () => {
      setConfirmDelete(null)
      await refresh()
    },
  })

  if (query.isPending) return <LoadingBlock />
  if (query.isError) return <ErrorBlock onRetry={() => void query.refetch()} />
  const rows = query.data
  const today = argentinaTodayIso()
  const plans = findService(form.serviceId)?.plans ?? []

  function update<K extends keyof ReferencePriceFormValues>(key: K, value: ReferencePriceFormValues[K]) {
    setForm((current) => ({ ...current, [key]: value }))
    save.reset()
  }

  function edit(row: ReferencePriceRow) {
    setErrors({})
    save.reset()
    setForm({
      serviceId: row.service_id,
      plan: row.plan ?? NO_PLAN,
      currency: row.currency,
      monthly: amountText(row.monthly_amount),
      yearly: amountText(row.yearly_amount),
      sourceUrl: row.source_url,
      checkedOn: row.checked_on,
      taxIncluded: taxChoiceOf(row.tax_included),
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function submit() {
    const result = validateReferencePriceForm(form)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    save.mutate(result.value)
  }

  return (
    <div className="flex flex-col gap-4">
      <HeldPricesCard rows={rows} />

      <PanelCard title="Cargar o editar un precio">
        <p className="text-[14px] text-text-muted">
          Es el precio que se sugiere al agregar una suscripción. En pesos se sugiere tal cual; en
          dólares se multiplica por el dólar tarjeta. Si ya existe ese servicio y plan, se
          actualiza. Un precio guardado acá queda como «Manual»; si el servicio tiene una página
          activa más abajo, la próxima revisión automática puede reemplazarlo.
        </p>
        <div className="grid grid-cols-1 gap-3 min-[700px]:grid-cols-2">
          <label className="flex flex-col gap-1 text-[14px] font-bold">
            Servicio
            <select
              value={form.serviceId}
              onChange={(event) => {
                update('serviceId', event.target.value)
                update('plan', NO_PLAN)
              }}
              className={FIELD}
            >
              <option value="">Elegí un servicio</option>
              {CATALOG.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
              {form.serviceId !== '' && !findService(form.serviceId) && (
                <option value={form.serviceId}>{form.serviceId}</option>
              )}
            </select>
            {errors.serviceId && <span className="text-[13px] text-expense">{errors.serviceId}</span>}
          </label>
          <label className="flex flex-col gap-1 text-[14px] font-bold">
            Plan
            <select
              value={form.plan}
              onChange={(event) => update('plan', event.target.value)}
              className={FIELD}
            >
              <option value={NO_PLAN}>Sin plan</option>
              {plans.map((plan) => (
                <option key={plan} value={plan}>
                  {plan}
                </option>
              ))}
              {form.plan !== NO_PLAN && !plans.includes(form.plan) && (
                <option value={form.plan}>{form.plan}</option>
              )}
            </select>
            {errors.plan && <span className="text-[13px] text-expense">{errors.plan}</span>}
          </label>
          <label className="flex flex-col gap-1 text-[14px] font-bold">
            Moneda
            <select
              value={form.currency}
              onChange={(event) => update('currency', event.target.value as ReferenceCurrency)}
              className={FIELD}
            >
              <option value="ARS">Pesos (ARS)</option>
              <option value="USD">Dólares (USD)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[14px] font-bold">
            Fecha de verificación
            <input
              type="date"
              value={form.checkedOn}
              max={today}
              onChange={(event) => update('checkedOn', event.target.value)}
              className={FIELD}
            />
            {errors.checkedOn && <span className="text-[13px] text-expense">{errors.checkedOn}</span>}
          </label>
          <label className="flex flex-col gap-1 text-[14px] font-bold">
            Impuestos
            <select
              value={form.taxIncluded}
              onChange={(event) => update('taxIncluded', event.target.value as TaxChoice)}
              className={FIELD}
            >
              <option value="">No se sabe</option>
              <option value="no">Sin impuestos</option>
              <option value="yes">Con impuestos</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[14px] font-bold">
            Monto mensual
            <input
              value={form.monthly}
              onChange={(event) => update('monthly', event.target.value)}
              inputMode="decimal"
              placeholder="Ej.: 17999,50"
              className={FIELD}
            />
          </label>
          <label className="flex flex-col gap-1 text-[14px] font-bold">
            Monto anual (total del año)
            <input
              value={form.yearly}
              onChange={(event) => update('yearly', event.target.value)}
              inputMode="decimal"
              placeholder="Opcional"
              className={FIELD}
            />
          </label>
        </div>
        {errors.amount && <p className="text-[13px] text-expense">{errors.amount}</p>}
        <label className="flex flex-col gap-1 text-[14px] font-bold">
          Fuente (página oficial de precios)
          <input
            value={form.sourceUrl}
            onChange={(event) => update('sourceUrl', event.target.value)}
            inputMode="url"
            placeholder="https://…"
            className={FIELD}
          />
          {errors.sourceUrl && <span className="text-[13px] text-expense">{errors.sourceUrl}</span>}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="dark"
            className="h-12 w-auto px-8 text-base"
            disabled={save.isPending}
            onClick={submit}
          >
            {save.isPending ? 'Guardando…' : 'Guardar precio'}
          </Button>
          <Button
            variant="secondary"
            className="h-12 w-auto px-6 text-base"
            onClick={() => {
              setForm(emptyForm())
              setErrors({})
              save.reset()
            }}
          >
            Limpiar
          </Button>
        </div>
        {save.isError && (
          <p role="alert" className="text-[15px] font-semibold text-expense">
            {describeReferencePriceError(save.error)}
          </p>
        )}
        {save.isSuccess && (
          <p role="status" className="text-[15px] font-semibold">
            Precio guardado.
          </p>
        )}
      </PanelCard>

      <PanelCard title="Precios de referencia">
        {rows.length === 0 ? (
          <p className="text-[15px] text-text-muted">
            Todavía no hay precios cargados: la app usa los que trae incluidos.
          </p>
        ) : (
          <TableWrap>
            <table className={TABLE}>
              <thead>
                <tr>
                  <th className={TH}>Servicio</th>
                  <th className={TH}>Plan</th>
                  <th className={TH}>Mensual</th>
                  <th className={TH}>Anual</th>
                  <th className={TH}>Verificado</th>
                  <th className={TH}>Estado</th>
                  <th className={TH}>Impuestos</th>
                  <th className={TH}>Origen</th>
                  <th className={TH}>Fuente</th>
                  <th className={TH}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const key = `${row.service_id}|${row.plan ?? ''}`
                  const age = daysSinceChecked(row.checked_on, today)
                  const stale = age >= STALE_PRICE_DAYS
                  return (
                    <tr key={key} className={TR}>
                      <td className={TD}>{serviceName(row.service_id)}</td>
                      <td className={TD}>{row.plan ?? 'Sin plan'}</td>
                      <td className={TD}>{formatReferenceAmount(row.monthly_amount, row.currency)}</td>
                      <td className={TD}>{formatReferenceAmount(row.yearly_amount, row.currency)}</td>
                      <td className={TD}>
                        {formatIsoDate(row.checked_on)}
                        {stale && (
                          <span className="ml-2 rounded-full bg-sand px-2 py-0.5 text-[12px] font-bold text-expense">
                            Hace {age} días
                          </span>
                        )}
                      </td>
                      <td className={TD}>{priceStatusText(row)}</td>
                      <td className={TD}>{taxText(row.tax_included)}</td>
                      <td className={TD}>{originText(row.origin)}</td>
                      <td className={TD}>
                        <a
                          href={row.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bold underline"
                        >
                          Abrir
                        </a>
                      </td>
                      <td className={TD}>
                        <div className="flex gap-2">
                          <Button
                            variant="secondary"
                            className="min-h-9 w-auto px-3 text-[14px]"
                            onClick={() => edit(row)}
                          >
                            Editar
                          </Button>
                          {confirmDelete === key ? (
                            <Button
                              variant="dark"
                              className="min-h-9 w-auto px-3 text-[14px]"
                              disabled={remove.isPending}
                              onClick={() =>
                                remove.mutate({ serviceId: row.service_id, plan: row.plan })
                              }
                            >
                              Confirmar
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              className="min-h-9 w-auto px-3 text-[14px]"
                              onClick={() => setConfirmDelete(key)}
                            >
                              Eliminar
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        {remove.isError && (
          <p role="alert" className="text-[15px] font-semibold text-expense">
            {describeReferencePriceError(remove.error)}
          </p>
        )}
        <p className="text-[13px] text-text-muted">
          Un precio sin verificar hace {STALE_PRICE_DAYS} días o más se marca para revisarlo. Si borrás
          un precio, la app vuelve al que trae incluido (si lo hay). Una página que no se pudo leer
          {' '}{UNREADABLE_ALERT_RUNS} veces seguidas se marca en «Páginas que se revisan solas».
        </p>
      </PanelCard>

      <PriceSourcesCard />
    </div>
  )
}
