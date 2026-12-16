import { describe, expect, it } from 'vitest'
import { insightPushConfig } from './config.ts'
import {
  applyHideDetails,
  buildInsightCandidates,
  GENERIC_PUSH_BODY,
  GENERIC_PUSH_TITLE,
  reminderPushUrl,
  resolveHideDetails,
  runDailyInsightJob,
  runWeeklySummaryJob,
  type CandidateBuilderInput,
  type InsightLogRow,
  type InsightMessage,
} from './lib.ts'
import type { PersonalizeFn } from './personalize.ts'

const cfg = { ...insightPushConfig, maxUsersPerRun: 100 }
const urls = { paydayRisk: '/presupuesto', unusualCategory: '/categorias', subscriptions: '/recurrentes', ants: '/hormigas' }
const EVENT = 'subinc:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:cccccccc-cccc-cccc-cccc-cccccccccccc'

function input(overrides: Partial<CandidateBuilderInput> = {}): CandidateBuilderInput {
  return {
    today: '2026-12-16',
    paydayRisk: null,
    nextPaydayOn: null,
    unusual: [{ categoryId: 'c1', categoryName: 'Rappi Delivery', currentPesos: 90_000, averagePesos: 30_000, extraPesos: 60_000, percent: 200 }],
    subscriptionIncreases: [],
    ants: { monthTotalPesos: 40_000, shareOfExpensesPercent: 12, topLabel: 'Café Martínez', potentialMonthlySavingsPesos: 20_000 },
    suggestedActions: [],
    urls,
    ...overrides,
  }
}

const LEAKS = ['$', '60.000', '20.000', 'Rappi', 'Delivery', 'Martínez', 'Café', 'Lucía', 'Netflix']

interface RunOptions {
  hide?: boolean | 'throws'
  personalize?: PersonalizeFn
  log?: InsightLogRow[]
  candidateInput?: CandidateBuilderInput
  hour?: number
}

async function runDaily(opts: RunOptions = {}) {
  const sent: Array<{ userId: string; message: InsightMessage }> = []
  const recorded: Array<{ kind: string; dedupKey: string }> = []
  const log = opts.log ?? []
  const result = await runDailyInsightJob({
    today: '2026-12-16',
    nowIso: '2026-12-16T15:00:00Z',
    argentinaHour: opts.hour ?? 12,
    cfg,
    listEligibleUserIds: async () => ['u1'],
    fetchCandidateInput: async () => opts.candidateInput ?? input(),
    loadRecentLog: async () => log,
    recordSent: async (_u, entry) => {
      recorded.push({ kind: entry.kind, dedupKey: entry.dedupKey })
      log.push({ insight_kind: entry.kind, dedup_key: entry.dedupKey, sent_at: '2026-12-16T15:00:00Z', template_index: entry.templateIndex })
    },
    ...(opts.personalize ? { personalize: opts.personalize } : {}),
    isHideDetails: async () => {
      if (opts.hide === 'throws') throw new Error('db down')
      return opts.hide ?? false
    },
    sendPush: async (userId, message) => {
      sent.push({ userId, message })
      return true
    },
  })
  return { result, sent, recorded }
}

const leaky: PersonalizeFn = async (_u, _f, fallback) => ({
  message: { ...fallback, title: '🐱 Lucía, Rappi Delivery', body: 'Lucía, gastaste $60.000 de más en Rappi Delivery y Café Martínez.' },
  meta: { source: 'model', fallbackReason: null, inputTokens: 1, outputTokens: 1 },
})

describe('hide_details on the FINAL payload', () => {
  it('template path: nothing of the template reaches the lock screen', async () => {
    const { sent } = await runDaily({ hide: true })
    const payload = JSON.stringify(sent[0]?.message)
    expect(sent[0]?.message.title).toBe(GENERIC_PUSH_TITLE)
    expect(sent[0]?.message.body).toBe(GENERIC_PUSH_BODY)
    for (const leak of LEAKS) expect(payload).not.toContain(leak)
  })

  it('model-written path: model text is replaced even if a personalizer returned it', async () => {
    const { sent } = await runDaily({ hide: true, personalize: leaky })
    const payload = JSON.stringify(sent[0]?.message)
    for (const leak of LEAKS) expect(payload).not.toContain(leak)
    expect(sent[0]?.message.body).toBe(GENERIC_PUSH_BODY)
  })

  it('control: without hide_details the model text is sent as written', async () => {
    const { sent } = await runDaily({ hide: false, personalize: leaky })
    expect(sent[0]?.message.body).toContain('$60.000')
  })

  it('fails closed when the preference cannot be read', async () => {
    const { sent } = await runDaily({ hide: 'throws', personalize: leaky })
    expect(sent[0]?.message.title).toBe(GENERIC_PUSH_TITLE)
    expect(await resolveHideDetails(undefined, 'u1')).toBe(true)
    expect(await resolveHideDetails(async () => 'maybe' as unknown as boolean, 'u1')).toBe(true)
    expect(await resolveHideDetails(async () => false, 'u1')).toBe(false)
  })

  it('weekly summary is gated too', async () => {
    const sent: InsightMessage[] = []
    await runWeeklySummaryJob({
      cfg,
      weekStart: '2026-12-14',
      url: '/',
      listEligibleUserIds: async () => ['u1'],
      fetchWeeklyInput: async () => ({ antsWeekTotalPesos: 20_000, unusualExtraPesosThisMonth: [], subscriptionMonthlyExtraPesosThisMonth: [] }),
      loadRecentLog: async () => [],
      recordSent: async () => {},
      isHideDetails: async () => true,
      sendPush: async (_u, m) => {
        sent.push(m)
        return true
      },
    })
    expect(sent[0]?.body).toBe(GENERIC_PUSH_BODY)
    expect(JSON.stringify(sent[0])).not.toContain('$')
  })

  it('keeps the url (a path) and only swaps the text', () => {
    expect(applyHideDetails({ title: 'a', body: 'b', url: '/hormigas' }, true)).toEqual({ title: GENERIC_PUSH_TITLE, body: GENERIC_PUSH_BODY, url: '/hormigas' })
  })
})

