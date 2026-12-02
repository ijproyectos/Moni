// Pure logic for the admin-panel Edge Function: allowlist parsing, the access decision, request validation and the
// push rate limit. Web-standard APIs only (no Deno imports) so Vitest runs the tests from the Node project.
//
// Security model (enforced by index.ts, decided here):
//   * identity comes ONLY from the user the JWT resolves to (auth.getUser), never from the request body;
//   * the caller needs a confirmed email or a verified Google identity AND an email in ADMIN_EMAILS;
//   * an unset or empty ADMIN_EMAILS means nobody is an admin.

import { parsePushRequest, type PushRequest } from '../push-send/lib.ts'

export const SECTIONS = [
  'resumen',
  'usuarios',
  'usuario',
  'plus',
  'plus_vencen',
  'ia',
  'mp',
  'sistema',
  'avisos',
  'soporte',
  'soporte_ticket',
  'precios',
  'precio_fuentes',
] as const
export type Section = (typeof SECTIONS)[number]

export const USER_FILTERS = [
  'todos',
  'plus',
  'inactivos_7',
  'inactivos_30',
  'mp_vinculado',
] as const
export type UserFilter = (typeof USER_FILTERS)[number]

export const SEARCH_MAX = 100
export const PAGE_MAX = 100
export const PAGE_DEFAULT = 25
export const OFFSET_MAX = 1_000_000

export const SUPPORT_FILTERS = ['open', 'resolved', 'todas'] as const
export type SupportFilter = (typeof SUPPORT_FILTERS)[number]

/** The only switches the panel can flip (mirrors public.admin_set_setting). */
export const SETTING_KEYS = ['nightly_push_enabled', 'plus_expiry_push_enabled'] as const
export type SettingKey = (typeof SETTING_KEYS)[number]

/** The three Moni Plus durations an admin can hand out (mirrors promo_codes.duration_kind). */
export const PROMO_DURATION_KINDS = ['temporal', 'monthly', 'infinite'] as const
export type PromoDurationKind = (typeof PROMO_DURATION_KINDS)[number]
export const PROMO_DAYS_MIN = 1
export const PROMO_DAYS_MAX = 365

/** Reference price limits (mirror public.subscription_reference_prices). */
export const REFERENCE_CURRENCIES = ['ARS', 'USD'] as const
export type ReferenceCurrency = (typeof REFERENCE_CURRENCIES)[number]
export const REFERENCE_SERVICE_ID = /^[a-z0-9_-]{1,40}$/
export const REFERENCE_PLAN_MAX = 40
export const REFERENCE_URL_MAX = 500
export const REFERENCE_AMOUNT_MAX = 999_999_999_999
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export const SUSPEND_REASON_MIN = 3
export const SUSPEND_REASON_MAX = 200
export const REPLY_MAX = 2000
export const EXPIRING_DAYS_DEFAULT = 7
export const EXPIRING_DAYS_MAX = 30

export const PUSH_ACTION = 'push_user'
export const PLUS_NOTIFY_ACTION = 'plus_notify'
export const PLUS_NOTIFY_LIMIT_PER_HOUR = 30
export const PUSH_LIMIT_PER_HOUR = 10
export const PUSH_WINDOW_MS = 60 * 60 * 1000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** "A@x.com, b@y.com ,," -> ['a@x.com', 'b@y.com']. Empty / missing -> []. */
export function parseAllowlist(raw: string | null | undefined): string[] {
  if (!raw) return []
  const emails = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '')
  return [...new Set(emails)]
}

export function isAllowedEmail(
  email: string | null | undefined,
  allowlist: readonly string[],
): boolean {
  if (!email) return false
  const normalized = email.trim().toLowerCase()
  return normalized !== '' && allowlist.includes(normalized)
}

/** The subset of the Supabase user the access decision reads. */
export interface AdminCandidate {
  email?: string | null
  email_confirmed_at?: string | null
  identities?: ReadonlyArray<{
    provider?: string
    identity_data?: Record<string, unknown> | null
  }> | null
}

