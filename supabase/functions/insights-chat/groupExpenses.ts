// get_group_expenses: pure logic (no database, no Deno imports). tools.ts reads the caller's groups and the shared expenses
// of one group with their own JWT (RLS applies: only groups they are an active member of) and hands plain rows to these
// functions. Every number comes from here, never from the model.
//
// A group has TWO ledgers that the app adds up per person: the shared expenses between members with an account
// (shared_expenses + shared_expense_splits) and the ones that involve a person without an account, a "guest"
// (group_guest_expenses + group_guest_expense_parts, with role payer / share per person). Both are read here.
//
// Same semantics as the app (src/features/groups): a group expense is a `shared_expenses` row (who paid, the total) with one
// `shared_expense_splits` row per person (their share). Only `posted` rows count in the totals; `voided` rows are listed
// (the app shows them struck through) but never added up. Amounts are pesos.

import { cleanName, cleanText, money, toNumber } from './lib.ts'
import { normalizeTripName } from './trips.ts'

export interface GroupCandidate {
  id: string
  name: string
  kind: string
}

export const MAX_GROUP_OPTIONS = 8

/** Rows of get_my_groups() to candidates; rows without an id or a name are dropped. */
export function toGroupCandidates(rows: unknown): GroupCandidate[] {
  const out: GroupCandidate[] = []
  for (const raw of Array.isArray(rows) ? rows : []) {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    const name = cleanName(r.name, 60)
    if (typeof r.id !== 'string' || name === '') continue
    out.push({ id: r.id, name, kind: cleanText(r.kind, 20) })
  }
  return out
}

export type GroupSelection =
  | { status: 'ok'; picked: GroupCandidate }
  | { status: 'ambiguous' | 'not_found'; options: readonly GroupCandidate[] }

/**
 * Which group a question is about. With a name: exact match (case and accent insensitive) first, then partial; exactly one
 * match is answered, several are ambiguous (the model asks which). Without a name: the only group; none -> not_found,
 * several -> ambiguous.
 */
export function selectGroup(candidates: readonly GroupCandidate[], query: string | null): GroupSelection {
  const q = normalizeTripName(query)
  if (q === '') {
    if (candidates.length === 0) return { status: 'not_found', options: [] }
    if (candidates.length === 1) return { status: 'ok', picked: candidates[0] as GroupCandidate }
    return { status: 'ambiguous', options: candidates }
  }
  const key = (c: GroupCandidate) => normalizeTripName(c.name)
  const exact = candidates.filter((c) => key(c) === q)
  const partial = candidates.filter((c) => {
    const k = key(c)
    return k !== '' && ((q.length >= 3 && k.includes(q)) || (k.length >= 3 && q.includes(k)))
  })
  const matches = exact.length > 0 ? exact : partial
  if (matches.length === 0) return { status: 'not_found', options: candidates }
  if (matches.length > 1) return { status: 'ambiguous', options: matches }
  return { status: 'ok', picked: matches[0] as GroupCandidate }
}

/** The model-facing list of groups to choose from (names are typed by people: cleaned, no ids). */
export function shapeGroupOptions(options: readonly GroupCandidate[]): Record<string, unknown>[] {
  return options.slice(0, MAX_GROUP_OPTIONS).map((c) => ({ name: c.name, ...(c.kind ? { kind: c.kind } : {}) }))
}