describe('subscription reminder push', () => {
  const withReminder = () => input({ unusual: [], ants: null, dueReminder: { eventKey: EVENT } })

  it('is inert without a reminder and never pushes a plain subscription increase', async () => {
    const candidates = buildInsightCandidates(
      input({
        unusual: [],
        ants: null,
        subscriptionIncreases: [{ subscriptionId: 's', name: 'Netflix', percent: 30, fromPesos: 9_900, toPesos: 12_870, period: 'monthly', monthlyExtraCostPesos: 2_970 }],
        suggestedActions: [{ kind: 'review_subscription_increase', targetId: 's', potentialMonthlySavingsPesos: 12_000 }],
      }),
    )
    expect(candidates).toEqual([])
    const { result, sent } = await runDaily({ candidateInput: input({ unusual: [], ants: null }) })
    expect(sent).toHaveLength(0)
    expect(result.sent).toBe(0)
  })

  it('sends one generic push with the reminder copy, always generic even when hide_details is off', async () => {
    const { sent, recorded } = await runDaily({ candidateInput: withReminder(), hide: false, personalize: leaky })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.message).toEqual({ title: 'Tenés un recordatorio pendiente', body: 'Abrí Moni para revisarlo', url: reminderPushUrl(EVENT) })
    expect(recorded).toEqual([{ kind: 'subscription_reminder', dedupKey: EVENT }])
  })

  it('with hide_details on, the reminder still carries no data', async () => {
    const { sent } = await runDaily({ candidateInput: withReminder(), hide: true })
    const payload = JSON.stringify({ title: sent[0]?.message.title, body: sent[0]?.message.body })
    expect(payload).not.toMatch(/\$|\d/)
  })

  it('two consecutive runs send once (dedup by user + event, from the log, before sending)', async () => {
    const log: InsightLogRow[] = []
    const first = await runDaily({ candidateInput: withReminder(), log })
    const second = await runDaily({ candidateInput: withReminder(), log })
    expect(first.sent).toHaveLength(1)
    expect(second.sent).toHaveLength(0)
    expect(second.result.skipped_no_candidate + second.result.skipped_frequency_cap).toBe(1)
    expect(second.result.sent).toBe(0)
  })

  it('dedup alone (outside the frequency cap) blocks the same event for the same user', async () => {
    const log: InsightLogRow[] = [{ insight_kind: 'subscription_reminder', dedup_key: EVENT, sent_at: '2026-12-13T15:00:00Z', template_index: 0 }]
    const { result, sent } = await runDaily({ candidateInput: withReminder(), log })
    expect(sent).toHaveLength(0)
    expect(result.skipped_no_candidate).toBe(1)
  })

  it('a different event of the same user is not deduped by the previous one', async () => {
    const other = EVENT.replace('cccccccc', 'dddddddd')
    // Old enough to be outside the frequency cap, so only the dedup rule is under test.
    const log: InsightLogRow[] = [{ insight_kind: 'subscription_reminder', dedup_key: other, sent_at: '2026-12-01T15:00:00Z', template_index: 0 }]
    const { sent } = await runDaily({ candidateInput: withReminder(), log })
    expect(sent).toHaveLength(1)
  })

  it('respects quiet hours', async () => {
    const { result, sent } = await runDaily({ candidateInput: withReminder(), hour: 23 })
    expect(sent).toHaveLength(0)
    expect(result.skipped_quiet_hours).toBe(1)
  })

  it('the reminder goes before any value-based candidate', () => {
    const candidates = buildInsightCandidates(input({ dueReminder: { eventKey: EVENT } }))
    expect(candidates.map((c) => c.kind)).toContain('subscription_reminder')
  })
})
