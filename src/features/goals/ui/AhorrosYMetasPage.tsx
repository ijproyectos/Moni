import { ChevronRight, Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import {
  balanceOf,
  formatSaving,
  visibleCurrencies,
  type AhorroCurrency,
  type AhorroKind,
} from '@/features/ahorros/domain/ahorros'
import { useAhorros } from '@/features/ahorros/api/useAhorros'
import { AhorroSheet } from '@/features/ahorros/ui/AhorroSheet'
import { useSecondaryCurrency } from '@/features/settings/api/useSecondaryCurrency'
import { Button } from '@/shared/ui/Button'
import { EmptyGoalsCard } from './EmptyGoalsCard'
import { EmptyState } from '@/shared/ui/EmptyState'
import { MentaHeader } from '@/shared/ui/MentaHeader'
import { MENTA_CIRCLE } from '@/shared/ui/mentaStyles'
import { Skeleton } from '@/shared/ui/Skeleton'
import { todayIso } from '@/shared/lib/month'
import mascotAssistant from '@/assets/mascot/personaje_metas-de-ahorro.svg'
import { useSavings } from '../api/useSavings'
import { goalsByStatus } from '../domain/savings'
import { GoalRingCard } from './GoalRingCard'
import { NewGoalSheet } from './NewGoalSheet'

const MAX_GOALS_SHOWN = 3

type Sheet = { kind: AhorroKind; currency: AhorroCurrency } | null

/**
 * Explorar entra acá: resume Ahorros (saldo por moneda) arriba y Metas de ahorro (las activas) abajo, cada uno
 * con un link a su pantalla completa. No duplica lógica: reusa los hooks y componentes de cada feature.
 */
export function AhorrosYMetasPage() {
  const navigate = useNavigate()
  const ahorros = useAhorros()
  const savings = useSavings()
  const { usesUsd } = useSecondaryCurrency()
  const [sheet, setSheet] = useState<Sheet>(null)
  const [creatingGoal, setCreatingGoal] = useState(false)
  const today = todayIso()

  const entries = ahorros.data ?? []
  const currencies = visibleCurrencies(usesUsd, entries)
  const goals = savings.data?.allGoals ?? []
  const active = goalsByStatus(goals, 'active')
  const shown = active.slice(0, MAX_GOALS_SHOWN)
  const usdAssigned = savings.data?.usdSavings.assignedCents ?? 0

  return (
    <section className="flex flex-col gap-3 px-[18px] pb-4 pt-1">
      <MentaHeader title="Ahorros y metas" backTo="/mas" />

      <section aria-labelledby="ahorros-heading" className="flex flex-col gap-3">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <h2 id="ahorros-heading" className="text-[13px] font-bold uppercase tracking-[0.14em] text-text-muted">
            Ahorros
          </h2>
          <Link to="/ahorros" className="flex min-h-11 items-center whitespace-nowrap text-[14px] font-extrabold underline">
            Ver historial completo
          </Link>
        </div>
        {ahorros.isLoading ? (
          <Skeleton className="h-24" />
        ) : ahorros.isError ? (
          <EmptyState
            mascotUrl={mascotAssistant}
            title="No pudimos cargar tus ahorros"
            description="Revisá tu conexión y probá de nuevo."
            action={<Button onClick={() => void ahorros.refetch()}>Reintentar</Button>}
          />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {currencies.map(({ code, label }) => {
              const balance = balanceOf(entries, code)
              return (
                <li key={code} className="rounded-[26px] bg-card p-4">
                  <p className="text-[14px] font-bold text-text-muted">{label} ({code})</p>
                  <p className="mt-1 whitespace-nowrap font-display text-[clamp(22px,7.4vw,28px)] font-extrabold leading-none tracking-[-0.02em]">
                    {formatSaving(balance, code)}
                  </p>
                  {code === 'USD' && usdAssigned > 0 && (
                    <p className="mt-1 text-[13px] leading-4 text-text-muted">
                      {formatSaving(usdAssigned, 'USD')} reservados en metas
                    </p>
                  )}
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSheet({ kind: 'deposit', currency: code })}
                      aria-label={`Agregar ahorro en ${label.toLowerCase()}`}
                      className="flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-forest px-2 text-[14px] font-extrabold text-cream"
                    >
                      <Plus aria-hidden="true" className="size-4" strokeWidth={2.5} /> Agregar
                    </button>
                    <button
                      type="button"
                      disabled={balance <= 0}
                      onClick={() => setSheet({ kind: 'withdrawal', currency: code })}
                      aria-label={`Retirar ahorro en ${label.toLowerCase()}`}
                      className="flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border-2 border-line px-2 text-[14px] font-extrabold disabled:opacity-50"
                    >
                      <Minus aria-hidden="true" className="size-4" strokeWidth={2.5} /> Retirar
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="metas-heading" className="flex flex-col gap-3">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <h2 id="metas-heading" className="text-[13px] font-bold uppercase tracking-[0.14em] text-text-muted">
            Metas de ahorro
          </h2>
          <button
            type="button"
            aria-label="Agregar una meta"
            onClick={() => setCreatingGoal(true)}
            className={MENTA_CIRCLE}
          >
            <Plus aria-hidden="true" className="size-5" strokeWidth={2} />
          </button>
        </div>
        {savings.isLoading ? (
          <Skeleton className="h-36" />
        ) : savings.isError ? (
          <EmptyState
            mascotUrl={mascotAssistant}
            title="No pudimos cargar tus metas"
            description="Revisá tu conexión y probá de nuevo."
            action={<Button onClick={() => void savings.refetch()}>Reintentar</Button>}
          />
        ) : active.length === 0 ? (
          <EmptyGoalsCard
            description="Reservá plata en pesos o dólares para un viaje, un auto o tu fondo de emergencia."
            onCreate={() => setCreatingGoal(true)}
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {shown.map((goal) => (
              <li key={goal.id}>
                <GoalRingCard
                  goal={goal}
                  today={savings.data?.today ?? today}
                  rows={null}
                  onOpen={() => navigate(`/metas/${goal.id}`)}
                />
              </li>
            ))}
          </ul>
        )}
        {!savings.isLoading && !savings.isError && active.length > 0 && (
          <Link
            to="/metas"
            className="flex min-h-11 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-card text-[14px] font-extrabold"
          >
            Ver todas las metas ({goals.length})
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        )}
      </section>

      {sheet && <AhorroSheet kind={sheet.kind} currency={sheet.currency} onClose={() => setSheet(null)} />}
      {creatingGoal && <NewGoalSheet onClose={() => setCreatingGoal(false)} />}
    </section>
  )
}
