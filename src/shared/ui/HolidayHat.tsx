import { cn } from './cn'

interface HolidayHatProps {
  /** Position and size inside a `relative` box that wraps the mascot (see `HAT_PLACEMENT` in holidayHatPlacement.ts). */
  className?: string
}

/**
 * Original Santa hat drawn to match Moni's mascot (same dark outline). Decorative only: hidden from assistive tech, never
 * takes a tap. It keeps its 5:4 ratio, so it scales with the width it is given.
 */
export function HolidayHat({ className }: HolidayHatProps) {
  return (
    <svg
      viewBox="0 0 120 96"
      aria-hidden="true"
      focusable="false"
      data-testid="holiday-hat"
      className={cn('pointer-events-none absolute aspect-[5/4] h-auto select-none overflow-visible', className)}
    >
      <path
        d="M20 74 C22 46 42 18 72 12 C90 9 104 18 108 34 C98 30 90 32 86 38 C92 50 96 62 98 74 Z"
        fill="#D7263D"
        stroke="#1D4A3A"
        strokeWidth="5"
        strokeLinejoin="round"
      />
      <path d="M66 20 C76 30 84 50 87 72 L96 72 C94 60 90 50 85 40 Z" fill="#9E1B2E" opacity="0.45" />
      <rect x="8" y="66" width="100" height="24" rx="12" fill="#FFFFFF" stroke="#1D4A3A" strokeWidth="5" />
      <circle cx="108" cy="38" r="11" fill="#FFFFFF" stroke="#1D4A3A" strokeWidth="5" />
    </svg>
  )
}
