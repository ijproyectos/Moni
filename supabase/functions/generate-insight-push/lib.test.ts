import { describe, expect, it } from 'vitest'
import type { InsightPushConfig } from './config.ts'
import {
  argentinaHourOf,
  buildInsightCandidates,
  composeMessage,
  composeWeeklySummaryMessage,
  daysBetween,
  decideInsightPush,
  estimateWeeklyValuePesos,
  formatPesosShort,
  isDeduped,
  isOverFrequencyCap,
  isWithinQuietHours,
  lastTemplateIndexFor,
  parseInsightJob,
  pickNextTemplateIndex,
  pickSendableCandidate,
  runDailyInsightJob,
  runWeeklySummaryJob,
  scoreCandidate,
  verifyAnyInsightSecret,
  type CandidateBuilderInput,
  type InsightCandidate,
  type InsightLogRow,
} from './lib.ts'

const cfg: InsightPushConfig = {
  minValueThresholdPesos: 5_000,
  severityPesosPerPoint: 500,
  dedupWindowDays: 7,
  maxPerDay: 1,
  maxPerWeek: 3,
  quietHoursStartHour: 22,
  quietHoursEndHour: 9,
  weeklySummaryMinValuePesos: 3_000,
  maxUsersPerRun: 3_000,
}

const urls = { paydayRisk: '/presupuesto', unusualCategory: '/categorias', subscriptions: '/recurrentes', ants: '/hormigas' }

function baseInput(overrides: Partial<CandidateBuilderInput> = {}): CandidateBuilderInput {
  return {
    today: '2026-11-29',
    paydayRisk: null,
    nextPaydayOn: null,
    unusual: [],
    subscriptionIncreases: [],
    ants: null,
    suggestedActions: [],
    urls,
    ...overrides,
  }
}

describe('formatPesosShort', () => {
  it('adds thousands separators and drops decimals', () => {
    expect(formatPesosShort(15000)).toBe('$15.000')
    expect(formatPesosShort(1234567.8)).toBe('$1.234.568')
    expect(formatPesosShort(999)).toBe('$999')
    expect(formatPesosShort(-500)).toBe('$500')
  })
})

describe('daysBetween / argentinaHourOf', () => {
  it('counts whole days', () => {
    expect(daysBetween('2026-11-29', '2026-12-02')).toBe(3)
    expect(daysBetween('2026-11-29', '2026-11-29')).toBe(0)
  })

  it('converts a UTC instant to the fixed Argentina offset (UTC-3)', () => {
    expect(argentinaHourOf('2026-11-29T15:00:00.000Z')).toBe(12)
    expect(argentinaHourOf('2026-11-29T01:00:00.000Z')).toBe(22) // wraps to the previous Argentina day
  })
})

