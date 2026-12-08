import { PlusBell } from '@/features/notifications/ui/NotificationCenter'
import { useHolidaySeason } from '@/shared/ui/useHolidaySeason'

const TITLE =
  'min-w-0 flex-1 truncate whitespace-nowrap font-display text-[24px] font-extrabold leading-tight tracking-[-0.02em] text-[#0C2418] dark:text-[#F1EEDD]'

interface HomeHeaderProps {
  /** First name for the greeting; without it the title is just "Hola". */
  name?: string | null
}

/**
 * Greeting row of Inicio: "Hola, [nombre]" on the start side and the notification bell as the last item on the end side
 * (top-right in LTR, mirrored in RTL). The profile avatar (with the Plus pill) lives in the bottom bar only.
 */
export function HomeHeader({ name = null }: HomeHeaderProps) {
  const festive = useHolidaySeason()
  const greeting = name ? `Hola, ${name}` : 'Hola'
  return (
    <header className="flex items-center justify-between gap-3 pb-2 pe-[max(env(safe-area-inset-right),18px)] ps-[max(env(safe-area-inset-left),18px)] pt-4">
      {festive ? (
        // Holiday season: a festive line above the name; the bell stays on the end side.
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="truncate text-[14px] font-bold leading-tight text-[#566A5C] dark:text-text-muted">
            <span aria-hidden="true">🎄</span> ¡Felices fiestas!
          </p>
          <h1 className={TITLE}>{greeting}</h1>
        </div>
      ) : (
        <h1 className={TITLE}>{greeting}</h1>
      )}
      {/* The notice center is for everybody: Free sees the notices of groups, Moni Plus also the smart ones. */}
      <PlusBell />
    </header>
  )
}