export type AccessDecision =
  | { ok: true; email: string }
  | { ok: false; reason: 'no_email' | 'email_not_confirmed' | 'not_allowed' }

/** A Google identity whose email Google reports as verified and that matches the account email. */
export function hasVerifiedGoogleIdentity(user: AdminCandidate): boolean {
  const accountEmail = user.email?.trim().toLowerCase()
  if (!accountEmail) return false
  return (user.identities ?? []).some((identity) => {
    if (identity.provider !== 'google') return false
    const data = identity.identity_data
    if (!data || data.email_verified !== true) return false
    return typeof data.email === 'string' && data.email.trim().toLowerCase() === accountEmail
  })
}

export function decideAccess(user: AdminCandidate, allowlist: readonly string[]): AccessDecision {
  const email = user.email?.trim().toLowerCase()
  if (!email) return { ok: false, reason: 'no_email' }
  const confirmed = Boolean(user.email_confirmed_at) || hasVerifiedGoogleIdentity(user)
  if (!confirmed) return { ok: false, reason: 'email_not_confirmed' }
  if (!isAllowedEmail(email, allowlist)) return { ok: false, reason: 'not_allowed' }
  return { ok: true, email }
}

export type AdminRequest =
  | {
      kind: 'section'
      section: 'resumen' | 'plus' | 'ia' | 'mp' | 'sistema' | 'avisos' | 'precios' | 'precio_fuentes'
    }
  | {
      kind: 'section'
      section: 'usuarios'
      search: string
      filter: UserFilter
      limit: number
      offset: number
    }
  | { kind: 'section'; section: 'usuario'; userId: string }
  | { kind: 'section'; section: 'plus_vencen'; days: number }
  | { kind: 'section'; section: 'soporte'; status: SupportFilter; limit: number; offset: number }
  | { kind: 'section'; section: 'soporte_ticket'; ticketId: string }
  | { kind: 'push'; push: PushRequest }
  | { kind: 'suspend'; userId: string; reason: string; confirmEmail: string }
  | { kind: 'unsuspend'; userId: string }
  | { kind: 'plus_notify'; userId: string }
  | { kind: 'support_reply'; ticketId: string; reply: string; resolve: boolean }
  | { kind: 'support_status'; ticketId: string; status: 'open' | 'resolved' }
  | { kind: 'setting'; key: SettingKey; enabled: boolean }
  | { kind: 'generate_promo_code'; durationKind: PromoDurationKind; durationDays: number | null }
  | { kind: 'revoke_plus'; userId: string }
  | {
      kind: 'upsert_reference_price'
      serviceId: string
      plan: string | null
      currency: ReferenceCurrency
      monthlyAmount: number | null
      yearlyAmount: number | null
      sourceUrl: string
      checkedOn: string
      /** true = taxes included, false = not included, null = unknown. */
      taxIncluded: boolean | null
    }
  | { kind: 'delete_reference_price'; serviceId: string; plan: string | null }
  | { kind: 'confirm_reference_price_hold'; serviceId: string; plan: string | null }
  | { kind: 'reject_reference_price_hold'; serviceId: string; plan: string | null }
  | {
      kind: 'upsert_price_source'
      serviceId: string
      sourceUrl: string
      expectedCurrency: ReferenceCurrency
      enabled: boolean
    }

export type ParseAdminResult = { ok: true; value: AdminRequest } | { ok: false; reason: string }

function clampInt(value: unknown, min: number, max: number, fallback: number): number | null {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  return Math.max(min, Math.min(max, value))
}

