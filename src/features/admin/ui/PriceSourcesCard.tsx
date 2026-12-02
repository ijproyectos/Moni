import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { CATALOG, findService } from '@/features/subscriptions/domain/catalog'
import { formatIsoDate } from '@/features/subscriptions/domain/conversion'
import { Button } from '@/shared/ui/Button'
import { adminApi } from '../api/adminRepository'
import { useAdminQuery } from '../api/useAdminQuery'
import { describeReferencePriceError } from '../domain/messages'
import {
  validatePriceSourceForm,
  type PriceSourceFormErrors,
  type PriceSourceFormValues,
} from '../domain/priceSourceForm'
import { UNREADABLE_ALERT_RUNS } from '../domain/referencePriceStatus'
import type { PriceSourceRow, ReferenceCurrency } from '../domain/types'
import { ErrorBlock, LoadingBlock, PanelCard, TABLE, TD, TH, TR, TableWrap } from './widgets'

const FIELD =
  'w-full rounded-2xl border border-line bg-card px-4 py-3 text-[16px] text-ink placeholder:text-placeholder'

const emptyForm = (): PriceSourceFormValues => ({
  serviceId: '',
  sourceUrl: '',
  currency: 'ARS',
  enabled: true,
})

const serviceName = (id: string) => findService(id)?.name ?? id

/** Official pages the automatic refresh reads (every 15 days or so). Add, edit, enable or disable them here. */
export function PriceSourcesCard() {
  const query = useAdminQuery(['precio_fuentes'], adminApi.precioFuentes)
  const queryClient = useQueryClient()
  const [form, setForm] = useState<PriceSourceFormValues>(emptyForm)
  const [errors, setErrors] = useState<PriceSourceFormErrors>({})

  const save = useMutation({
    mutationFn: adminApi.upsertPriceSource,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'precio_fuentes'] })
      setForm(emptyForm())
    },
  })

  if (query.isPending) return <LoadingBlock />
  if (query.isError) return <ErrorBlock onRetry={() => void query.refetch()} />

  function edit(row: PriceSourceRow) {
    setErrors({})
    save.reset()
    setForm({
      serviceId: row.service_id,
      sourceUrl: row.source_url,
      currency: row.expected_currency,
      enabled: row.enabled,
    })
  }

  function submit(values: PriceSourceFormValues) {
    const result = validatePriceSourceForm(values)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    save.mutate(result.value)
  }

  return (
    <PanelCard title="Páginas que se revisan solas">
      <p className="text-[14px] text-text-muted">
        Cada 15 días, más o menos (los días 1 y 16), Moni lee estas páginas oficiales y actualiza
        los precios de sus planes. Si un servicio tiene la página activa, la revisión puede
        reemplazar un precio cargado a mano; un cambio muy grande queda en espera para que lo
        confirmes. Solo sirven páginas que muestren el precio mensual por plan para Argentina.
      </p>
      {query.data.length === 0 ? (
        <p className="text-[15px] text-text-muted">Todavía no hay páginas cargadas.</p>
      ) : (
        <TableWrap>
          <table className={TABLE}>
            <thead>
              <tr>
                <th className={TH}>Servicio</th>
                <th className={TH}>Página</th>
                <th className={TH}>Moneda</th>
                <th className={TH}>Estado</th>
                <th className={TH}>Última revisión</th>
                <th className={TH}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((row) => (
                <tr key={row.service_id} className={TR}>
                  <td className={TD}>{serviceName(row.service_id)}</td>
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
                  <td className={TD}>{row.expected_currency}</td>
                  <td className={TD}>
                    {row.enabled ? 'Activa' : 'Desactivada'}
                    {row.enabled && row.consecutive_failures >= UNREADABLE_ALERT_RUNS && (
                      <span className="ml-2 rounded-full bg-sand px-2 py-0.5 text-[12px] font-bold text-expense">
                        No se pudo leer {row.consecutive_failures} veces seguidas
                      </span>
                    )}
                  </td>
                  <td className={TD}>
                    {row.last_run_at ? formatIsoDate(row.last_run_at.slice(0, 10)) : 'Todavía no'}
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
                      <Button
                        variant="ghost"
                        className="min-h-9 w-auto px-3 text-[14px]"
                        disabled={save.isPending}
                        onClick={() =>
                          submit({
                            serviceId: row.service_id,
                            sourceUrl: row.source_url,
                            currency: row.expected_currency,
                            enabled: !row.enabled,
                          })
                        }
                      >
                        {row.enabled ? 'Desactivar' : 'Activar'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      <div className="grid grid-cols-1 gap-3 min-[700px]:grid-cols-2">
        <label className="flex flex-col gap-1 text-[14px] font-bold">
          Servicio
          <select
            value={form.serviceId}
            onChange={(event) => setForm({ ...form, serviceId: event.target.value })}
            className={FIELD}
          >
            <option value="">Elegí un servicio</option>
            {CATALOG.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
              </option>
            ))}
          </select>
          {errors.serviceId && <span className="text-[13px] text-expense">{errors.serviceId}</span>}
        </label>
        <label className="flex flex-col gap-1 text-[14px] font-bold">
          Moneda de los precios
          <select
            value={form.currency}
            onChange={(event) => setForm({ ...form, currency: event.target.value as ReferenceCurrency })}
            className={FIELD}
          >
            <option value="ARS">Pesos (ARS)</option>
            <option value="USD">Dólares (USD)</option>
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1 text-[14px] font-bold">
        Página oficial de precios
        <input
          value={form.sourceUrl}
          onChange={(event) => setForm({ ...form, sourceUrl: event.target.value })}
          inputMode="url"
          placeholder="https://…"
          className={FIELD}
        />
        {errors.sourceUrl && <span className="text-[13px] text-expense">{errors.sourceUrl}</span>}
      </label>
      <label className="flex items-center gap-2 text-[15px] font-bold">
        <input
          type="checkbox"
          checked={form.enabled}
          onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
        />
        Revisar esta página automáticamente
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="dark"
          className="h-12 w-auto px-8 text-base"
          disabled={save.isPending}
          onClick={() => submit(form)}
        >
          {save.isPending ? 'Guardando…' : 'Guardar página'}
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
          Página guardada.
        </p>
      )}
    </PanelCard>
  )
}
