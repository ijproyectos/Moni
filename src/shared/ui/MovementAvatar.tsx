import type { ReactNode } from 'react'
import { logoUrl } from '@/features/subscriptions/domain/logos'
import { merchantBrand, type BrandId } from '@/shared/lib/merchantBrands'
import { cn } from './cn'
import { MpAvatar } from './MpAvatar'

function Logo({ src }: { src: string | undefined }) {
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      decoding="async"
      draggable={false}
      className="size-full object-contain"
    />
  )
}

/**
 * Avatar of a movement: the logo of a recognized brand (with a small Mercado Pago badge when it was imported from
 * there), else the Mercado Pago logo when it was imported, else `fallback` (the category icon). Callers pass
 * `brand` and `fromMp` only for movements that may wear a logo (plain expenses and incomes); size and shape come
 * from `className`, matching the avatar it replaces.
 */
export function MovementAvatar({
  brand,
  fromMp,
  className,
  fallback,
}: {
  brand: BrandId | null
  fromMp: boolean
  className?: string
  fallback: ReactNode
}) {
  if (brand) {
    const { label, logo } = merchantBrand(brand)
    return (
      <span
        role="img"
        aria-label={fromMp ? `${label}, pagado con Mercado Pago` : label}
        className={cn('relative flex shrink-0', className)}
      >
        <span className="flex size-full items-center justify-center rounded-[inherit] bg-white p-[18%] ring-1 ring-inset ring-black/5">
          <Logo src={logoUrl(logo)} />
        </span>
        {fromMp && (
          <span
            data-testid="mp-badge"
            className="absolute -bottom-0.5 -right-0.5 flex size-[42%] items-center justify-center rounded-full bg-white p-[9%] shadow-sm ring-1 ring-black/10"
          >
            <Logo src={logoUrl('mercadopago')} />
          </span>
        )}
      </span>
    )
  }
  if (fromMp) return <MpAvatar className={className} />
  return <>{fallback}</>
}
