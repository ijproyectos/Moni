import { holidayMessage, holidaySeasonDay } from '@/shared/lib/holiday'

/** What the chat says while the assistant looks at the person's data. */
export const THINKING = 'Moni está mirando tus datos…'

/** Festive versions of `THINKING` for the holiday season: same meaning, no numbers and no facts about the person. */
export const HOLIDAY_THINKING = [
  'Moni está mirando tus datos entre brindis y fuegos artificiales…',
  'Moni revisa tus números mientras estrena el año…',
  'Moni está mirando tus datos con el gorro de fiesta puesto…',
] as const

/**
 * The waiting line for question number `turn` (0 for the first one). Out of season it is always `THINKING`; in season the
 * odd questions get a festive version, in order, so the chat alternates deterministically.
 */
export function thinkingPhrase(turn: number, inSeason: boolean): string {
  if (!inSeason || turn % 2 === 0) return THINKING
  return HOLIDAY_THINKING[((turn - 1) / 2) % HOLIDAY_THINKING.length] as string
}

/**
 * The festive bubble shown after Moni's greeting while the chat is empty: one holiday message per day of the season (on the
 * Argentina calendar), or nothing out of season.
 */
export function holidayGreeting(inSeason: boolean, now: Date = new Date()): string | null {
  return inSeason ? holidayMessage(holidaySeasonDay(now)) : null
}