describe('buildInsightCandidates', () => {
  it('builds nothing from an empty snapshot', () => {
    expect(buildInsightCandidates(baseInput())).toEqual([])
  })

  it('builds a payday_risk candidate only when severity is not none', () => {
    const none = buildInsightCandidates(
      baseInput({
        paydayRisk: { severity: 'none', dailyPaceSoFarPesos: 0, dailyBudgetPesos: 0, projectedShortfallPesos: 0 },
        nextPaydayOn: '2026-12-05',
      }),
    )
    expect(none.find((c) => c.kind === 'payday_risk')).toBeUndefined()

    const risk = buildInsightCandidates(
      baseInput({
        paydayRisk: { severity: 'risk', dailyPaceSoFarPesos: 1000, dailyBudgetPesos: 200, projectedShortfallPesos: 42_000 },
        nextPaydayOn: '2026-12-05',
      }),
    )
    const candidate = risk.find((c) => c.kind === 'payday_risk')
    expect(candidate).toMatchObject({ estimatedValuePesos: 42_000, severityScore: 100, dedupKey: 'payday:2026-12-05' })
  })

  it('builds an unusual_category candidate from the top-ranked entry', () => {
    const [candidate] = buildInsightCandidates(
      baseInput({
        unusual: [{ categoryId: 'cat-1', categoryName: 'Delivery', currentPesos: 50_000, averagePesos: 20_000, extraPesos: 30_000, percent: 150 }],
      }),
    )
    expect(candidate).toMatchObject({ kind: 'unusual_category', estimatedValuePesos: 30_000, severityScore: 100, dedupKey: 'unusual:cat-1' })
  })

  it('picks the subscription increase with the largest peso extra, not just the first', () => {
    const [candidate] = buildInsightCandidates(
      baseInput({
        subscriptionIncreases: [
          { subscriptionId: 'a', name: 'A', percent: 80, fromPesos: 1000, toPesos: 1800, period: 'monthly', monthlyExtraCostPesos: 800 },
          { subscriptionId: 'b', name: 'B', percent: 10, fromPesos: 50_000, toPesos: 55_000, period: 'monthly', monthlyExtraCostPesos: 5_000 },
        ],
      }),
    )
    expect(candidate).toMatchObject({ dedupKey: 'subscription:b', estimatedValuePesos: 5_000 })
  })

  it('builds an ant_expenses candidate keyed by month', () => {
    const [candidate] = buildInsightCandidates(
      baseInput({
        today: '2026-11-29',
        ants: { monthTotalPesos: 40_000, shareOfExpensesPercent: 12, topLabel: 'Café', potentialMonthlySavingsPesos: 20_000 },
      }),
    )
    expect(candidate).toMatchObject({ kind: 'ant_expenses', dedupKey: 'ants:2026-11', estimatedValuePesos: 20_000 })
  })

  it('builds a generic savings_opportunity candidate from the top suggested action, routed by its kind', () => {
    const [candidate] = buildInsightCandidates(
      baseInput({
        suggestedActions: [{ kind: 'review_subscription_increase', targetId: 'sub-1', potentialMonthlySavingsPesos: 7_000 }],
      }),
    )
    expect(candidate).toMatchObject({ kind: 'savings_opportunity', url: urls.subscriptions, estimatedValuePesos: 7_000 })
  })

  it('is extensible: an unrecognized future SuggestedActionKind still lands in savings_opportunity', () => {
    const [candidate] = buildInsightCandidates(
      baseInput({
        // Simulates a Fase-2 debt-strategy action landing in buildSuggestedActions before a dedicated candidate exists.
        suggestedActions: [{ kind: 'cut_unusual_category', targetId: 'cat-9', potentialMonthlySavingsPesos: 9_000 }],
      }),
    )
    expect(candidate.kind).toBe('savings_opportunity')
  })
})

describe('scoreCandidate / pickSendableCandidate', () => {
  const unusual: InsightCandidate = {
    kind: 'unusual_category',
    dedupKey: 'unusual:cat-1',
    estimatedValuePesos: 10_000,
    severityScore: 50,
    url: '/categorias',
    ctx: { categoryName: 'Delivery', extraPesos: 10_000, percent: 150 },
  }
  const ants: InsightCandidate = {
    kind: 'ant_expenses',
    dedupKey: 'ants:2026-11',
    estimatedValuePesos: 3_000,
    severityScore: 10,
    url: '/hormigas',
    ctx: { topLabel: 'Café', savingsPesos: 3_000 },
  }

  it('folds severity into the score at severityPesosPerPoint per point', () => {
    expect(scoreCandidate(unusual, cfg)).toBe(10_000 + 50 * 500)
  })

  it('picks the highest-scoring candidate above the minimum threshold', () => {
    expect(pickSendableCandidate([ants, unusual], [], '2026-11-29T12:00:00Z', cfg)).toEqual(unusual)
  })

  it('returns null when nothing clears the threshold', () => {
    const tiny: InsightCandidate = { ...ants, estimatedValuePesos: 100, severityScore: 0 }
    expect(pickSendableCandidate([tiny], [], '2026-11-29T12:00:00Z', cfg)).toBeNull()
  })

  it('falls through to the next-best candidate once the top one is deduped', () => {
    const log: InsightLogRow[] = [{ insight_kind: 'unusual_category', dedup_key: 'unusual:cat-1', sent_at: '2026-11-28T12:00:00Z', template_index: 0 }]
    const strongAnts: InsightCandidate = { ...ants, estimatedValuePesos: 6_000 }
    expect(pickSendableCandidate([unusual, strongAnts], log, '2026-11-29T12:00:00Z', cfg)).toEqual(strongAnts)
  })
})