/** Validates the body. Identity is never read from it. */
export function parseAdminRequest(input: unknown): ParseAdminResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, reason: 'invalid_body' }
  }
  const raw = input as Record<string, unknown>

  if (raw.action === PUSH_ACTION) {
    if (typeof raw.user_id !== 'string' || !UUID.test(raw.user_id))
      return { ok: false, reason: 'invalid_user_id' }
    const parsed = parsePushRequest({
      kind: 'news',
      title: raw.title,
      body: raw.body,
      audience: 'user',
      user_id: raw.user_id,
    })
    if (!parsed.ok) return { ok: false, reason: parsed.reason }
    return { ok: true, value: { kind: 'push', push: parsed.value } }
  }

  const action = parseAction(raw)
  if (action) return action

  const section = raw.section
  if (typeof section !== 'string' || !(SECTIONS as readonly string[]).includes(section)) {
    return { ok: false, reason: 'invalid_section' }
  }

  if (section === 'usuarios') {
    let search = ''
    if (raw.search !== undefined && raw.search !== null) {
      if (typeof raw.search !== 'string' || raw.search.length > SEARCH_MAX)
        return { ok: false, reason: 'invalid_search' }
      search = raw.search.trim()
    }
    const filter = raw.filter ?? 'todos'
    if (typeof filter !== 'string' || !(USER_FILTERS as readonly string[]).includes(filter))
      return { ok: false, reason: 'invalid_filter' }
    const limit = clampInt(raw.limit, 1, PAGE_MAX, PAGE_DEFAULT)
    const offset = clampInt(raw.offset, 0, OFFSET_MAX, 0)
    if (limit === null || offset === null) return { ok: false, reason: 'invalid_page' }
    return {
      ok: true,
      value: { kind: 'section', section, search, filter: filter as UserFilter, limit, offset },
    }
  }

  if (section === 'usuario') {
    if (typeof raw.user_id !== 'string' || !UUID.test(raw.user_id))
      return { ok: false, reason: 'invalid_user_id' }
    return { ok: true, value: { kind: 'section', section, userId: raw.user_id } }
  }

  if (section === 'plus_vencen') {
    const days = clampInt(raw.days, 1, EXPIRING_DAYS_MAX, EXPIRING_DAYS_DEFAULT)
    if (days === null) return { ok: false, reason: 'invalid_days' }
    return { ok: true, value: { kind: 'section', section, days } }
  }

  if (section === 'soporte') {
    const status = raw.status ?? 'open'
    if (typeof status !== 'string' || !(SUPPORT_FILTERS as readonly string[]).includes(status))
      return { ok: false, reason: 'invalid_status' }
    const limit = clampInt(raw.limit, 1, PAGE_MAX, PAGE_DEFAULT)
    const offset = clampInt(raw.offset, 0, OFFSET_MAX, 0)
    if (limit === null || offset === null) return { ok: false, reason: 'invalid_page' }
    return {
      ok: true,
      value: { kind: 'section', section, status: status as SupportFilter, limit, offset },
    }
  }

  if (section === 'soporte_ticket') {
    if (typeof raw.ticket_id !== 'string' || !UUID.test(raw.ticket_id))
      return { ok: false, reason: 'invalid_ticket_id' }
    return { ok: true, value: { kind: 'section', section, ticketId: raw.ticket_id } }
  }

  return {
    ok: true,
    value: {
      kind: 'section',
      section: section as
        | 'resumen'
        | 'plus'
        | 'ia'
        | 'mp'
        | 'sistema'
        | 'avisos'
        | 'precios'
        | 'precio_fuentes',
    },
  }
}

