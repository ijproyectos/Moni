import { useState } from 'react'
import { isHolidaySeason } from '@/shared/lib/holiday'

/** Whether the holiday decorations show: read once per mount, so a screen never changes (or shifts) while it is open. */
export function useHolidaySeason(): boolean {
  const [inSeason] = useState(() => isHolidaySeason())
  return inSeason
}