describe('isDeduped', () => {
  const candidate: InsightCandidate = {
    kind: 'ant_expenses',
    dedupKey: 'ants:2026-11',
    estimatedValuePesos: 10_000,
    severityScore: 0,
    url: '/hormigas',
    ctx: { topLabel: 'Café', savingsPesos: 10_000 },
  }

  it('is deduped within the window', () => {
    const log: InsightLogRow[] = [{ insight_kind: 'ant_expenses', dedup_key: 'ants:2026-11', sent_at: '2026-11-25T00:00:00Z', template_index: 0 }]
    expect(isDeduped(log, candidate, '2026-11-29T00:00:00Z', 7)).toBe(true)
  })

  it('is not deduped once outside the window', () => {
    const log: InsightLogRow[] = [{ insight_kind: 'ant_expenses', dedup_key: 'ants:2026-11', sent_at: '2026-11-01T00:00:00Z', template_index: 0 }]
    expect(isDeduped(log, candidate, '2026-11-29T00:00:00Z', 7)).toBe(false)
  })

  it('ignores a different dedup_key for the same kind', () => {
    const log: InsightLogRow[] = [{ insight_kind: 'ant_expenses', dedup_key: 'ants:2026-10', sent_at: '2026-11-28T00:00:00Z', template_index: 0 }]
    expect(isDeduped(log, candidate, '2026-11-29T00:00:00Z', 7)).toBe(false)
  })
})

describe('isOverFrequencyCap', () => {
  it('caps per day independent of kind', () => {
    const log: InsightLogRow[] = [{ insight_kind: 'ant_expenses', dedup_key: 'x', sent_at: '2026-11-29T05:00:00Z', template_index: 0 }]
    expect(isOverFrequencyCap(log, '2026-11-29T12:00:00Z', cfg)).toBe(true)
  })

  it('caps per rolling week', () => {
    const log: InsightLogRow[] = [
      { insight_kind: 'ant_expenses', dedup_key: 'a', sent_at: '2026-11-23T00:00:00Z', template_index: 0 },
      { insight_kind: 'unusual_category', dedup_key: 'b', sent_at: '2026-11-25T00:00:00Z', template_index: 0 },
      { insight_kind: 'subscription_increase', dedup_key: 'c', sent_at: '2026-11-27T00:00:00Z', template_index: 0 },
    ]
    expect(isOverFrequencyCap(log, '2026-11-29T12:00:00Z', cfg)).toBe(true)
  })

  it('is false under both caps', () => {
    expect(isOverFrequencyCap([], '2026-11-29T12:00:00Z', cfg)).toBe(false)
  })
})

describe('isWithinQuietHours', () => {
  it('handles a window that wraps past midnight', () => {
    expect(isWithinQuietHours(23, cfg)).toBe(true)
    expect(isWithinQuietHours(3, cfg)).toBe(true)
    expect(isWithinQuietHours(9, cfg)).toBe(false)
    expect(isWithinQuietHours(21, cfg)).toBe(false)
    expect(isWithinQuietHours(15, cfg)).toBe(false)
  })

  it('never blocks when start equals end', () => {
    expect(isWithinQuietHours(3, { quietHoursStartHour: 5, quietHoursEndHour: 5 })).toBe(false)
  })
})

