import { cn } from './cn'

/** One holly leaf pointing right from its base (0, 0), 14 units long with three soft spikes per side. */
const LEAF = 'M0 0 C2.5 -3.2 4.6 -1.6 6.6 -4.6 C7.6 -2.2 10.6 -3.4 14 0 C10.6 3.4 7.6 2.2 6.6 4.6 C4.6 1.6 2.5 3.2 0 0 Z'

/** Leaves along the strand: [x, y, rotation in degrees]. They stay above y = 20 over the eye toggle (x 80–124). */
const LEAVES: readonly (readonly [number, number, number])[] = [
  [14, 19, 200], [14, 19, 140],
  [30, 24, 20], [40, 24, -10], [40, 24, 40],
  [76, 15, -30], [92, 12, 190], [92, 12, 240],
  [108, 9, 20], [124, 9, -20], [124, 9, 10],
  [134, 13, 100], [134, 13, 150],
  [136, 32, 60], [136, 32, 120],
]

const BERRIES: readonly (readonly [number, number])[] = [
  [16, 21], [19, 18], [42, 26], [39, 23], [94, 14], [110, 11], [127, 11], [130, 15], [137, 35],
]

/** Five-point star centred on (60, 35): the ornament hanging from the strand. */
const STAR =
  'M60 26.5 L62.06 31.79 L67.73 32.11 L63.33 35.71 L64.78 41.2 L60 38.12 L55.22 41.2 L56.67 35.71 L52.27 32.11 L57.94 31.79 Z'

interface HolidayGarlandProps {
  /** Where it hangs inside the `relative` parent (e.g. `-top-2.5 right-0`): the drawing is 140 × 48 px. */
  className?: string
  /** `surface` for theme cards (strand in the mint-ink token), `onDark` for the dark green hero and headers. */
  tone?: 'surface' | 'onDark'
}

const STRAND_TONE = {
  surface: 'text-mint-ink',
  onDark: 'text-[#F1EEDD]/80',
} as const

/**
 * Original holiday garland for the top-right corner of a card: a strand with holly leaves, red berries and a small gold star
 * hanging from it. Purely decorative (hidden from assistive tech, never takes a tap). Its strand is drawn so that, with the
 * drawing's top 10 px above the card's top edge and its right side on the card's right edge, it keeps clear of a 44 px
 * button in the card's top-right padding and of the text on the left. The star sways gently only when motion is welcome.
 */
export function HolidayGarland({ className, tone = 'surface' }: HolidayGarlandProps) {
  return (
    <svg
      viewBox="0 0 140 48"
      aria-hidden="true"
      focusable="false"
      data-testid="holiday-garland"
      className={cn(
        'pointer-events-none absolute h-12 w-[140px] select-none overflow-visible',
        STRAND_TONE[tone],
        className,
      )}
    >
      <path
        d="M2 13 Q38 31 72 17 Q104 6 132 11 Q141 20 136 33"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {LEAVES.map(([x, y, r], i) => (
        <path
          key={`l${i}`}
          d={LEAF}
          transform={`translate(${x} ${y}) rotate(${r})`}
          fill="#38A863"
          stroke="#145C32"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
      ))}
      {BERRIES.map(([x, y], i) => (
        <g key={`b${i}`}>
          <circle cx={x} cy={y} r="2.6" fill="#D9263A" />
          <circle cx={x - 0.8} cy={y - 0.9} r="0.8" fill="#FFFFFF" opacity="0.7" />
        </g>
      ))}
      <g
        className="motion-safe:animate-[holiday-sway_3.2s_ease-in-out_infinite]"
        style={{ transformBox: 'view-box', transformOrigin: '60px 22px' }}
      >
        <path d="M60 22 V27.5" stroke="#C9962E" strokeWidth="1.2" strokeLinecap="round" />
        <path d={STAR} fill="#F4C430" stroke="#B07D1A" strokeWidth="1" strokeLinejoin="round" />
      </g>
    </svg>
  )
}
