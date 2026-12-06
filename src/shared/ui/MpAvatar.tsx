import { logoUrl } from '@/features/subscriptions/domain/logos'
import { cn } from './cn'

/**
 * Mercado Pago logo on a white plate: the avatar of a movement that was imported from Mercado Pago, in place of
 * its category icon. Size and shape come from `className` so it matches the avatar it replaces (no layout shift).
 */
export function MpAvatar({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Mercado Pago"
      className={cn(
        'flex shrink-0 items-center justify-center bg-white p-[18%] ring-1 ring-inset ring-black/5',
        className,
      )}
    >
      <img
        src={logoUrl('mercadopago')}
        alt=""
        aria-hidden="true"
        decoding="async"
        draggable={false}
        className="size-full object-contain"
      />
    </span>
  )
}
