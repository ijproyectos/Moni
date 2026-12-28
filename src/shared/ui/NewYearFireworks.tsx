import { cn } from './cn'

/** Four-point sparkle centred on (0, 0), `r` long. */
const sparkle = (r: number) => `M0 ${-r} Q1 -1 ${r} 0 Q1 1 0 ${r} Q-1 1 ${-r} 0 Q-1 -1 0 ${-r} Z`

/** Rays of a firework burst: [angle in degrees]. Short and long alternate. */
const RAYS = [0, 45, 90, 135, 180, 225, 270, 315] as const

/** Sparkles scattered along the top edge: [x, y, size, delay in s]. They stay above y = 20 over the eye toggle (x 80–124). */
const SPARKLES: readonly (readonly [number, number, number, number])[] = [
  [62, 11, 5, 0.4],
  [100, 7, 4, 1.1],
  [136, 28, 4.5, 0.8],
  [8, 38, 3.5, 1.5],
]

interface NewYearFireworksProps {
  /** Where it sits inside the `relative` parent (e.g. `right-0 top-0.5`): the drawing is 140 × 48 px. */
  className?: string
  /** `surface` for light cards (deeper gold, readable on cream), `onDark` for the dark green hero and headers. */
  tone?: 'surface' | 'onDark'
}

const GOLD = { surface: '#C98A00', onDark: '#F4C430' } as const
const SOFT = { surface: '#E8B93A', onDark: '#FFE9A8' } as const

/**
 * New Year fireworks for the top-right corner of a card: two small bursts and a few golden sparkles that twinkle. Purely
 * decorative (hidden from assistive tech, never takes a tap). Everything is kept above y = 20 where it crosses the eye
 * toggle (x 80–124) and away from the text on the left. The twinkle only runs when motion is welcome.
 */
export function NewYearFireworks({ className, tone = 'surface' }: NewYearFireworksProps) {
  const gold = GOLD[tone]
  const soft = SOFT[tone]
  const burst = (cx: number, cy: number, long: number, short: number, delay: number) => (
    <g
      transform={`translate(${cx} ${cy})`}
      stroke={gold}
      strokeWidth="2"
      strokeLinecap="round"
      className="motion-safe:animate-[newyear-twinkle_2.6s_ease-in-out_infinite]"
      style={{ animationDelay: `${delay}s` }}
    >
      {RAYS.map((a, i) => {
        const r = i % 2 === 0 ? long : short
        const from = 4
        const rad = (a * Math.PI) / 180
        return (
          <line
            key={a}
            x1={Math.cos(rad) * from}
            y1={Math.sin(rad) * from}
            x2={Math.cos(rad) * r}
            y2={Math.sin(rad) * r}
          />
        )
      })}
      <circle r="1.6" fill={soft} stroke="none" />
    </g>
  )
  return (
    <svg
      viewBox="0 0 140 48"
      aria-hidden="true"
      focusable="false"
      data-testid="new-year-fireworks"
      className={cn('pointer-events-none absolute h-12 w-[140px] select-none overflow-visible', className)}
    >
      {burst(30, 20, 13, 8, 0)}
      {burst(122, 10, 8.5, 5.5, 0.9)}
      {SPARKLES.map(([x, y, r, delay], i) => (
        <path
          key={i}
          d={sparkle(r)}
          transform={`translate(${x} ${y})`}
          fill={i % 2 === 0 ? soft : gold}
          className="motion-safe:animate-[newyear-twinkle_2.6s_ease-in-out_infinite]"
          style={{ animationDelay: `${delay}s`, transformBox: 'fill-box', transformOrigin: 'center' }}
        />
      ))}
    </svg>
  )
}
