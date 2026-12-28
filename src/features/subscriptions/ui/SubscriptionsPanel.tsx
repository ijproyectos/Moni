import { BellRing, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import mascotAlert from '@/assets/mascot/expresion_atento.svg'
import mascotAssistant from '@/assets/mascot/personaje_asistente.svg'
import { useCategories } from '@/features/categories/api/useCategories'
import type { Category } from '@/features/categories/domain/category'
import { useAnts } from '@/features/insights/api/useAnts'
import { AntBadge } from '@/features/insights/ui/AntBadge'
import { formatCompactDate, formatRelativeDay } from '@/shared/lib/dates'
import { toUserMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/Button'
import { cn } from '@/shared/ui/cn'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { EmptyState } from '@/shared/ui/EmptyState'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { SectionLabel } from '@/shared/ui/kit'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useToast } from '@/shared/ui/toastContext'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import {
  useDismissDuplicate,
  useLinkChargeToExpense,
  useMarkChargeNotCharged,
  useSubscriptions,
} from '../api/useSubscriptions'
import {
  antSubscriptions,
  monthlyAmountCents,
  formatUsdCents,
  isUsdSubscription,
  monthlyEstimateCents,
  needsAttention,
  remindersFor,
  upcomingCharges,
  withStatus,
  yearlyEstimateCents,
  type Subscription,
  type SubscriptionCharge,
  periodRhythm,
} from '../domain/subscription'
import { ChargeRow } from './ChargeRow'
import { ServiceLogo } from './ServiceLogo'
import { SubscriptionDetailSheet } from './SubscriptionDetailSheet'
import { SubscriptionFormSheet } from './SubscriptionFormSheet'

function FilterChip({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: string
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'shrink-0 whitespace-nowrap rounded-full px-3.5 py-[7px] text-[13.5px] font-medium',
        FOCUS_RING,
        selected ? 'bg-ink text-canvas' : 'bg-card text-ink',
      )}
    >
      {children}
    </button>
  )
}

const HISTORY_SHOWN = 12

