import { HOLIDAY_MESSAGES, holidayGuideText, holidayMessage, holidaySeasonDay, isHolidaySeason } from './holiday'

/** Noon in Argentina (UTC-3) on the given calendar day. */
const ar = (iso: string) => new Date(`${iso}T15:00:00Z`)

describe('isHolidaySeason', () => {
  it('runs from December 26 through January 6, both included (Christmas itself is out)', () => {
    expect(isHolidaySeason(ar('2026-11-30'))).toBe(false)
    expect(isHolidaySeason(ar('2026-12-01'))).toBe(false)
    expect(isHolidaySeason(ar('2026-12-25'))).toBe(false)
    expect(isHolidaySeason(ar('2026-12-26'))).toBe(true)
    expect(isHolidaySeason(ar('2026-12-31'))).toBe(true)
    expect(isHolidaySeason(ar('2027-01-01'))).toBe(true)
    expect(isHolidaySeason(ar('2027-01-06'))).toBe(true)
    expect(isHolidaySeason(ar('2027-01-07'))).toBe(false)
    expect(isHolidaySeason(ar('2026-07-15'))).toBe(false)
  })

  it('uses the Argentina calendar date, not UTC, around midnight', () => {
    // 01:30 UTC on Dec 26 is still Dec 25 in Argentina; 03:00 UTC is already Dec 26.
    expect(isHolidaySeason(new Date('2026-12-26T01:30:00Z'))).toBe(false)
    expect(isHolidaySeason(new Date('2026-12-26T03:00:00Z'))).toBe(true)
    // 02:30 UTC on Jan 7 is still Jan 6 in Argentina; 03:00 UTC is Jan 7.
    expect(isHolidaySeason(new Date('2027-01-07T02:30:00Z'))).toBe(true)
    expect(isHolidaySeason(new Date('2027-01-07T03:00:00Z'))).toBe(false)
  })
})

describe('HOLIDAY_MESSAGES', () => {
  it('are New Year lines: nothing about Christmas', () => {
    expect(HOLIDAY_MESSAGES.join(' ')).not.toMatch(/navid|fiestas|arbol|pan dulce|papá noel|regalos/i)
    expect(HOLIDAY_MESSAGES[0]).toMatch(/Feliz Año Nuevo/)
  })

  it('has about eight short, distinct festive lines with no numbers or amounts', () => {
    expect(HOLIDAY_MESSAGES.length).toBeGreaterThanOrEqual(8)
    expect(new Set(HOLIDAY_MESSAGES).size).toBe(HOLIDAY_MESSAGES.length)
    for (const message of HOLIDAY_MESSAGES) {
      expect(message.length).toBeLessThanOrEqual(90)
      expect(message).not.toMatch(/\d|\$/)
    }
  })

  it('holidayMessage cycles through the list', () => {
    expect(holidayMessage(0)).toBe(HOLIDAY_MESSAGES[0])
    expect(holidayMessage(HOLIDAY_MESSAGES.length + 1)).toBe(HOLIDAY_MESSAGES[1])
  })
})

describe('holidaySeasonDay', () => {
  it('counts the days since December 26 on the Argentina calendar, across New Year', () => {
    expect(holidaySeasonDay(ar('2026-12-26'))).toBe(0)
    expect(holidaySeasonDay(ar('2026-12-31'))).toBe(5)
    expect(holidaySeasonDay(ar('2027-01-01'))).toBe(6)
    expect(holidaySeasonDay(ar('2027-01-06'))).toBe(11)
    expect(holidaySeasonDay(new Date('2026-12-27T02:00:00Z'))).toBe(0)
  })
})

describe('holidayGuideText', () => {
  it('greets only on the first step and only in season', () => {
    expect(holidayGuideText('Hola', 0, true)).toBe('¡Feliz Año Nuevo! Hola')
    expect(holidayGuideText('Hola', 1, true)).toBe('Hola')
    expect(holidayGuideText('Hola', 0, false)).toBe('Hola')
  })
})
