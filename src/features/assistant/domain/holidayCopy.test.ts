import { HOLIDAY_MESSAGES } from '@/shared/lib/holiday'
import { HOLIDAY_THINKING, THINKING, holidayGreeting, thinkingPhrase } from './holidayCopy'

describe('thinkingPhrase', () => {
  it('is always the regular line out of season', () => {
    for (let turn = 0; turn < 6; turn++) expect(thinkingPhrase(turn, false)).toBe(THINKING)
  })

  it('alternates regular and festive lines in season, deterministically (the first question is regular)', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((turn) => thinkingPhrase(turn, true))).toEqual([
      THINKING,
      HOLIDAY_THINKING[0],
      THINKING,
      HOLIDAY_THINKING[1],
      THINKING,
      HOLIDAY_THINKING[2],
      THINKING,
    ])
    expect(thinkingPhrase(7, true)).toBe(HOLIDAY_THINKING[0])
  })
})

describe('holidayGreeting', () => {
  it('is null out of season and one message per day of the season in it', () => {
    expect(holidayGreeting(false)).toBeNull()
    expect(holidayGreeting(true, new Date('2026-12-01T15:00:00Z'))).toBe(HOLIDAY_MESSAGES[0])
    expect(holidayGreeting(true, new Date('2026-12-02T15:00:00Z'))).toBe(HOLIDAY_MESSAGES[1])
  })
})
