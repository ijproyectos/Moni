import { cn } from './cn'

interface PartyHatProps {
  /** Position and size inside a `relative` box that wraps the mascot (see `HAT_PLACEMENT` in partyHatPlacement.ts). */
  className?: string
}

/**
 * Original New Year party hat drawn to match Moni's mascot (same dark outline): a violet cone with gold stripes, a gold
 * band and a gold pompom. Decorative only: hidden from assistive tech, never takes a tap. It keeps its 5:4 ratio, so it
 * scales with the width it is given.
 */
export function PartyHat({ className }: PartyHatProps) {
  return (
    <svg
      viewBox="0 0 120 96"
      aria-hidden="true"
      focusable="false"
      data-testid="party-hat"
      className={cn('pointer-events-none absolute aspect-[5/4] h-auto select-none overflow-visible', className)}
    >
      <path
        d="M14 76 C28 54 48 28 82 8 C86 30 94 56 106 76 Z"
        fill="#6C4BD6"
        stroke="#1D4A3A"
        strokeWidth="5"
        strokeLinejoin="round"
      />
      <path d="M40 54 L96 62 L98 68 L34 62 Z" fill="#F4C430" />
      <path d="M58 32 L90 44 L92 50 L52 40 Z" fill="#F4C430" />
      <rect x="8" y="68" width="106" height="20" rx="10" fill="#F4C430" stroke="#1D4A3A" strokeWidth="5" />
      <circle cx="82" cy="8" r="10" fill="#FFE08A" stroke="#1D4A3A" strokeWidth="5" />
    </svg>
  )
}
