import { Award, ChevronRight, Gift, Heart, Plus, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/shared/ui/Button'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { Kicker } from '@/shared/ui/Kicker'
import { MentaHeader } from '@/shared/ui/MentaHeader'
import { MENTA_CIRCLE } from '@/shared/ui/mentaStyles'
import mascotAssistant from '@/assets/mascot/personaje_metas-de-ahorro.svg'
import { FEATURES } from '@/shared/config/features'
import { formatMonthShortYear } from '@/shared/lib/dates'
import { toUserMessage } from '@/shared/lib/errors'
import { todayIso } from '@/shared/lib/month'
import { EmptyGoalsCard } from './EmptyGoalsCard'
import { EmptyState } from '@/shared/ui/EmptyState'
import { SegmentedControl } from '@/shared/ui/SegmentedControl'
import { Skeleton } from '@/shared/ui/Skeleton'
import {
  Avatar,
  DashedButton,
  IconTile,
  MoniSays,
  ProgressBar,
} from '@/shared/ui/kit'
import { monthlyNeeded, percentLabel, progress, splitMonthly, type Goal } from '../domain/goals'
import { useSavings, useSavingsPlanData } from '../api/useSavings'
import { useAchievements } from '../api/useAchievements'
import { unlockedCount } from '../domain/achievements'
import { activeTotals, goalsByStatus, type SavingsGoal } from '../domain/savings'
import { useGoals } from '../mock/goalsStore'
import { GoalRingCard } from './GoalRingCard'
import { planDataFor, planNow, recommend } from '../domain/savingsPlan'
import { yearSavings } from '../domain/savingsYear'
import mascotMoni from '@/assets/mascot/personaje_asistente.svg'
import { SavingsHero } from './goalVisuals'
import { usePlanAccess } from '@/features/plus/api/usePlanAccess'
import { PlusPromoDialog } from '@/features/plus/ui/PlusPromoDialog'
import { NewGoalSheet } from './NewGoalSheet'
import { SavingsGoalCard } from './SavingsGoalCard'
import { SavingsNotices } from './SavingsNotices'
import { SharedGoalSheet } from './SharedGoalSheet'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'

type Tab = 'mine' | 'shared'

// Screens 023 / 024 / 137 — Metas.
export function GoalsPage() {
  // Personal goals are real (Supabase); the shared ones are still a simulation.
  const sharedGoals = useGoals()
  const savings = useSavings()
  const planData = useSavingsPlanData()
  // Same source as the profile row and "Mis logros": the derived achievements.
  const achievements = useAchievements()
  const [showOthers, setShowOthers] = useState(false)
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState(false)
  const [creatingShared, setCreatingShared] = useState(false)
  // Free plan: ONE goal in total (any state). Past that, a new one shows the Moni Plus promo (existing goals are never touched).
  const access = usePlanAccess()
  const [promo, setPromo] = useState(false)
  const shared = sharedGoals.filter((g) => g.shared)
  const all = savings.data?.allGoals ?? []
  const arsGoals = savings.data?.goals ?? []
  const active = goalsByStatus(all, 'active')
  const done = goalsByStatus(all, 'completed')
  const others = goalsByStatus(all, 'paused', 'archived')
  const startCreating = () => (access.canCreate('goals', all.length) ? setCreating(true) : setPromo(true))
  const tab: Tab =
    FEATURES.sharedGoals && params.get('tab') === 'shared' && shared.length > 0 ? 'shared' : 'mine'
  const today = todayIso()
  const plan = savings.data && planData.data
    ? planNow({ today: savings.data.today, goals: savings.data.goals, data: planDataFor(planData.data, 'ARS') })
    : null
  // Only advice that asks for something; "vas bien" style notes would be filler.
  const advice = plan ? recommend(plan) : null
  const suggestion =
    advice && ['attention', 'month_short', 'last_month_short'].includes(advice.kind) ? advice : null

  return (
    <section className="flex flex-col gap-3 px-[18px] pb-4 pt-1">
      <MentaHeader
        title="Metas de ahorro"
        subtitle={
          tab === 'mine' && active.length > 0
            ? `${active.length} ${active.length === 1 ? 'meta activa' : 'metas activas'}`
            : undefined
        }
        backTo="/mas"
        action={
          <button
            type="button"
            aria-label="Agregar una meta"
            onClick={startCreating}
            className={MENTA_CIRCLE}
          >
            <Plus aria-hidden="true" className="size-5" strokeWidth={2} />
          </button>
        }
      />

      {shared.length > 0 && tab === 'shared' && (
        <SegmentedControl
          variant="menta"
          label="Tipo de metas"
          value={tab}
          onChange={(t) => setParams(t === 'shared' ? { tab: 'shared' } : {}, { replace: true })}
          options={[
            { value: 'mine', label: 'Mías' },
            { value: 'shared', label: 'Compartidas' },
          ]}
        />
      )}

      {tab === 'mine' ? (
        <>
          <SavingsNotices />
          {goalsByStatus(arsGoals, 'active').length > 0 && (
            <MineSummary
              goals={arsGoals}
              year={planData.data ? yearSavings(planDataFor(planData.data, 'ARS').months, savings.data?.today ?? today) : null}
            />
          )}
          {FEATURES.sharedGoals && (
            <>
              {shared[0] ? (
                <SharedTeaser
                  goal={shared[0]}
                  onOpen={() => setParams({ tab: 'shared' }, { replace: true })}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setCreatingShared(true)}
                  className="flex min-h-[76px] w-full items-center gap-3 rounded-[22px] border-2 border-dashed border-line px-4 text-left"
                >
                  <IconTile icon={UsersRound} bg="var(--color-tint-teal)" />
                  <span className="flex-1">
                    <span className="block text-[18px] font-extrabold">Compartidas</span>
                    <span className="block text-[14px] text-text-muted">
                      Armá una meta con tu pareja o familia
                    </span>
                  </span>
                  <Plus aria-hidden="true" className="size-6" />
                </button>
              )}
            </>
          )}
          <div className={FEATURES.aguinaldo ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-3'}>
            <Link
              to="/logros"
              className="flex min-w-0 items-center gap-2 rounded-[22px] border border-line bg-card px-3 py-3"
            >
              <IconTile icon={Award} bg="var(--color-tint-red)" className="size-11 shrink-0" />
              <span className="min-w-0">
                <span className="block text-[17px] font-extrabold leading-5">Mis logros</span>
                <span className="block text-[14px] text-text-muted">
                  {!achievements.isLoading && !achievements.isError
                    ? `${unlockedCount(achievements.achievements)} de ${achievements.achievements.length}`
                    : 'Tus logros'}
                </span>
              </span>
            </Link>
            {FEATURES.aguinaldo && (
              <Link
                to="/aguinaldo"
                className="flex min-w-0 items-center gap-2 rounded-[22px] border border-line bg-card px-3 py-3"
              >
                <IconTile icon={Gift} bg="var(--color-tint-green)" className="size-11 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-[17px] font-extrabold leading-5">Aguinaldo</span>
                  <span className="block text-[14px] text-text-muted">Repartilo</span>
                </span>
              </Link>
            )}
          </div>
          {savings.isLoading ? (
            <div role="status" aria-label="Cargando metas" className="flex flex-col gap-3">
              <Skeleton className="h-40" />
              <Skeleton className="h-36" />
            </div>
          ) : savings.isError ? (
            <EmptyState
              mascotUrl={mascotAssistant}
              title="No pudimos cargar tus metas"
              description={
                (savings.error as { code?: string } | null)?.code === 'PGRST202'
                  ? toUserMessage(savings.error)
                  : 'Revisá tu conexión y probá de nuevo.'
              }
              action={<Button onClick={() => void savings.refetch()}>Reintentar</Button>}
            />
          ) : (
            <>
              {all.length === 0 && (
                <EmptyGoalsCard
                  description="Reservá plata de tus cuentas para un viaje, un auto o tu fondo de emergencia. La plata no sale de tu cuenta."
                  onCreate={startCreating}
                />
              )}
              <ul id="metas-individuales" className="flex scroll-mt-4 flex-col gap-3">
                {active.map((goal) => (
                  <li key={goal.id}>
                    <GoalRingCard
                      goal={goal}
                      today={savings.data?.today ?? today}
                      rows={planData.data?.months ?? null}
                      onOpen={() => navigate(`/metas/${goal.id}`)}
                    />
                  </li>
                ))}
              </ul>
              {suggestion && (
                <div className="flex gap-3 rounded-[26px] bg-sun p-3.5">
                  <img src={mascotMoni} alt="" className="size-[34px] shrink-0 rounded-full" />
                  <p className="text-[15px] font-semibold text-[#2F3A24]">
                    {suggestion.goalId ? (
                      <Link to={`/metas/${suggestion.goalId}`} className={cn('underline-offset-2 hover:underline', FOCUS_RING)}>
                        {suggestion.text}
                      </Link>
                    ) : (
                      suggestion.text
                    )}
                  </p>
                </div>
              )}
              {done.length > 0 && (
                <section aria-labelledby="metas-cumplidas" className="flex flex-col gap-3">
                  <h2 id="metas-cumplidas" className="text-[13px] font-bold uppercase tracking-[0.14em] text-text-muted">
                    Metas cumplidas
                  </h2>
                  <ul className="flex flex-col gap-3">
                    {done.map((goal) => (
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
                </section>
              )}
              {all.length > 0 && (
                <button
                  type="button"
                  onClick={startCreating}
                  className={cn(
                    'flex h-[50px] items-center justify-center gap-2 rounded-full bg-card text-[15px] font-medium',
                    FOCUS_RING,
                  )}
                >
                  <Plus aria-hidden="true" className="size-[18px]" strokeWidth={1.9} />
                  Nueva meta
                </button>
              )}
              {others.length > 0 && (
                <>
                  <button
                    type="button"
                    aria-expanded={showOthers}
                    onClick={() => setShowOthers((v) => !v)}
                    className="min-h-11 self-start text-[16px] font-extrabold text-ink underline"
                  >
                    {showOthers ? 'Ocultar' : 'Ver'} pausadas y archivadas (
                    {others.length})
                  </button>
                  {showOthers && (
                    <ul className="flex flex-col gap-4">
                      {others.map((goal) => (
                        <li key={goal.id}>
                          <SavingsGoalCard
                            goal={goal}
                            today={savings.data?.today ?? today}
                            onOpen={() => navigate(`/metas/${goal.id}`)}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {shared.map((goal) => (
            <SharedOverview key={goal.id} goal={goal} today={today} />
          ))}
          <DashedButton onClick={() => setCreatingShared(true)}>
            <Plus aria-hidden="true" className="size-5" strokeWidth={2.5} />
            Nueva meta con tu pareja
          </DashedButton>
        </>
      )}

      {creating && <NewGoalSheet onClose={() => setCreating(false)} />}
      {promo && <PlusPromoDialog feature="goals" onClose={() => setPromo(false)} />}
      {FEATURES.sharedGoals && creatingShared && (
        <SharedGoalSheet
          onClose={() => setCreatingShared(false)}
          onCreated={() => {
            setCreatingShared(false)
            setParams({ tab: 'shared' }, { replace: true })
          }}
        />
      )}
    </section>
  )
}

function MineSummary({
  goals,
  year,
}: {
  goals: SavingsGoal[]
  year: ReturnType<typeof yearSavings>
}) {
  const { reservedCents, targetCents, count } = activeTotals(goals)
  const value = targetCents > 0 ? Math.min(1, reservedCents / targetCents) : 0
  if (year) {
    return (
      <section aria-labelledby="goals-hero" className="flex flex-col gap-1.5 rounded-[30px] bg-mint px-[18px] py-4 text-white">
        <Kicker as="h2" className="font-medium text-[#CBEBD9]">
          <span id="goals-hero">{`Separaste para tus metas en ${year.year}`}</span>
        </Kicker>
        <AmountDisplay
          cents={year.savedCents}
          className="text-[42px] font-bold leading-none tracking-[-0.04em] text-white"
        />
        <p className="text-[13.5px] text-[#DDF3E6]">
          Separás en promedio <AmountDisplay cents={year.averagePerMonthCents} /> por mes
        </p>
      </section>
    )
  }
  return (
    <section aria-labelledby="goals-hero" className="flex flex-col gap-1.5 rounded-[30px] bg-mint px-[18px] py-4 text-white">
      <Kicker as="h2" className="font-medium text-[#CBEBD9]">
        <span id="goals-hero">Reservado para tus metas</span>
      </Kicker>
      <AmountDisplay
        cents={reservedCents}
        className="text-[42px] font-bold leading-none tracking-[-0.04em] text-white"
      />
      <p className="text-[13.5px] text-[#DDF3E6]">
        de <AmountDisplay cents={targetCents} /> · {percentLabel(value)} de tus {count}{' '}
        {count === 1 ? 'meta activa' : 'metas activas'}. La plata sigue en tus cuentas.
      </p>
    </section>
  )
}

function SharedTeaser({ goal, onOpen }: { goal: Goal; onOpen: () => void }) {
  const money = useFormatMoney()
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-[80px] w-full items-center gap-3 rounded-[22px] border border-line bg-card px-4 py-3 text-left"
    >
      <IconTile icon={Heart} bg="var(--color-tint-red)" color="var(--color-expense)" />
      <span className="min-w-0 flex-1">
        <span className="block text-[18px] font-extrabold">Compartidas</span>
        <span className="block text-[15px] leading-5 text-text-muted">
          {goal.name} · con {goal.shared?.partner}
        </span>
      </span>
      <span className="text-right">
        <span className="block text-[18px] font-extrabold">{percentLabel(progress(goal))}</span>
        <span className="block text-[14px] text-text-muted">{money(goal.savedCents)}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
    </button>
  )
}

function SharedOverview({ goal, today }: { goal: Goal; today: string }) {
  const money = useFormatMoney()
  const info = goal.shared
  if (!info) return null
  const value = progress(goal)
  const monthly = monthlyNeeded(goal, today)
  const [, theirs] = splitMonthly(monthly, info.split, info.incomeShare)
  const missingTheirs = Math.max(0, theirs - info.monthTheirsCents)
  return (
    <>
      <SavingsHero
        label="Entre los dos juntaron"
        savedCents={goal.savedCents}
        targetCents={goal.targetCents}
        progressValue={value}
        aside={
          <span className="flex -space-x-2">
            <Avatar name="Vos" size="sm" className="ring-2 ring-ink" />
            <Avatar name={info.partner} size="sm" className="ring-2 ring-ink" />
          </span>
        }
        footer={`Vos ${money(info.mineCents)} · ${info.partner} ${money(info.theirsCents)}`}
      />
      <Link
        to={`/metas/${goal.id}`}
        className="block rounded-[24px] border border-line bg-card p-4"
      >
        <div className="flex items-center gap-3">
          <IconTile icon={Heart} bg="var(--color-tint-red)" color="var(--color-expense)" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[19px] font-extrabold">{goal.name}</span>
            <span className="block text-[15px] text-text-muted">
              Con {info.partner} · para {formatMonthShortYear(goal.dueDate)}
            </span>
          </span>
          <span className="font-display text-[24px] font-extrabold">{percentLabel(value)}</span>
        </div>
        <ProgressBar value={value} className="mt-4" />
        <div className="mt-2 flex justify-between text-[15px] text-text-muted">
          <span>Juntaron {money(goal.savedCents)}</span>
          <span>de {money(goal.targetCents)}</span>
        </div>
        <MoniSays className="mt-3">
          {missingTheirs > 0
            ? `a ${info.partner} le faltan ${money(missingTheirs)} para llegar a su parte de este mes.`
            : `los dos ya pusieron su parte de este mes.`}
        </MoniSays>
      </Link>
    </>
  )
}
