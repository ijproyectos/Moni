import type { CSSProperties } from 'react'
import { cn } from '@/shared/ui/cn'

/** The yellow "✦ PLUS" badge the Home avatar wears, for places where Moni Plus is shown inline (profile). */
export function PlusPill({
  className,
  compact = false,
  style,
}: {
  className?: string
  /** Just "PLUS", for tight places such as the avatar (the star only costs width there). */
  compact?: boolean
  style?: CSSProperties
}) {
  return (
    <span
      title="Moni Plus activo"
      style={style}
      className={cn(
        'inline-flex h-7 items-center justify-center whitespace-nowrap rounded-full bg-gold px-3 indent-[0.08em] text-[13px] font-extrabold leading-none tracking-[0.08em] text-on-bright',
        className,
      )}
    >
      {compact ? 'PLUS' : '✦ PLUS'}
    </span>
  )
}