describe('decideInsightPush', () => {
  const candidate: InsightCandidate = {
    kind: 'ant_expenses',
    dedupKey: 'ants:2026-11',
    estimatedValuePesos: 10_000,
    severityScore: 0,
    url: '/hormigas',
    ctx: { topLabel: 'Café', savingsPesos: 10_000 },
  }

  it('blocks on quiet hours before anything else', () => {
    const decision = decideInsightPush({ candidates: [candidate], logRows: [], nowIso: '2026-11-29T12:00:00Z', argentinaHour: 23, cfg })
    expect(decision).toEqual({ send: false, reason: 'quiet_hours' })
  })

  it('blocks on the frequency cap', () => {
    const log: InsightLogRow[] = [{ insight_kind: 'unusual_category', dedup_key: 'x', sent_at: '2026-11-29T05:00:00Z', template_index: 0 }]
    const decision = decideInsightPush({ candidates: [candidate], logRows: log, nowIso: '2026-11-29T12:00:00Z', argentinaHour: 12, cfg })
    expect(decision).toEqual({ send: false, reason: 'frequency_cap' })
  })

  it('sends the best eligible candidate otherwise', () => {
    const decision = decideInsightPush({ candidates: [candidate], logRows: [], nowIso: '2026-11-29T12:00:00Z', argentinaHour: 12, cfg })
    expect(decision).toEqual({ send: true, candidate })
  })
})

describe('template rotation', () => {
  it('starts at 0 and advances by last-used, wrapping around', () => {
    expect(pickNextTemplateIndex(null, 2)).toBe(0)
    expect(pickNextTemplateIndex(0, 2)).toBe(1)
    expect(pickNextTemplateIndex(1, 2)).toBe(0)
  })

  it('reads the last-used index for a kind from the log, newest row wins', () => {
    const log: InsightLogRow[] = [
      { insight_kind: 'ant_expenses', dedup_key: 'a', sent_at: '2026-11-20T00:00:00Z', template_index: 0 },
      { insight_kind: 'ant_expenses', dedup_key: 'b', sent_at: '2026-11-27T00:00:00Z', template_index: 1 },
    ]
    expect(lastTemplateIndexFor(log, 'ant_expenses')).toBe(1)
    expect(lastTemplateIndexFor(log, 'unusual_category')).toBeNull()
  })

  it('composeMessage carries the candidate url and produces a 2-variant rotation', () => {
    const candidate: InsightCandidate = {
      kind: 'unusual_category',
      dedupKey: 'unusual:cat-1',
      estimatedValuePesos: 30_000,
      severityScore: 100,
      url: '/categorias',
      ctx: { categoryName: 'Delivery', extraPesos: 30_000, percent: 150 },
    }
    const first = composeMessage(candidate, 0)
    const second = composeMessage(candidate, 1)
    expect(first.url).toBe('/categorias')
    expect(first.body).not.toBe(second.body)
    expect(first.body).toContain('$30.000')
    expect(first.body.length).toBeLessThanOrEqual(240)
  })
})

describe('estimateWeeklyValuePesos / composeWeeklySummaryMessage', () => {
  it('is explicitly an approximation: half of ants plus monthly detectors spread over ~4.33 weeks', () => {
    const value = estimateWeeklyValuePesos({
      antsWeekTotalPesos: 10_000,
      unusualExtraPesosThisMonth: [8_660],
      subscriptionMonthlyExtraPesosThisMonth: [4_330],
    })
    // 10000/2 + 8660/4.33 + 4330/4.33 = 5000 + 2000 + 1000 = 8000
    expect(value).toBe(8_000)
  })

  it('never goes negative from a negative input', () => {
    expect(estimateWeeklyValuePesos({ antsWeekTotalPesos: -500, unusualExtraPesosThisMonth: [], subscriptionMonthlyExtraPesosThisMonth: [] })).toBe(0)
  })

  it('composes a message with the url passed in, not a hardcoded one', () => {
    const message = composeWeeklySummaryMessage(12_000, 0, '/mas')
    expect(message.url).toBe('/mas')
    expect(message.body).toContain('$12.000')
  })
})

