import { HOLIDAY_MESSAGES, holidayGuideText, holidayMessage, holidaySeasonDay, isHolidaySeason } from './holiday'

/** Noon in Argentina (UTC-3) on the given calendar day. */
const ar = (iso: string) => new Date(`${iso}T15:00:00Z`)

describe('isHolidaySeason', () => {
  it('runs from December 1 through January 6, both included', () => {
    expect(isHolidaySeason(ar('2026-11-30'))).toBe(false)
    expect(isHolidaySeason(ar('2026-12-01'))).toBe(true)
    expect(isHolidaySeason(ar('2026-12-24'))).toBe(true)
    expect(isHolidaySeason(ar('2026-12-31'))).toBe(true)
    expect(isHolidaySeason(ar('2027-01-01'))).toBe(true)
    expect(isHolidaySeason(ar('2027-01-06'))).toBe(true)
    expect(isHolidaySeason(ar('2027-01-07'))).toBe(false)
    expect(isHolidaySeason(ar('2026-07-15'))).toBe(false)
  })

  it('uses the Argentina calendar date, not UTC, around midnight', () => {
    // 01:30 UTC on Dec 1 is still Nov 30 in Argentina; 03:00 UTC is already Dec 1.
    expect(isHolidaySeason(new Date('2026-12-01T01:30:00Z'))).toBe(false)
    expect(isHolidaySeason(new Date('2026-12-01T03:00:00Z'))).toBe(true)
    // 02:30 UTC on Jan 7 is still Jan 6 in Argentina; 03:00 UTC is Jan 7.
    expect(isHolidaySeason(new Date('2027-01-07T02:30:00Z'))).toBe(true)
    expect(isHolidaySeason(new Date('2027-01-07T03:00:00Z'))).toBe(false)
  })
})

describe('HOLIDAY_MESSAGES', () => {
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
  it('counts the days since December 1 on the Argentina calendar, across New Year', () => {
    expect(holidaySeasonDay(ar('2026-12-01'))).toBe(0)
    expect(holidaySeasonDay(ar('2026-12-31'))).toBe(30)
    expect(holidaySeasonDay(ar('2027-01-01'))).toBe(31)
    expect(holidaySeasonDay(ar('2027-01-06'))).toBe(36)
    expect(holidaySeasonDay(new Date('2026-12-02T02:00:00Z'))).toBe(0)
  })
})

describe('holidayGuideText', () => {
  it('greets only on the first step and only in season', () => {
    expect(holidayGuideText('Hola', 0, true)).toBe('¡Felices fiestas! Hola')
    expect(holidayGuideText('Hola', 1, true)).toBe('Hola')
    expect(holidayGuideText('Hola', 0, false)).toBe('Hola')
  })
})