export interface GroupExpenseInput {
  /** shared_expenses rows already filtered by group and dates. */
  expenses: readonly unknown[]
  /** The caller's own shared_expense_splits rows of the group. */
  mySplits: readonly unknown[]
  /** group_guest_expenses rows (posted) already filtered by group and dates. */
  guestExpenses: readonly unknown[]
  /** group_guest_expense_parts rows of the group ({ expense_id, person_id, role: payer | share, amount }). */
  guestParts: readonly unknown[]
  /** group_guests rows of the group ({ id, name, linked_user_id }). */
  guests: readonly unknown[]
  /** get_group_balances(group) JSON ({ members: [{ user_id, display_name }] }). */
  balances: unknown
  /** category_templates rows ({ slug, name }). */
  categories: readonly unknown[]
  /** The page ceiling was reached: the totals are a minimum. */
  truncated: boolean
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

interface Entry {
  date: string
  createdAt: string
  description: string
  amount: number
  /** person id -> what that person paid (a shared expense has one payer, a guest expense may have several). */
  payers: Map<string, number>
  myShare: number
  templateSlug: string | null
  posted: boolean
}

/**
 * One group's movements as the model sees them, newest first. `limit` only bounds the rows listed; the totals cover EVERY
 * posted expense of the filtered set (both ledgers). Names and descriptions were typed by people: cleaned, no ids leave here.
 */
export function shapeGroupExpenses(
  group: GroupCandidate,
  input: GroupExpenseInput,
  myUserId: string | null,
  limit: number,
  range: { from: string | null; to: string | null },
): Record<string, unknown> {
  const names = new Map<string, string>()
  for (const m of list(rec(input.balances).members)) {
    const r = rec(m)
    if (typeof r.user_id === 'string') names.set(r.user_id, cleanName(r.display_name) || 'Sin nombre')
  }
  // A guest linked to a member is that member from then on.
  const personName = new Map(names)
  for (const g of input.guests) {
    const r = rec(g)
    if (typeof r.id !== 'string') continue
    const linked = typeof r.linked_user_id === 'string' ? names.get(r.linked_user_id) : undefined
    personName.set(r.id, linked ?? (cleanName(r.name) || 'Sin nombre'))
  }
  const isMe = (id: string) => myUserId !== null && id === myUserId
  const categoryNames = new Map<string, string>()
  for (const c of input.categories) {
    const r = rec(c)
    if (typeof r.slug === 'string') categoryNames.set(r.slug, cleanName(r.name, 40))
  }
  const mySplit = new Map<string, number>()
  for (const s of input.mySplits) {
    const r = rec(s)
    if (typeof r.expense_id === 'string') mySplit.set(r.expense_id, (mySplit.get(r.expense_id) ?? 0) + toNumber(r.share_amount))
  }
  const partsByExpense = new Map<string, Record<string, unknown>[]>()
  for (const p of input.guestParts) {
    const r = rec(p)
    if (typeof r.expense_id === 'string') partsByExpense.set(r.expense_id, [...(partsByExpense.get(r.expense_id) ?? []), r])
  }

  const entries: Entry[] = []
  for (const raw of input.expenses) {
    const r = rec(raw)
    const amount = money(r.amount)
    entries.push({
      date: typeof r.occurred_on === 'string' ? r.occurred_on.slice(0, 10) : '',
      createdAt: typeof r.created_at === 'string' ? r.created_at : '',
      description: cleanText(r.description, 80),
      amount,
      payers: new Map(typeof r.paid_by === 'string' ? [[r.paid_by, amount]] : []),
      myShare: money(mySplit.get(typeof r.id === 'string' ? r.id : '') ?? 0),
      templateSlug: typeof r.template_slug === 'string' ? r.template_slug : null,
      posted: r.status !== 'voided',
    })
  }
  for (const raw of input.guestExpenses) {
    const r = rec(raw)
    const parts = partsByExpense.get(typeof r.id === 'string' ? r.id : '') ?? []
    const payers = new Map<string, number>()
    let myShare = 0
    for (const p of parts) {
      if (typeof p.person_id !== 'string') continue
      if (p.role === 'payer') payers.set(p.person_id, (payers.get(p.person_id) ?? 0) + toNumber(p.amount))
      else if (p.role === 'share' && isMe(p.person_id)) myShare += toNumber(p.amount)
    }
    entries.push({
      date: typeof r.occurred_on === 'string' ? r.occurred_on.slice(0, 10) : '',
      createdAt: typeof r.created_at === 'string' ? r.created_at : '',
      description: cleanText(r.description, 80),
      amount: money(r.amount),
      payers,
      myShare: money(myShare),
      templateSlug: typeof r.template_slug === 'string' ? r.template_slug : null,
      posted: r.status !== 'voided',
    })
  }
  entries.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))

  let totalSpent = 0
  let myShareTotal = 0
  let myPaidTotal = 0
  let postedCount = 0
  let voidedCount = 0
  const rows = entries.map((e) => {
    let paidByMe = false
    let paidByMeAmount = 0
    const payerNames: string[] = []
    for (const [id, paid] of e.payers) {
      payerNames.push(personName.get(id) ?? 'Sin nombre')
      if (isMe(id)) {
        paidByMe = true
        paidByMeAmount += paid
      }
    }
    if (e.posted) {
      postedCount += 1
      totalSpent += e.amount
      myShareTotal += e.myShare
      myPaidTotal += paidByMeAmount
    } else {
      voidedCount += 1
    }
    const category = e.templateSlug === null ? undefined : categoryNames.get(e.templateSlug)
    return {
      date: e.date || null,
      description: e.description,
      amount: e.amount,
      paid_by: payerNames.length > 0 ? payerNames.slice(0, 3).join(' y ') : 'Sin nombre',
      ...(paidByMe ? { paid_by_me: true } : {}),
      my_share: e.myShare,
      ...(category ? { category } : {}),
      status: e.posted ? 'posted' : 'voided',
    }
  })
  const shown = rows.slice(0, limit)
  return {
    status: 'ok',
    group: group.name,
    ...(range.from ? { from: range.from } : {}),
    ...(range.to ? { to: range.to } : {}),
    totals: {
      expense_count: postedCount,
      total_spent: money(totalSpent),
      my_share: money(myShareTotal),
      my_paid: money(myPaidTotal),
    },
    ...(voidedCount > 0 ? { voided_count: voidedCount } : {}),
    ...(input.truncated ? { totals_are_lower_bound: true } : {}),
    returned: shown.length,
    total_matching: rows.length,
    expenses: shown,
  }
}