/** Screen 074 — Suscripciones, saved in the database and charged by the server on their dates. */
export function SubscriptionsPanel({ onAdd }: { onAdd: () => void }) {
  const toast = useToast()
  const formatMoney = useFormatMoney()
  const query = useSubscriptions()
  const categoriesQuery = useCategories()
  const notCharged = useMarkChargeNotCharged()
  const link = useLinkChargeToExpense()
  const dismiss = useDismissDuplicate()
  // A push (or a notice) opens the subscription it is about: ?suscripcion=<id>.
  const [params] = useSearchParams()
  const [openId, setOpenId] = useState<string | null>(() => params.get('suscripcion'))
  const [editing, setEditing] = useState<Subscription | null>(null)
  const [reverting, setReverting] = useState<SubscriptionCharge | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null)
  const categoriesById = new Map((categoriesQuery.data ?? []).map((c) => [c.id, c]))
  const antsQuery = useAnts(query.data?.today ?? new Date().toISOString().slice(0, 10))
  const thresholdCents = antsQuery.data?.thresholdCents ?? null

  if (query.isLoading) {
    return (
      <div role="status" aria-label="Cargando suscripciones" className="flex flex-col gap-3">
        <Skeleton className="h-36" />
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    )
  }
  if (query.isError || !query.data) {
    return (
      <EmptyState
        mascotUrl={mascotAlert}
        title="No pudimos cargar tus suscripciones"
        description="Revisá tu conexión y probá de nuevo."
        action={<Button onClick={() => void query.refetch()}>Reintentar</Button>}
      />
    )
  }

  const { subscriptions: allSubscriptions, charges, today } = query.data
  const chipCategories = [...new Set(allSubscriptions.map((s) => s.categoryId))]
    .map((id) => categoriesById.get(id))
    .filter((c): c is Category => Boolean(c))
    .sort((a, b) => a.name.localeCompare(b.name))
  const subscriptions = categoryFilter
    ? allSubscriptions.filter((s) => s.categoryId === categoryFilter)
    : allSubscriptions
  const byId = new Map(subscriptions.map((s) => [s.id, s]))
  const active = withStatus(subscriptions, 'active')
  const paused = withStatus(subscriptions, 'paused')
  const cancelled = withStatus(subscriptions, 'cancelled')
  const upcoming = upcomingCharges(subscriptions)
  const reminders = remindersFor(subscriptions, today)
  const ants = thresholdCents !== null ? antSubscriptions(active, thresholdCents) : []
  const antTotalCents = ants.reduce((sum, s) => sum + monthlyAmountCents(s), 0)
  const known = charges.filter((c) => byId.has(c.subscriptionId))
  // Charges that need a decision are listed once, under "Para revisar"; the history has the rest.
  const attention = known.filter(needsAttention)
  const history = known.filter((c) => !needsAttention(c))
  const shown = showAll ? history : history.slice(0, HISTORY_SHOWN)
  const busy = notCharged.isPending || link.isPending || dismiss.isPending
  const open = openId ? byId.get(openId) : undefined

  async function run(action: Promise<unknown>, done: string) {
    try {
      await action
      toast.show(done)
    } catch (e) {
      toast.show(toUserMessage(e), { tone: 'error' })
    }
  }

  const rowHandlers = {
    onOpenDetail: (c: SubscriptionCharge) => setOpenId(c.subscriptionId),
    onNotCharged: (c: SubscriptionCharge) => setReverting(c),
    onLink: (c: SubscriptionCharge) =>
      c.possibleDuplicate
        ? void run(
            link.mutateAsync({ chargeId: c.id, transactionId: c.possibleDuplicate.id }),
            'Listo: queda el gasto que cargaste vos',
          )
        : undefined,
    onDismiss: (c: SubscriptionCharge) =>
      void run(dismiss.mutateAsync(c.id), 'Listo, no es un duplicado'),
  }

  return (
    <>
      <section className="rounded-[28px] bg-forest p-5 text-cream">
        <p className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-text-muted-on-dark">
          Tenés
        </p>
        <p className="flex items-baseline gap-2 font-display font-extrabold">
          <span className="text-[clamp(30px,9vw,38px)] leading-tight">{active.length}</span>
          <span className="text-[22px]">
            {active.length === 1 ? 'suscripción activa' : 'suscripciones activas'}
          </span>
        </p>
        <p className="text-[16px] text-text-muted-on-dark">
          {formatMoney(monthlyEstimateCents(subscriptions))} por mes ·{' '}
          {formatMoney(yearlyEstimateCents(subscriptions))} al año
        </p>
        <p className="mt-1 text-[13px] text-text-muted-on-dark">
          Estimado en pesos, según lo que cargaste (las de dólares, al último dólar tarjeta).
        </p>
        {ants.length > 0 && (
          <p className="mt-2 text-[13px] text-text-muted-on-dark">
            Tenés {ants.length} {ants.length === 1 ? 'suscripción chica' : 'suscripciones chicas'}{' '}
            {ants.length === 1 ? 'que suma' : 'que suman'}{' '}
            {formatMoney(antTotalCents)} por mes — del tipo que se olvida que se paga.
          </p>
        )}
      </section>

      {chipCategories.length > 0 && (
        <div
          role="group"
          aria-label="Filtrar por categoría"
          className="no-scrollbar -mr-[18px] flex shrink-0 gap-2 overflow-x-auto pr-[18px]"
        >
          <FilterChip selected={categoryFilter === null} onClick={() => setCategoryFilter(null)}>
            Todas
          </FilterChip>
          {chipCategories.map((c) => (
            <FilterChip
              key={c.id}
              selected={categoryFilter === c.id}
              onClick={() => setCategoryFilter(categoryFilter === c.id ? null : c.id)}
            >
              {c.name}
            </FilterChip>
          ))}
        </div>
      )}

      {reminders.length > 0 && (
        <div className="flex flex-col gap-2 rounded-[22px] border-2 border-dashed border-line px-4 py-3">
          {reminders.map((r) => (
            <p key={r.subscriptionId} className="flex items-start gap-2 text-[16px] leading-5">
              <BellRing aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <span>
                <strong className="font-extrabold">{r.text}</strong>
              </span>
            </p>
          ))}
          <p className="text-[13px] text-text-muted">
            Te avisamos dentro de Moni y con una notificación push al celular.
          </p>
        </div>
      )}

      {subscriptions.length === 0 && (
        <div className="rounded-[24px] border border-line bg-card p-4">
          <EmptyState
            mascotUrl={mascotAssistant}
            title="Todavía no cargaste suscripciones"
            description="Elegí Netflix, ChatGPT, tu gimnasio o la que sea: Moni registra el gasto el día del cobro."
            action={<Button onClick={onAdd}>Agregar una suscripción</Button>}
          />
        </div>
      )}

      {attention.length > 0 && (
        <>
          <SectionLabel>Para revisar</SectionLabel>
          <ul className="divide-y divide-line rounded-[24px] border border-line bg-card">
            {attention.map((c) => {
              const s = byId.get(c.subscriptionId)
              return s ? (
                <ChargeRow
                  key={c.id}
                  charge={c}
                  subscription={s}
                  today={today}
                  busy={busy}
                  {...rowHandlers}
                />
              ) : null
            })}
          </ul>
        </>
      )}

      {upcoming.length > 0 && (
        <>
          <SectionLabel>Próximos cobros</SectionLabel>
          <ul className="divide-y divide-line rounded-[24px] border border-line bg-card">
            {upcoming.map((s) => (
              <SubscriptionRow
                key={s.id}
                subscription={s}
                category={categoriesById.get(s.categoryId)}
                isAnt={thresholdCents !== null && monthlyAmountCents(s) <= thresholdCents}
                today={today}
                onOpen={() => setOpenId(s.id)}
              />
            ))}
          </ul>
        </>
      )}

      {history.length > 0 && (
        <>
          <SectionLabel>Historial de pagos</SectionLabel>
          <ul className="divide-y divide-line rounded-[24px] border border-line bg-card">
            {shown.map((c) => {
              const s = byId.get(c.subscriptionId)
              return s ? (
                <ChargeRow
                  key={c.id}
                  charge={c}
                  subscription={s}
                  today={today}
                  busy={busy}
                  {...rowHandlers}
                />
              ) : null
            })}
          </ul>
          {history.length > HISTORY_SHOWN && !showAll && (
            <Button variant="ghost" className="text-ink" onClick={() => setShowAll(true)}>
              Ver todo el historial
            </Button>
          )}
        </>
      )}

      {paused.length > 0 && (
        <>
          <SectionLabel>Pausadas</SectionLabel>
          <ul className="divide-y divide-line rounded-[24px] border border-line bg-card">
            {paused.map((s) => (
              <SubscriptionRow
                key={s.id}
                subscription={s}
                category={categoriesById.get(s.categoryId)}
                today={today}
                muted
                onOpen={() => setOpenId(s.id)}
              />
            ))}
          </ul>
        </>
      )}

      {cancelled.length > 0 && (
        <>
          <SectionLabel>Canceladas en Moni</SectionLabel>
          <ul className="divide-y divide-line rounded-[24px] border border-line bg-card">
            {cancelled.map((s) => (
              <SubscriptionRow
                key={s.id}
                subscription={s}
                category={categoriesById.get(s.categoryId)}
                today={today}
                muted
                onOpen={() => setOpenId(s.id)}
              />
            ))}
          </ul>
        </>
      )}

      {open && !editing && (
        <SubscriptionDetailSheet
          subscription={open}
          charges={charges}
          today={today}
          busy={busy}
          onEdit={() => setEditing(open)}
          onClose={() => setOpenId(null)}
          {...rowHandlers}
        />
      )}
      {editing && (
        <SubscriptionFormSheet
          target={{ kind: 'edit', subscription: editing }}
          onClose={() => setEditing(null)}
        />
      )}
      {reverting && (
        <ConfirmDialog
          title="¿Anular este cobro?"
          message={`Moni anula el gasto de ${formatMoney(reverting.amountCents)} del ${formatCompactDate(reverting.dueOn)} y devuelve el importe a la cuenta. El cobro queda en el historial como «Sin cobro». Si el servicio sí te cobró, no lo anules.`}
          confirmLabel="Anular cobro"
          cancelLabel="Volver"
          isBusy={notCharged.isPending}
          onConfirm={() => {
            const charge = reverting
            setReverting(null)
            void run(notCharged.mutateAsync(charge.id), 'Cobro anulado')
          }}
          onCancel={() => setReverting(null)}
        />
      )}
    </>
  )
}

