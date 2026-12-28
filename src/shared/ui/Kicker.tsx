import type { ElementType, ReactNode } from 'react'
import { cn } from './cn'

interface KickerProps {
  children: ReactNode
  as?: ElementType
  className?: string
}

/** A text colour given by the caller (a hex, white, cream, a semantic token…), as opposed to a size such as `text-[13px]`. */
const OWN_COLOR = /(^|\s)text-(\[#|\[rgb|\[var|white\b|cream\b|ink\b|forest\b|mint|lime\b|gold\b|income\b|expense\b|text-|on-)/

/**
 * Small uppercase label above a figure or section (11.5px / 600 / tracking .12em), in the secondary text color. `cn` does not
 * merge conflicting utilities, so when the caller brings its own colour (labels on dark cards) the default one is left out:
 * two colour classes on one element are resolved by stylesheet order, which left some titles muted on dark backgrounds.
 */
export function Kicker({ children, as: Tag = 'p', className }: KickerProps) {
  const ownColor = className ? OWN_COLOR.test(className) : false
  return (
    <Tag
      className={cn('text-[11.5px] font-semibold uppercase tracking-[0.12em]', !ownColor && 'text-text-muted', className)}
    >
      {children}
    </Tag>
  )
}
