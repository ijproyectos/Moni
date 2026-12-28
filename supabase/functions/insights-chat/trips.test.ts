import { describe, expect, it } from 'vitest'
import { buildSystemPrompt, TOOL_DEFINITIONS } from './lib.ts'
import { computeTripPace, shapeTripStatus, TRIP_PACE, type TripCandidate } from './trips.ts'

const base = { budget: 1000, daysTotal: 10 }
const ongoing = (spent: number, daysElapsed: number, budget: number | null = 1000) =>
  computeTripPace({ state: 'ongoing', budget, spent, daysElapsed, daysTotal: 10 })

describe('computeTripPace', () => {
  it('uses a 10 point margin and a 2 day projection minimum', () => {
    expect(TRIP_PACE).toEqual({ clearMarginPoints: 10, minDaysForProjection: 2 })
  })

  it('ahead only when clearly below the time elapsed (boundary at -10 points)', () => {
    // day 5 of 10 = 50% elapsed
    expect(ongoing(400, 5)?.status).toBe('ahead') // 40% = elapsed - 10 -> ahead
    expect(ongoing(401, 5)?.status).toBe('on_track') // 40.1%
    expect(ongoing(100, 5)?.status).toBe('ahead')
  })

  it('on_track within +-10 points, tight above that while under budget (boundary at +10)', () => {
    expect(ongoing(500, 5)?.status).toBe('on_track')
    expect(ongoing(600, 5)?.status).toBe('on_track') // 60% = elapsed + 10
    expect(ongoing(601, 5)?.status).toBe('tight')
    expect(ongoing(1000, 5)?.status).toBe('tight') // exactly the budget is not over
  })

  it('over_budget as soon as spent exceeds the budget', () => {
    expect(ongoing(1001, 9)?.status).toBe('over_budget')
    expect(ongoing(1001, 1)?.status).toBe('over_budget')
  })

  it('upcoming and ended trips', () => {
    expect(computeTripPace({ state: 'upcoming', ...base, spent: 0, daysElapsed: 0 })).toEqual({
      status: 'not_started',
    })
    expect(computeTripPace({ state: 'ended', ...base, spent: 1000, daysElapsed: 10 })).toEqual({
      status: 'ended_under',
    })
    expect(computeTripPace({ state: 'ended', ...base, spent: 1000.01, daysElapsed: 10 })).toEqual({
      status: 'ended_over',
    })
  })

  it('no verdict without a budget or without a spent figure', () => {
    expect(ongoing(100, 5, null)).toBeNull()
    expect(computeTripPace({ state: 'ongoing', ...base, spent: null, daysElapsed: 5 })).toBeNull()
  })

  it('projection only from 2 elapsed days', () => {
    expect(ongoing(100, 1)).toEqual({ status: 'on_track' })
    expect(ongoing(200, 2)).toEqual({
      status: 'on_track',
      projected_total: 1000,
      projected_over_budget: false,
    })
    expect(ongoing(300, 2)).toMatchObject({ projected_total: 1500, projected_over_budget: true })
    expect(ongoing(1001, 5)).toMatchObject({ status: 'over_budget', projected_over_budget: true })
  })
})

describe('shapeTripStatus pace fields', () => {
  const mk = (kind: 'personal' | 'group'): TripCandidate => ({
    kind,
    id: 'x',
    name: 'Brasil',
    destination: null,
    startsOn: '2026-12-20',
    endsOn: '2026-12-29',
    budget: 1_000_000,
    currency: 'ARS',
  })
  const input = (spent: number | null) => ({ spent, reason: null, notValued: 0, truncated: false })

  it('personal and group trips get the same verdict from the same numbers', () => {
    for (const kind of ['personal', 'group'] as const) {
      const t = shapeTripStatus(mk(kind), input(413_400), '2026-12-27') // day 8 of 10
      expect(t).toMatchObject({
        time_elapsed_percent: 80,
        pace: { status: 'ahead', projected_total: 516_750, projected_over_budget: false },
      })
      expect(t).toMatchObject({ days_left: 3, percent_used: 41.3 })
    }
  })

  it('tight, upcoming, ended and no budget', () => {
    expect(shapeTripStatus(mk('personal'), input(900_000), '2026-12-22').pace).toMatchObject({
      status: 'tight',
      projected_over_budget: true,
    })
    const up = shapeTripStatus(mk('personal'), input(0), '2026-12-10')
    expect(up).toMatchObject({ time_elapsed_percent: 0, pace: { status: 'not_started' } })
    expect(shapeTripStatus(mk('group'), input(1_200_000), '2027-01-05')).toMatchObject({
      time_elapsed_percent: 100,
      pace: { status: 'ended_over' },
    })
    expect(
      shapeTripStatus({ ...mk('personal'), budget: null }, input(10), '2026-12-27'),
    ).not.toHaveProperty('pace')
    expect(shapeTripStatus(mk('group'), input(null), '2026-12-27')).not.toHaveProperty('pace')
  })
})

describe('verdict wording in the prompts', () => {
  const wa = buildSystemPrompt('2026-12-27', 'whatsapp')
  const app = buildSystemPrompt('2026-12-27', 'app')

  it('WhatsApp opens every trip answer with the verdict from pace.status', () => {
    expect(wa).toContain('VERDICT FIRST. The reply ALWAYS starts with the verdict')
    for (const s of [
      'ahead',
      'on_track',
      'tight',
      'over_budget',
      'not_started',
      'ended_under',
      'ended_over',
    ])
      expect(wa).toContain(s)
    expect(wa).toContain('venís bien')
    expect(wa).toContain('ojo que venís pasado')
    expect(wa).toContain('whole group')
  })

  it('WhatsApp applies verdict-first to the other data answers without inventing thresholds', () => {
    expect(wa).toContain('VERDICT FIRST for every data answer')
    expect(wa).toContain('Never invent thresholds')
  })

  it('the app variant is unchanged: plain text, no verdict rule', () => {
    expect(app).toMatch(/Reply in plain text, short, voseo/)
    expect(app).not.toContain('VERDICT FIRST')
  })

  it('the tool description documents pace', () => {
    const d = TOOL_DEFINITIONS.find((t) => t.name === 'get_trip_status')?.description ?? ''
    expect(d).toContain('pace.status')
    expect(d).toContain('projected_over_budget')
  })
})