function parseAction(raw: Record<string, unknown>): ParseAdminResult | null {
  const action = raw.action
  if (typeof action !== 'string' || action === PUSH_ACTION) return null

  if (action === 'suspend_user') {
    if (typeof raw.user_id !== 'string' || !UUID.test(raw.user_id))
      return { ok: false, reason: 'invalid_user_id' }
    const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
    if (reason.length < SUSPEND_REASON_MIN || reason.length > SUSPEND_REASON_MAX)
      return { ok: false, reason: 'invalid_reason' }
    if (typeof raw.confirm_email !== 'string' || raw.confirm_email.trim() === '')
      return { ok: false, reason: 'invalid_confirmation' }
    return {
      ok: true,
      value: {
        kind: 'suspend',
        userId: raw.user_id,
        reason,
        confirmEmail: raw.confirm_email.trim().toLowerCase(),
      },
    }
  }

  if (action === 'unsuspend_user' || action === PLUS_NOTIFY_ACTION) {
    if (typeof raw.user_id !== 'string' || !UUID.test(raw.user_id))
      return { ok: false, reason: 'invalid_user_id' }
    return {
      ok: true,
      value:
        action === 'unsuspend_user'
          ? { kind: 'unsuspend', userId: raw.user_id }
          : { kind: 'plus_notify', userId: raw.user_id },
    }
  }

  if (action === 'support_reply') {
    if (typeof raw.ticket_id !== 'string' || !UUID.test(raw.ticket_id))
      return { ok: false, reason: 'invalid_ticket_id' }
    const reply = typeof raw.reply === 'string' ? raw.reply.trim() : ''
    if (reply === '' || reply.length > REPLY_MAX) return { ok: false, reason: 'invalid_reply' }
    if (raw.resolve !== undefined && typeof raw.resolve !== 'boolean')
      return { ok: false, reason: 'invalid_resolve' }
    return {
      ok: true,
      value: {
        kind: 'support_reply',
        ticketId: raw.ticket_id,
        reply,
        resolve: raw.resolve === true,
      },
    }
  }

  if (action === 'support_status') {
    if (typeof raw.ticket_id !== 'string' || !UUID.test(raw.ticket_id))
      return { ok: false, reason: 'invalid_ticket_id' }
    if (raw.status !== 'open' && raw.status !== 'resolved')
      return { ok: false, reason: 'invalid_status' }
    return {
      ok: true,
      value: { kind: 'support_status', ticketId: raw.ticket_id, status: raw.status },
    }
  }

  if (action === 'setting_set') {
    if (typeof raw.key !== 'string' || !(SETTING_KEYS as readonly string[]).includes(raw.key))
      return { ok: false, reason: 'invalid_setting' }
    if (typeof raw.enabled !== 'boolean') return { ok: false, reason: 'invalid_value' }
    return {
      ok: true,
      value: { kind: 'setting', key: raw.key as SettingKey, enabled: raw.enabled },
    }
  }

  if (action === 'generate_promo_code') {
    if (
      typeof raw.duration_kind !== 'string' ||
      !(PROMO_DURATION_KINDS as readonly string[]).includes(raw.duration_kind)
    )
      return { ok: false, reason: 'invalid_duration_kind' }
    const durationKind = raw.duration_kind as PromoDurationKind
    if (durationKind === 'temporal') {
      if (
        typeof raw.duration_days !== 'number' ||
        !Number.isInteger(raw.duration_days) ||
        raw.duration_days < PROMO_DAYS_MIN ||
        raw.duration_days > PROMO_DAYS_MAX
      )
        return { ok: false, reason: 'invalid_duration_days' }
      return {
        ok: true,
        value: { kind: 'generate_promo_code', durationKind, durationDays: raw.duration_days },
      }
    }
    if (raw.duration_days !== undefined && raw.duration_days !== null)
      return { ok: false, reason: 'invalid_duration_days' }
    return { ok: true, value: { kind: 'generate_promo_code', durationKind, durationDays: null } }
  }

  if (action === 'revoke_plus') {
    if (typeof raw.user_id !== 'string' || !UUID.test(raw.user_id))
      return { ok: false, reason: 'invalid_user_id' }
    return { ok: true, value: { kind: 'revoke_plus', userId: raw.user_id } }
  }

  if (action === 'upsert_reference_price') return parseUpsertReferencePrice(raw)

  if (action === 'delete_reference_price') {
    const keys = parseReferenceKey(raw)
    if ('reason' in keys) return { ok: false, reason: keys.reason }
    return { ok: true, value: { kind: 'delete_reference_price', ...keys } }
  }

  if (action === 'confirm_reference_price_hold' || action === 'reject_reference_price_hold') {
    const keys = parseReferenceKey(raw)
    if ('reason' in keys) return { ok: false, reason: keys.reason }
    return {
      ok: true,
      value: {
        kind: action === 'confirm_reference_price_hold' ? 'confirm_reference_price_hold' : 'reject_reference_price_hold',
        ...keys,
      },
    }
  }

  if (action === 'upsert_price_source') return parseUpsertPriceSource(raw)

  return { ok: false, reason: 'invalid_action' }
}

