import { House } from 'lucide-react'
import type { ComponentType } from 'react'
import { useId } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { cn } from './cn'
import { useMyInitial } from './myInitialContext'

interface NavItem {
  to: string
  /** Where the tab counts as active (defaults to `to`). */
  match?: string
  /** Other places that belong to this tab (Actividad is reached from Inicio and has no tab of its own). */
  also?: readonly string[]
  label: string
  icon: ComponentType<{ className?: string; strokeWidth?: number }>
  end?: boolean
}

/** Two-tone filled icons of the design: the main shape in the current color, the second one softened. */
const SOFT = 'opacity-45'

function GroupsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="1.5 1.5 21 21" aria-hidden="true" className={className} fill="currentColor">
      <circle cx="16.8" cy="8.6" r="3" className={SOFT} />
      <path d="M16 13.4a5.4 5.4 0 0 1 5.5 5.4v1.7h-4.1v-1.3A7.6 7.6 0 0 0 14.8 14z" className={SOFT} />
      <circle cx="9" cy="8.2" r="3.8" />
      <path d="M2.5 20.5v-1.2a6.5 6.5 0 0 1 13 0v1.2z" />
    </svg>
  )
}

function CardIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="1.5 1.5 21 21" aria-hidden="true" className={className} fill="currentColor">
      {/* Two pieces with a gap for the stripe: no background color to match, so it works over glass. */}
      <path d="M6.5 5.5h11A3.5 3.5 0 0 1 21 9v.6H3V9a3.5 3.5 0 0 1 3.5-3.5z" />
      <path d="M3 11.6h18V15a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 15z" />
    </svg>
  )
}

function ToolsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="1.5 1.5 21 21" aria-hidden="true" className={className} fill="currentColor">
      <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2.4" />
      <circle cx="16.5" cy="7.25" r="3.75" className={SOFT} />
      <circle cx="7.25" cy="16.75" r="3.75" className={SOFT} />
      <rect x="13" y="13" width="7.5" height="7.5" rx="2.4" />
    </svg>
  )
}

/** The tabs of the floating bar; the profile is the round avatar at the end. Cuentas opens Medios de pago (the same name the guide uses). */
const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Inicio', icon: House, end: true, also: ['/actividad'] },
  { to: '/grupos', label: 'Grupos', icon: GroupsIcon },
  { to: '/cuentas', match: '/cuentas', label: 'Cuentas', icon: CardIcon },
  { to: '/mas', label: 'Explorar', icon: ToolsIcon },
]

const RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B3D2E] dark:focus-visible:outline-mint-ink'

function NavTab({ to, match, also = [], label, icon: Icon, end }: NavItem) {
  const { pathname } = useLocation()
  const isActive =
    (end ? pathname === (match ?? to) : pathname.startsWith(match ?? to)) ||
    also.some((path) => pathname === path || pathname.startsWith(`${path}/`))
  return (
    <Link
      to={to}
      aria-label={label}
      title={label}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-0.5 outline-none',
        RING,
        'motion-safe:active:scale-[0.97]',
        'motion-safe:transition-colors motion-safe:duration-200',
        // Active: a soft translucent pill behind icon and label (mint tint in light, cream in dark); inactive: muted.
        isActive
          ? 'bg-[#0B3D2E]/[.12] text-[#0B3D2E] dark:bg-[#F1EEDD]/[.18] dark:text-[#F1EEDD]'
          : 'text-[#566A5C] dark:text-[#9BB0A3]',
      )}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={isActive ? 2.3 : 1.9} />
      {/* Every tab names itself; the small, non-wrapping label fits a 360px phone, and the active tab is bolder. */}
      <span className={cn('whitespace-nowrap text-[11px] leading-none', isActive ? 'font-extrabold' : 'font-semibold')}>
        {label}
      </span>
    </Link>
  )
}

/** Floating glass bar (see `.nav-glass`): the four tabs (each shows its name, the active one is a filled pill and bolder) and the profile avatar. */
export function BottomNav({ isPlus = false, onCrownClick }: { isPlus?: boolean; onCrownClick?: () => void }) {
  const initial = useMyInitial()
  const plusNoteId = useId()
  return (
    <div className="h-[64px] px-4">
      <nav
        aria-label="Navegación principal"
        className="nav-glass pointer-events-auto flex h-full min-w-0 items-stretch gap-1 rounded-full p-1.5"
      >
        {NAV_ITEMS.map((item) => (
          <NavTab key={item.to} {...item} />
        ))}
        {/* The Plus pill is not inside the link (a button in a link is invalid): both share this box and the pill sits over the avatar. */}
        <div className="relative aspect-square h-full shrink-0">
          <NavLink
            to="/perfil"
            aria-label="Perfil"
            aria-describedby={isPlus ? plusNoteId : undefined}
            className={({ isActive }) =>
              cn(
                'flex size-full items-center justify-center rounded-full font-display text-[17px] font-extrabold outline-none',
                isPlus
                  ? // Plus: light circle with a dark initial; the light theme adds a fine inner ring so it does not get lost on the light bar.
                    'bg-plus-avatar text-plus-avatar-ink shadow-[inset_0_0_0_1px_var(--color-plus-avatar-ring)] dark:shadow-none'
                  : 'bg-[#1B3A2E] text-[#F1EEDD] dark:bg-[#2B4A3C]',
                RING,
                isActive && 'ring-2 ring-[#E3B23C]',
              )
            }
          >
            {initial}
          </NavLink>
          {isPlus && (
            <span id={plusNoteId} className="sr-only">
              Moni Plus
            </span>
          )}
          {isPlus && (
            <button
              type="button"
              onClick={onCrownClick}
              aria-label="Moni Plus activo, ver beneficios"
              aria-haspopup="dialog"
              data-plus-pill
              className={cn(
                'absolute -bottom-[2px] left-1/2 z-10 -translate-x-1/2 rounded-full before:absolute before:inset-x-0 before:-inset-y-[3px] before:content-[\'\']',
                RING,
              )}
            >
              {/* Small pill that sits just inside the circle's lower edge; fixed px so system text size never breaks the circle. */}
              <span className="block whitespace-nowrap rounded-full border border-plus-avatar bg-forest py-[2px] pl-[5.5px] pr-[5px] text-[6.5px] font-extrabold uppercase leading-none tracking-[0.07em] text-plus-avatar">
                PLUS
              </span>
            </button>
          )}
        </div>
      </nav>
    </div>
  )
}
