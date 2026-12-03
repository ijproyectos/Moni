import { Link } from 'react-router'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'

/** Where money moved to / from savings is managed (Ahorros y metas). */
export const SAVINGS_MANAGER_PATH = '/ahorros-y-metas'

/**
 * Savings movements (`savings_out` / `savings_in`) cannot be edited or voided as plain movements: they are created and
 * undone only from Ahorros y metas. This says so and links there.
 */
export function SavingsManagedNote({ onNavigate, className }: { onNavigate?: () => void; className?: string }) {
  return (
    <p className={cn('rounded-[18px] bg-sand px-3.5 py-3 text-[13.5px] text-ink', className)}>
      Se gestiona desde Ahorros y metas.{' '}
      <Link to={SAVINGS_MANAGER_PATH} onClick={onNavigate} className={cn('font-extrabold underline', FOCUS_RING)}>
        Ir a Ahorros y metas
      </Link>
    </p>
  )
}