function parseUpsertPriceSource(raw: Record<string, unknown>): ParseAdminResult {
  if (typeof raw.service_id !== 'string' || !REFERENCE_SERVICE_ID.test(raw.service_id))
    return { ok: false, reason: 'invalid_service' }
  const sourceUrl = typeof raw.source_url === 'string' ? raw.source_url.trim() : ''
  if (!/^https:\/\/[^\s]+$/.test(sourceUrl) || sourceUrl.length > REFERENCE_URL_MAX)
    return { ok: false, reason: 'invalid_source_url' }
  if (
    typeof raw.expected_currency !== 'string' ||
    !(REFERENCE_CURRENCIES as readonly string[]).includes(raw.expected_currency)
  )
    return { ok: false, reason: 'invalid_currency' }
  if (typeof raw.enabled !== 'boolean') return { ok: false, reason: 'invalid_enabled' }
  return {
    ok: true,
    value: {
      kind: 'upsert_price_source',
      serviceId: raw.service_id,
      sourceUrl,
      expectedCurrency: raw.expected_currency as ReferenceCurrency,
      enabled: raw.enabled,
    },
  }
}

function parseReferenceKey(
  raw: Record<string, unknown>,
): { serviceId: string; plan: string | null } | { reason: string } {
  if (typeof raw.service_id !== 'string' || !REFERENCE_SERVICE_ID.test(raw.service_id))
    return { reason: 'invalid_service' }
  let plan: string | null = null
  if (raw.plan !== undefined && raw.plan !== null) {
    if (typeof raw.plan !== 'string') return { reason: 'invalid_plan' }
    const trimmed = raw.plan.trim()
    if (trimmed.length > REFERENCE_PLAN_MAX) return { reason: 'invalid_plan' }
    plan = trimmed === '' ? null : trimmed
  }
  return { serviceId: raw.service_id, plan }
}

function parseReferenceAmount(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  if (value > REFERENCE_AMOUNT_MAX) return undefined
  // numeric(14,2): at most two decimals.
  if (Math.abs(Math.round(value * 100) - value * 100) > 1e-6) return undefined
  return value
}

function isRealIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function parseUpsertReferencePrice(raw: Record<string, unknown>): ParseAdminResult {
  const keys = parseReferenceKey(raw)
  if ('reason' in keys) return { ok: false, reason: keys.reason }
  if (
    typeof raw.currency !== 'string' ||
    !(REFERENCE_CURRENCIES as readonly string[]).includes(raw.currency)
  )
    return { ok: false, reason: 'invalid_currency' }
  const monthlyAmount = parseReferenceAmount(raw.monthly_amount)
  const yearlyAmount = parseReferenceAmount(raw.yearly_amount)
  if (monthlyAmount === undefined || yearlyAmount === undefined)
    return { ok: false, reason: 'invalid_amount' }
  if (monthlyAmount === null && yearlyAmount === null) return { ok: false, reason: 'invalid_amount' }
  const sourceUrl = typeof raw.source_url === 'string' ? raw.source_url.trim() : ''
  if (!/^https:\/\/[^\s]+$/.test(sourceUrl) || sourceUrl.length > REFERENCE_URL_MAX)
    return { ok: false, reason: 'invalid_source_url' }
  if (typeof raw.checked_on !== 'string' || !isRealIsoDate(raw.checked_on))
    return { ok: false, reason: 'invalid_checked_on' }
  if (raw.tax_included !== undefined && raw.tax_included !== null && typeof raw.tax_included !== 'boolean')
    return { ok: false, reason: 'invalid_tax_included' }
  return {
    ok: true,
    value: {
      kind: 'upsert_reference_price',
      ...keys,
      currency: raw.currency as ReferenceCurrency,
      monthlyAmount,
      yearlyAmount,
      sourceUrl,
      checkedOn: raw.checked_on,
      taxIncluded: raw.tax_included === undefined ? null : raw.tax_included,
    },
  }
}