function SubscriptionRow({
  subscription: s,
  category,
  isAnt = false,
  today,
  muted = false,
  onOpen,
}: {
  subscription: Subscription
  category: Category | undefined
  isAnt?: boolean
  today: string
  muted?: boolean
  onOpen: () => void
}) {
  const formatMoney = useFormatMoney()
  const when =
    s.status === 'active'
      ? `cobra ${formatRelativeDay(s.nextChargeOn, today).toLowerCase()}`
      : s.status === 'paused'
        ? 'pausada'
        : 'cancelada en Moni'
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${s.name}, ${when}${category ? `, ${category.name}` : ''}${isAnt ? ', gasto hormiga' : ''}`}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <ServiceLogo
          serviceId={s.serviceId}
          size="md"
          className={muted ? 'opacity-60' : undefined}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="line-clamp-2 min-w-0 break-words text-[18px] font-extrabold">{s.name}</span>
            {isAnt && <AntBadge />}
          </span>
          <span className="line-clamp-2 block break-words text-[15px] leading-5 text-text-muted">
            {when} · {category ? `${category.name} · ` : ''}
            {s.accountName}
          </span>
        </span>
        <span className="text-right">
          <span className="block text-[18px] font-extrabold">
            {isUsdSubscription(s) && s.usdAmountCents !== null
              ? formatUsdCents(s.usdAmountCents)
              : formatMoney(s.amountCents)}
          </span>
          {isUsdSubscription(s) && (
            <span className="block text-[13px] text-text-muted">≈ {formatMoney(s.amountCents)}</span>
          )}
          <span className="block text-[14px] text-text-muted">
            {periodRhythm(s.period)}
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-text-muted" />
      </button>
    </li>
  )
}
