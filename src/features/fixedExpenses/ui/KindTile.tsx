import { Repeat } from 'lucide-react'
import { matchMerchantBrand } from '@/shared/lib/merchantBrands'
import { cn } from '@/shared/ui/cn'
import { MovementAvatar } from '@/shared/ui/MovementAvatar'
import { findKind } from '../domain/catalog'

const SIZES = {
  sm: { box: 'size-10 rounded-[12px]', pad: 'p-2' },
  md: { box: 'size-12 rounded-[14px]', pad: 'p-2.5' },
  lg: { box: 'size-16 rounded-[18px]', pad: 'p-3.5' },
} as const

/**
 * Tile of a fixed expense: the provider's logo when `name` matches a known brand ("Metrogas", "Fibertel"), else the
 * representative icon of its kind.
 */
export function KindTile({
  kindId,
  name,
  size = 'md',
  className,
}: {
  kindId: string
  /** Name the person gave the expense (or the provider); used only to recognize a brand. */
  name?: string
  size?: keyof typeof SIZES
  className?: string
}) {
  const Icon = findKind(kindId)?.icon ?? Repeat
  const { box, pad } = SIZES[size]
  return (
    <MovementAvatar
      brand={matchMerchantBrand(name)}
      fromMp={false}
      className={cn(box, className)}
      fallback={
        <span
          aria-hidden="true"
          className={cn(
            'flex shrink-0 items-center justify-center border border-line bg-tint-green text-ink',
            box,
            pad,
            className,
          )}
        >
          <Icon className="size-full" strokeWidth={2} />
        </span>
      }
    />
  )
}