export type SuspensionDecision =
  | { ok: true }
  | {
      ok: false
      reason:
        'no_target_email' | 'cannot_suspend_self' | 'cannot_suspend_admin' | 'confirmation_mismatch'
    }

/**
 * Who may be suspended: never the admin who asks, never anyone on the admin allowlist, and only when the admin typed
 * the target's email exactly (a guard against suspending the wrong row).
 */
export function decideSuspension(input: {
  adminEmail: string
  targetEmail: string | null | undefined
  confirmEmail: string
  allowlist: readonly string[]
}): SuspensionDecision {
  const target = input.targetEmail?.trim().toLowerCase()
  if (!target) return { ok: false, reason: 'no_target_email' }
  if (target === input.adminEmail.trim().toLowerCase())
    return { ok: false, reason: 'cannot_suspend_self' }
  if (isAllowedEmail(target, input.allowlist)) return { ok: false, reason: 'cannot_suspend_admin' }
  if (input.confirmEmail.trim().toLowerCase() !== target)
    return { ok: false, reason: 'confirmation_mismatch' }
  return { ok: true }
}

/** The push a person gets when the team answers their ticket. The answer itself is never put in a notification. */
export function supportReplyPush(userId: string): PushRequest {
  return {
    kind: 'support',
    title: 'Moni Soporte',
    body: 'Respondimos tu consulta. Tocá para verla.',
    url: '/soporte',
    audience: 'user',
    userId,
    dryRun: false,
  }
}

export interface RateLimitDecision {
  allowed: boolean
  remaining: number
  /** Seconds until the oldest action in the window expires (0 when allowed). */
  retryAfterSeconds: number
}

/**
 * Sliding-window limit: at most `max` actions per `windowMs`. `timestamps` are the times of this admin's previous
 * actions (ISO strings or Dates); anything older than the window is ignored.
 */
export function decidePushRateLimit(
  timestamps: ReadonlyArray<string | Date>,
  now: Date,
  max: number = PUSH_LIMIT_PER_HOUR,
  windowMs: number = PUSH_WINDOW_MS,
): RateLimitDecision {
  const cutoff = now.getTime() - windowMs
  const recent = timestamps
    .map((t) => new Date(t).getTime())
    .filter((t) => Number.isFinite(t) && t > cutoff)
    .sort((a, b) => a - b)
  if (recent.length < max)
    return { allowed: true, remaining: max - recent.length, retryAfterSeconds: 0 }
  const oldest = recent[recent.length - max] ?? recent[0] ?? now.getTime()
  return {
    allowed: false,
    remaining: 0,
    retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now.getTime()) / 1000)),
  }
}

/** The section recorded in admin_accesos for a request. */
export function auditSection(request: AdminRequest): string {
  if (request.kind === 'section') return request.section
  return {
    push: 'push_user',
    suspend: 'suspend_user',
    unsuspend: 'unsuspend_user',
    plus_notify: 'plus_notify',
    support_reply: 'support_reply',
    support_status: 'support_status',
    setting: 'setting_set',
    generate_promo_code: 'generate_promo_code',
    revoke_plus: 'revoke_plus',
    upsert_reference_price: 'upsert_reference_price',
    delete_reference_price: 'delete_reference_price',
    confirm_reference_price_hold: 'confirm_reference_price_hold',
    reject_reference_price_hold: 'reject_reference_price_hold',
    upsert_price_source: 'upsert_price_source',
  }[request.kind]
}
