import { House } from 'lucide-react'
import { PlusPill } from '@/features/plus/ui/PlusPill'
import type { ComponentType } from 'react'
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
    <svg viewBox="1.5 1.5 21 21" aria-hidden="true" className={className}>
      <rect x="3" y="5.5" width="18" height="13" rx="3.5" fill="currentColor" />
      <rect x="3" y="9.6" width="18" height="2" fill="var(--nav-icon-cut, #FAF8EC)" />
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
        'flex h-full items-center justify-center gap-2 rounded-full outline-none',
        RING,
        'motion-safe:transition motion-safe:active:scale-[0.97] active:brightness-95',
        isActive
          ? 'min-w-0 flex-[3.4] bg-[#1B3A2E] px-2.5 text-[#F1EEDD] [--nav-icon-cut:#1B3A2E] dark:bg-[#F1EEDD] dark:text-[#0E1A13] dark:[--nav-icon-cut:#F1EEDD]'
          : 'flex-1 text-[#1B3A2E] [--nav-icon-cut:#FAF8EC] dark:text-[#CFE0D5] dark:[--nav-icon-cut:#16261C]',
      )}
    >
      <Icon aria-hidden="true" className="size-[22px] shrink-0" strokeWidth={isActive ? 2.3 : 1.9} />
      {isActive && <span className="truncate text-[14px] font-extrabold">{label}</span>}
    </Link>
  )
}

/** Floating bottom bar: one pill with the four tabs (the active one shows its name) and the profile avatar. */
export function BottomNav({ isPlus = false, onCrownClick }: { isPlus?: boolean; onCrownClick?: () => void }) {
  const initial = useMyInitial()
  return (
    <div className="flex h-[60px] items-center px-3">
      <nav
        aria-label="Navegación principal"
        className="pointer-events-auto flex h-full min-w-0 flex-1 items-stretch gap-1 rounded-full border border-[#DCD8BF] bg-[#FAF8EC] p-1.5 shadow-[0_12px_36px_rgba(17,34,24,0.14)] dark:border-line dark:bg-[#16261C]"
      >
        {NAV_ITEMS.map((item) => (
          <NavTab key={item.to} {...item} />
        ))}
        {/* The Plus pill is not inside the link (a button in a link is invalid): both share this box and the pill sits over the avatar. */}
        <div className="relative aspect-square h-full shrink-0 [container-type:inline-size]">
          <NavLink
            to="/perfil"
            aria-label="Perfil"
            className={({ isActive }) =>
              cn(
                'flex size-full items-center justify-center rounded-full bg-[#1B3A2E] font-display text-[17px] font-extrabold text-[#F1EEDD] outline-none dark:bg-[#2B4A3C]',
                RING,
                isActive && 'ring-2 ring-[#E3B23C]',
              )
            }
          >
            {initial}
          </NavLink>
          {isPlus && (
            <button
              type="button"
              onClick={onCrownClick}
              aria-label="Moni Plus activo, ver beneficios"
              aria-haspopup="dialog"
              data-plus-pill
              className={cn(
                'absolute -bottom-[3px] left-1/2 z-10 max-w-full -translate-x-1/2 rounded-full before:absolute before:-inset-x-3 before:-inset-y-3 before:content-[\'\']',
                RING,
              )}
            >
              {/* Sized to the avatar: it must never be wider than the circle it sits on. */}
              <PlusPill
                compact
                className="h-3 px-1 indent-0 text-[6px] tracking-[0.02em] ring-2 ring-[#FAF8EC] dark:ring-[#16261C]"
                // Sized as a fraction of the avatar (container units) so it always stays well inside the circle; the
                // classes above are the fallback where container units are not supported.
                style={{ height: '22cqw', paddingInline: '7cqw', fontSize: '11.5cqw' }}
              />
            </button>
          )}
        </div>
      </nav>
    </div>
  )
}