describe('verifyAnyInsightSecret / parseInsightJob', () => {
  it('matches any of several candidate secrets, in constant time regardless of which', async () => {
    expect(await verifyAnyInsightSecret('secret-b', ['secret-a', 'secret-b'])).toBe(true)
    expect(await verifyAnyInsightSecret('nope', ['secret-a', 'secret-b'])).toBe(false)
    expect(await verifyAnyInsightSecret(null, ['secret-a'])).toBe(false)
    expect(await verifyAnyInsightSecret('secret-a', [undefined, 'secret-a'])).toBe(true)
  })

  it('accepts only the two known job names and no extra keys', () => {
    expect(parseInsightJob({ job: 'daily_insight' })).toEqual({ ok: true, job: 'daily_insight' })
    expect(parseInsightJob({ job: 'weekly_summary' })).toEqual({ ok: true, job: 'weekly_summary' })
    expect(parseInsightJob({ job: 'nope' })).toEqual({ ok: false, reason: 'invalid_job' })
    expect(parseInsightJob({ job: 'daily_insight', extra: 1 })).toEqual({ ok: false, reason: 'invalid_body' })
    expect(parseInsightJob(null)).toEqual({ ok: false, reason: 'invalid_body' })
  })
})

describe('runDailyInsightJob', () => {
  it('sends at most one push per user, logs it, and isolates a failing user from the rest', async () => {
    const input = (userId: string): CandidateBuilderInput | null => {
      if (userId === 'broken') throw new Error('boom')
      if (userId === 'empty') return baseInput()
      return baseInput({
        ants: { monthTotalPesos: 40_000, shareOfExpensesPercent: 12, topLabel: 'Café', potentialMonthlySavingsPesos: 20_000 },
      })
    }
    const recorded: unknown[] = []
    const sent: unknown[] = []
    const result = await runDailyInsightJob({
      today: '2026-11-29',
      nowIso: '2026-11-29T12:00:00Z',
      argentinaHour: 12,
      cfg,
      listEligibleUserIds: async () => ['broken', 'empty', 'u1'],
      fetchCandidateInput: async (userId) => input(userId),
      loadRecentLog: async () => [],
      recordSent: async (userId, entry) => {
        recorded.push({ userId, ...entry })
      },
      sendPush: async (userId, message) => {
        sent.push({ userId, message })
        return true
      },
    })
    expect(result).toEqual({
      eligible: 3,
      sent: 1,
      skipped_quiet_hours: 0,
      skipped_frequency_cap: 0,
      skipped_no_candidate: 1,
      failed: 1,
    })
    expect(recorded).toEqual([{ userId: 'u1', kind: 'ant_expenses', dedupKey: 'ants:2026-11', templateIndex: 0 }])
    expect(sent).toHaveLength(1)
  })
})

describe('runWeeklySummaryJob', () => {
  it('skips below the minimum, dedupes by week, and sends otherwise', async () => {
    const logForUser2: InsightLogRow[] = []
    const result = await runWeeklySummaryJob({
      cfg,
      weekStart: '2026-11-23',
      url: '/',
      listEligibleUserIds: async () => ['below-threshold', 'already-sent', 'ok'],
      fetchWeeklyInput: async (userId) => {
        if (userId === 'below-threshold') return { antsWeekTotalPesos: 100, unusualExtraPesosThisMonth: [], subscriptionMonthlyExtraPesosThisMonth: [] }
        return { antsWeekTotalPesos: 20_000, unusualExtraPesosThisMonth: [], subscriptionMonthlyExtraPesosThisMonth: [] }
      },
      loadRecentLog: async (userId) =>
        userId === 'already-sent'
          ? [{ insight_kind: 'weekly_summary', dedup_key: 'week:2026-11-23', sent_at: '2026-11-23T10:00:00Z', template_index: 0 }]
          : logForUser2,
      recordSent: async () => {},
      sendPush: async () => true,
    })
    expect(result).toEqual({ eligible: 3, sent: 1, skipped_below_threshold: 1, skipped_deduped: 1, failed: 0 })
  })
})
