import {
  CalendarCheck,
  Check,
  Flame,
  Lock,
  PiggyBank,
  Receipt,
  ShieldCheck,
  Target,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import mascotHappy from '@/assets/mascot/expresion_feliz.svg'
import { Button } from '@/shared/ui/Button'
import { cn } from '@/shared/ui/cn'
import { EmptyState } from '@/shared/ui/EmptyState'
import { Page, ProgressBar } from '@/shared/ui/kit'
import { PageHeader } from '@/shared/ui/PageHeader'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useAchievements } from '../api/useAchievements'
import { unlockedCount, type Achievement, type AchievementKey, type AchievementStatus } from '../domain/achievements'

const ICONS: Record<AchievementKey, LucideIcon> = {
  'primer-gasto': Receipt,
  'racha-de-registro': Flame,
  'mes-con-margen': TrendingUp,
  'presupuestos-al-dia': CalendarCheck,
  'primer-ahorro': PiggyBank,
  'habito-de-ahorro': Wallet,
  'colchon-1-mes': ShieldCheck,
  'colchon-3-meses': ShieldCheck,
  'meta-cumplida': Target,
}

const STATUS_LABEL: Record<AchievementStatus, string> = {
  unlocked: 'Conseguido',
  'in-progress': 'En camino',
  locked: 'Bloqueado',
}

/** "Mis logros": what the person did, computed from their own records. Each card says exactly what is needed. */
export function AchievementsPage() {
  const state = useAchievements()
  const total = state.achievements.length
  const count = unlockedCount(state.achievements)

  return (
    <Page>
      <PageHeader title="Mis logros" fallbackTo="/perfil" />
      {state.isLoading ? (
        <div role="status" aria-label="Cargando logros" className="flex flex-col gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : state.isError ? (
        <EmptyState
          mascotUrl={mascotHappy}
          title="No pudimos cargar tus logros"
          description="Revisá tu conexión y probá de nuevo."
          action={<Button onClick={() => state.refetch()}>Reintentar</Button>}
        />
      ) : (
        <>
          <section className="rounded-[28px] bg-forest p-5 text-cream">
            <p className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-text-muted-on-dark">
              Tus logros
            </p>
            <p className="font-display text-[34px] font-extrabold leading-[42px]">
              {count} de {total}
              <span className="ml-2 text-[16px] font-bold text-text-muted-on-dark">conseguidos</span>
            </p>
            <ProgressBar value={count / total} tone="dark" className="mt-2" label="Logros conseguidos" />
            <p className="mt-2 text-[15px] text-text-muted-on-dark">
              Se calculan con lo que registraste en Moni, nada más.
            </p>
          </section>
          <ul className="flex flex-col gap-3">
            {state.achievements.map((a) => (
              <li key={a.key}>
                <AchievementCard achievement={a} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Page>
  )
}

function AchievementCard({ achievement: a }: { achievement: Achievement }) {
  const Icon = ICONS[a.key]
  const unlocked = a.status === 'unlocked'
  return (
    <article
      aria-label={`${a.name}, ${STATUS_LABEL[a.status].toLowerCase()}`}
      className={cn(
        'flex flex-col gap-2 rounded-[20px] border bg-card p-4',
        unlocked ? 'border-lime dark:border-lime/70' : 'border-line',
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-full',
            unlocked ? 'bg-lime text-on-bright' : 'bg-sand text-text-muted',
          )}
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-extrabold leading-6">{a.name}</h2>
          <p className="mt-0.5 inline-flex items-center gap-1 text-[14px] font-bold text-text-muted">
            {unlocked ? (
              <Check aria-hidden="true" className="size-4" />
            ) : a.status === 'locked' ? (
              <Lock aria-hidden="true" className="size-4" />
            ) : null}
            {STATUS_LABEL[a.status]}
            {a.progress && <span className="font-extrabold text-ink"> · {a.progress}</span>}
          </p>
        </div>
      </div>
      {a.ratio !== null && !unlocked && <ProgressBar value={a.ratio} label={`Progreso de ${a.name}`} />}
      <p className="text-[15px] leading-5 text-text-muted">
        <span className="font-extrabold text-ink">{unlocked ? 'Qué lograste: ' : 'Qué necesitás: '}</span>
        {a.requirement}
      </p>
      <p className="text-[15px] leading-5">{a.detail}</p>
    </article>
  )
}
