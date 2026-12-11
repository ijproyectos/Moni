import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from './cn'

const ACTION_WIDTH = 76
const SWIPE_START_PX = 10
const OPEN_AT_PX = 40

interface SwipeAction {
  label: string
  onPress: () => void
  tone: 'primary' | 'danger'
  /** Drawn above the label so the action is clear while the row is being swiped. */
  icon?: ReactNode
  /** Accessible name when the visible label alone would be ambiguous (many rows share "Editar"). */
  ariaLabel?: string
}

interface SwipeRowProps {
  children: ReactNode
  /** Actions revealed by swiping left, in order (the last one is the outermost). */
  actions: readonly SwipeAction[]
  /** Action revealed by swiping right (e.g. void). Without it the row only swipes left. */
  leadingAction?: SwipeAction
  /** Pressing the row itself (outside of a swipe) does this. */
  onPress?: () => void
  pressLabel?: string
  className?: string
  /** Background of the sliding face; match the surface the row sits on. */
  surfaceClassName?: string
}

/** The row that is open right now: opening another one closes it, so only one row is slid at a time. */
let closeOpenRow: (() => void) | null = null

function ActionButton({ action, onDone }: { action: SwipeAction; onDone: () => void }) {
  return (
    <button
      type="button"
      aria-label={action.ariaLabel}
      onClick={() => {
        onDone()
        action.onPress()
      }}
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-1 text-[13.5px] font-extrabold',
        action.tone === 'danger' ? 'bg-expense text-white' : 'bg-forest text-cream',
      )}
    >
      {action.icon && <span aria-hidden="true">{action.icon}</span>}
      {action.label}
    </button>
  )
}

/**
 * A list row that opens its actions when swiped: to the left it reveals `actions`, to the right the `leadingAction`.
 * The actions are real buttons that exist at all times, so the keyboard and screen readers reach them too (focusing
 * one opens the row). With reduced motion the row still opens, just without the slide.
 */
export function SwipeRow({
  children,
  actions,
  leadingAction,
  onPress,
  pressLabel,
  className,
  surfaceClassName = 'bg-canvas',
}: SwipeRowProps) {
  const trailingWidth = actions.length * ACTION_WIDTH
  const leadingWidth = leadingAction ? ACTION_WIDTH : 0
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; y: number; from: number; moved: boolean } | null>(null)
  const justDragged = useRef(false)
  const open = offset !== 0 && (offset <= -trailingWidth / 2 || offset >= leadingWidth / 2)
  const rootRef = useRef<HTMLDivElement>(null)

  // Only one row open at a time, and a tap anywhere outside the open row closes it (without pressing what was tapped).
  useEffect(() => {
    if (!open) return
    const close = () => setOffset(0)
    if (closeOpenRow && closeOpenRow !== close) closeOpenRow()
    closeOpenRow = close
    function onOutside(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', onOutside, true)
    return () => {
      document.removeEventListener('pointerdown', onOutside, true)
      if (closeOpenRow === close) closeOpenRow = null
    }
  }, [open])

  function onPointerDown(event: React.PointerEvent) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    drag.current = { x: event.clientX, y: event.clientY, from: offset, moved: false }
  }

  function onPointerMove(event: React.PointerEvent) {
    const state = drag.current
    if (!state) return
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y
    if (!state.moved) {
      if (Math.abs(dx) < SWIPE_START_PX || Math.abs(dx) < Math.abs(dy)) return
      state.moved = true
      setDragging(true)
      event.currentTarget.setPointerCapture?.(event.pointerId)
    }
    setOffset(Math.max(-trailingWidth, Math.min(leadingWidth, state.from + dx)))
  }

  function endDrag(event: React.PointerEvent) {
    const state = drag.current
    drag.current = null
    if (!state?.moved) return
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    setDragging(false)
    justDragged.current = true
    window.setTimeout(() => (justDragged.current = false), 0)
    if (trailingWidth > 0 && offset < -OPEN_AT_PX) setOffset(-trailingWidth)
    else if (leadingWidth > 0 && offset > OPEN_AT_PX) setOffset(leadingWidth)
    else setOffset(0)
  }

  // The action layers sit under the sliding surface. While the row is closed their colour must not show: at fractional
  // pixel positions it bled through as thin green/red lines at the row's edges. Opacity (not visibility) keeps the buttons
  // focusable, and focusing one opens the row. Closing waits for the slide back before hiding them.
  const layerVisibility = { opacity: offset === 0 ? 0 : 1, transition: offset === 0 ? 'opacity 0s linear 0.15s' : 'none' }

  return (
    <div ref={rootRef} className={cn('relative overflow-hidden', className)}>
      {leadingAction && (
        <div
          className="absolute inset-y-0 left-0 flex"
          style={{ width: leadingWidth, ...layerVisibility }}
          onFocusCapture={() => setOffset(leadingWidth)}
        >
          <ActionButton action={leadingAction} onDone={() => setOffset(0)} />
        </div>
      )}
      {actions.length > 0 && (
        <div
          className="absolute inset-y-0 right-0 flex"
          style={{ width: trailingWidth, ...layerVisibility }}
          onFocusCapture={() => setOffset(-trailingWidth)}
        >
          {actions.map((action) => (
            <ActionButton key={action.label} action={action} onDone={() => setOffset(0)} />
          ))}
        </div>
      )}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(event) => {
          if (justDragged.current) {
            event.stopPropagation()
            event.preventDefault()
          } else if (open) {
            // A tap on an open row closes it instead of pressing it.
            event.stopPropagation()
            event.preventDefault()
            setOffset(0)
          }
        }}
        style={{ transform: `translateX(${offset}px)`, touchAction: 'pan-y' }}
        className={cn(
          'relative transition-transform duration-150 motion-reduce:transition-none',
          surfaceClassName,
          dragging && 'transition-none',
        )}
      >
        {onPress ? (
          <button
            type="button"
            onClick={onPress}
            aria-label={pressLabel}
            className="block w-full text-left"
          >
            {children}
          </button>
        ) : (
          children
        )}
      </div>
    </div>
  )
}
