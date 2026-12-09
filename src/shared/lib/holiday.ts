import { argentinaTodayIso } from './month'

/**
 * The holiday season (Christmas to Reyes), as calendar days in Argentina. Edit these two dates to move the season: it starts
 * on `start` and ends on `end`, both included, wrapping around New Year.
 */
export const HOLIDAY_SEASON = {
  start: { month: 12, day: 1 },
  end: { month: 1, day: 6 },
} as const

/** Month and day of `date` on the Argentina calendar (not the device's time zone). */
function argentinaMonthDay(date: Date): { month: number; day: number } {
  const [, month, day] = argentinaTodayIso(date).split('-').map(Number) as [number, number, number]
  return { month, day }
}

/** `a` is on or after `b` within the year (month, then day). */
function onOrAfter(a: { month: number; day: number }, b: { month: number; day: number }): boolean {
  return a.month > b.month || (a.month === b.month && a.day >= b.day)
}

/** True from `HOLIDAY_SEASON.start` through `HOLIDAY_SEASON.end` (inclusive), on the Argentina calendar date of `date`. */
export function isHolidaySeason(date: Date = new Date()): boolean {
  const today = argentinaMonthDay(date)
  const { start, end } = HOLIDAY_SEASON
  const afterStart = onOrAfter(today, start)
  const beforeEnd = onOrAfter(end, today)
  // A season that crosses New Year (start later in the year than end) is the union of both tails.
  return onOrAfter(end, start) ? afterStart && beforeEnd : afterStart || beforeEnd
}

/**
 * Festive lines Moni alternates with its usual ones during the season. They stay useful and honest about money: no
 * numbers, no facts about the person.
 */
export const HOLIDAY_MESSAGES = [
  '¡Felices fiestas! Si vas a hacer regalos, armemos un presupuesto para que enero no duela.',
  'En las fiestas los gastos se disparan: contame qué querés controlar.',
  'Brindemos por un año con las cuentas claras 🥂',
  'Regalos, comida y salidas: anotalos y enero no te sorprende.',
  'Antes de pagar regalos en cuotas, preguntame si te conviene.',
  'Para el amigo invisible, ponerle un tope ayuda a todos.',
  'Si cobraste aguinaldo, ¿separamos una parte para tus metas?',
  'Arranquemos el año nuevo con tus gastos al día 🎉',
] as const

/** The holiday message at `index`, cycling through the list. */
export function holidayMessage(index: number): string {
  const n = HOLIDAY_MESSAGES.length
  return HOLIDAY_MESSAGES[((Math.trunc(index) % n) + n) % n] as string
}

/** Days since the season started (0 on the first day), on the Argentina calendar: picks a different message each day. */
export function holidaySeasonDay(date: Date = new Date()): number {
  const [year, month, day] = argentinaTodayIso(date).split('-').map(Number) as [number, number, number]
  const { start } = HOLIDAY_SEASON
  const today = Date.UTC(year, month - 1, day)
  let first = Date.UTC(year, start.month - 1, start.day)
  if (first > today) first = Date.UTC(year - 1, start.month - 1, start.day)
  return Math.round((today - first) / 86_400_000)
}

/** Greeting added to the first step of the guided tour (the pop-up that opens by itself) during the season. */
export const HOLIDAY_GUIDE_GREETING = '¡Felices fiestas! '

/** Text of the guided tour step `index`: the first one opens with the festive greeting in season, the rest never change. */
export function holidayGuideText(text: string, index: number, inSeason: boolean): string {
  return inSeason && index === 0 ? `${HOLIDAY_GUIDE_GREETING}${text}` : text
}
