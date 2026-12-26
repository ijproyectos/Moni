// WhatsApp: "categorizá el gasto de Starbucks como viaje Brasil". Re-classifies an ALREADY REGISTERED expense into one of
// the person's personal trips. It never creates, copies or deletes a movement and never touches amount, account, date or
// category: the only write is `transactions.trip_id` of ONE row (the same plain UPDATE the app does, see
// linkTransactionToTrip in src/features/transactions/api/transactionsRepository.ts).
//
// Safety model (same as the recurring flow): everything runs through an ephemeral session of the LINKED user
// (userScopedClient.ts), so RLS applies as it does in the app, and every query is ALSO filtered by `owner_id = userId`
// explicitly. The service client is never used for the person's data here. The userId comes from the phone link.
//
// Groups: moving a personal expense into a GROUP splits money between people and changes balances. The only DB path
// (create_shared_expense with p_replaces_kind = 'transaction') VOIDS the original and creates a new shared expense, and
// a confirmation would need a new whatsapp_pending_actions kind (the table has a CHECK on kind: migration). So the
// group case answers honestly and points to the app. Nothing is faked.
//
// Statelessness: there is no conversation memory. Questions are asked with reply buttons whose ids carry the
// (transaction, destination) pair; the tap re-validates both under the user's own session, so a stale or forged id can
// only ever act on that same user's own rows.
//
// No message text, names or amounts are logged: only short outcome labels and DB error codes.

import { serverToday } from '../parse-movements/lib.ts'
import { foldName, matchByName, type AssignRequest, type NamedRef, parseAssignRequest } from './assignExpenseParse.ts'
import { type UserScopedDeps, withUserScopedClient } from './userScopedClient.ts'
import { formatMoney, shortDate, type ConfirmButton } from './whatsappRecurring.ts'

/** How far back "the Starbucks expense" is looked up. */
export const ASSIGN_LOOKBACK_DAYS = 90
const MAX_EXPENSE_ROWS = 300
const MAX_BUTTONS = 3
const MAX_NAMES_LISTED = 6
const BUTTON_TITLE_MAX = 20

// ---------------------------------------------------------------------------------------------------------
// Minimal shape of the user-scoped data client

export interface AssignResult {
  data: unknown
  error: { code?: string | null; message?: string | null } | null
}

export interface AssignQuery extends PromiseLike<AssignResult> {
  select(columns: string): AssignQuery
  update(values: Record<string, unknown>): AssignQuery
  eq(column: string, value: unknown): AssignQuery
  is(column: string, value: null): AssignQuery
  gte(column: string, value: unknown): AssignQuery
  order(column: string, options?: { ascending?: boolean }): AssignQuery
  limit(count: number): AssignQuery
}

export interface AssignDb {
  from(table: string): AssignQuery
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<AssignResult>
}

export interface AssignDeps {
  scoped: UserScopedDeps<AssignDb>
  sendReply: (text: string) => Promise<void>
  /** Interactive message with reply buttons. False when it could not be delivered. */
  sendButtons: (body: string, buttons: readonly ConfirmButton[]) => Promise<boolean>
  logLabel: string
  /** Test seam. */
  today?: () => string
}

// ---------------------------------------------------------------------------------------------------------
// Replies (Spanish, rioplatense)

export const REPLY_ASSIGN_PLUS_REQUIRED = 'Reclasificar gastos por WhatsApp es una función de Moni Plus.'
export const REPLY_ASSIGN_DATA_FAILED = 'No pude consultar tus datos ahora, probá en un rato. No cambié nada.'
export const REPLY_ASSIGN_FAILED = 'No pude hacer el cambio ahora, probá de nuevo en un rato. No cambié nada.'
export const REPLY_ASSIGN_UNCLEAR =
  'No entendí qué gasto querés mover. Probá así: "categorizá el gasto de Starbucks como viaje Brasil".'
export const REPLY_ASSIGN_GONE = 'Ese gasto o ese viaje ya no está disponible. No cambié nada.'
export const REPLY_ASSIGN_BUTTON_UNKNOWN = 'Ese botón ya no sirve. Pedime de nuevo el cambio.'
export const REPLY_ASSIGN_GROUP_APP =
  'Para pasar un gasto a un grupo, hacelo desde la app: abrí el gasto > Editar. Por acá todavía no lo puedo hacer porque se reparte entre los miembros. No cambié nada.'

export function replyGroupInApp(groupName: string): string {
  return `Encontré el grupo ${groupName}. ${REPLY_ASSIGN_GROUP_APP}`
}

// ---------------------------------------------------------------------------------------------------------
// Buttons: asg:<transaction id>:<t|g>:<trip or group id>

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const BUTTON_PATTERN = new RegExp(`^asg:(${UUID}):(t|g):(${UUID})$`, 'i')

export const assignButtonId = (transactionId: string, kind: 't' | 'g', targetId: string): string =>
  `asg:${transactionId}:${kind}:${targetId}`

/** True for a tap on one of this flow's buttons (the core routes it here instead of the undo handler). */
export function isAssignButton(id: string): boolean {
  return BUTTON_PATTERN.test(id)
}

// ---------------------------------------------------------------------------------------------------------
// Rows

export interface ExpenseRow {
  id: string
  occurredOn: string
  amountCents: number
  note: string | null
  tripId: string | null
}

function toExpenseRow(raw: unknown): ExpenseRow | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const amount = Number(r.amount)
  if (typeof r.id !== 'string' || typeof r.occurred_on !== 'string' || !Number.isFinite(amount)) return null
  return {
    id: r.id,
    occurredOn: r.occurred_on,
    amountCents: Math.round(amount * 100),
    note: typeof r.note === 'string' && r.note.trim() !== '' ? r.note.trim() : null,
    tripId: typeof r.trip_id === 'string' ? r.trip_id : null,
  }
}

function toNamedRefs(data: unknown): NamedRef[] {
  if (!Array.isArray(data)) return []
  const refs: NamedRef[] = []
  for (const item of data) {
    const r = item as { id?: unknown; name?: unknown } | null
    if (r && typeof r.id === 'string' && typeof r.name === 'string') refs.push({ id: r.id, name: r.name })
  }
  return refs
}

const EXPENSE_COLUMNS = 'id, occurred_on, amount, note, trip_id'

function shiftDays(isoDay: string, days: number): string {
  const date = new Date(`${isoDay}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function expenseLabel(row: ExpenseRow): string {
  return `${row.note ?? 'Gasto'} (${formatMoney(row.amountCents)})`
}

function truncate(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : chars.slice(0, max).join('')
}

function listNames(names: readonly string[]): string {
  const shown = names.slice(0, MAX_NAMES_LISTED).join(', ')
  return names.length > MAX_NAMES_LISTED ? `${shown}…` : shown
}

// ---------------------------------------------------------------------------------------------------------
// The one write

/** Sets trip_id of ONE of the person's own posted expenses. Returns the reply text. Never inserts or deletes. */
async function linkToTrip(
  db: AssignDb,
  userId: string,
  row: ExpenseRow,
  trip: NamedRef,
  logLabel: string,
): Promise<string> {
  if (row.tripId === trip.id) return `El gasto de ${expenseLabel(row)} ya estaba en el viaje ${trip.name}. No cambié nada.`
  const { data, error } = await db
    .from('transactions')
    .update({ trip_id: trip.id })
    .eq('id', row.id)
    .eq('owner_id', userId)
    .eq('kind', 'expense')
    .eq('status', 'posted')
    .select('id')
  if (error) {
    console.error(`${logLabel}: assign trip update failed`, error.code)
    return REPLY_ASSIGN_FAILED
  }
  if (!Array.isArray(data) || data.length !== 1) return REPLY_ASSIGN_GONE
  return `Listo, el gasto de ${expenseLabel(row)} quedó en el viaje ${trip.name}.`
}

// ---------------------------------------------------------------------------------------------------------
// Planning (reads, plus the single write when the answer is unambiguous)

type Plan =
  | { kind: 'reply'; text: string }
  | { kind: 'buttons'; body: string; buttons: ConfirmButton[]; fallback: string }

/** The most recent candidate when it is clearly the latest; else the same-day ones to choose from. */
function pickExpense(rows: readonly ExpenseRow[]): { one: ExpenseRow } | { several: ExpenseRow[] } {
  const [top, second] = rows
  if (!top) return { several: [] }
  if (!second || second.occurredOn < top.occurredOn) return { one: top }
  return { several: rows.filter((row) => row.occurredOn === top.occurredOn) }
}

function describeChoices(rows: readonly ExpenseRow[]): string {
  return rows
    .slice(0, MAX_BUTTONS)
    .map((row) => `• ${row.note ?? 'Gasto'}, ${formatMoney(row.amountCents)}, ${shortDate(row.occurredOn)}`)
    .join('\n')
}

function noTargetReply(target: string, trips: readonly NamedRef[], groups: readonly NamedRef[]): string {
  const parts: string[] = []
  if (trips.length > 0) parts.push(`Tus viajes: ${listNames(trips.map((t) => t.name))}.`)
  if (groups.length > 0) parts.push(`Tus grupos: ${listNames(groups.map((g) => g.name))}.`)
  const available = parts.length > 0 ? parts.join(' ') : 'Todavía no tenés viajes ni grupos.'
  return `No encontré un viaje ni un grupo que se llame «${target}». ${available}`
}

async function planAssign(db: AssignDb, userId: string, req: AssignRequest, deps: AssignDeps): Promise<Plan> {
  const today = (deps.today ?? serverToday)()
  const [expenses, trips, groups] = await Promise.all([
    db
      .from('transactions')
      .select(EXPENSE_COLUMNS)
      .eq('owner_id', userId)
      .eq('kind', 'expense')
      .eq('status', 'posted')
      .gte('occurred_on', shiftDays(today, -ASSIGN_LOOKBACK_DAYS))
      .order('occurred_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(MAX_EXPENSE_ROWS),
    db
      .from('trips')
      .select('id, name')
      .eq('owner_id', userId)
      .is('archived_at', null)
      .order('starts_on', { ascending: false })
      .limit(100),
    db.rpc('get_my_groups'),
  ])
  for (const result of [expenses, trips, groups]) {
    if (result.error) {
      console.error(`${deps.logLabel}: assign lookup failed`, result.error.code)
      return { kind: 'reply', text: REPLY_ASSIGN_DATA_FAILED }
    }
  }

  const merchant = foldName(req.merchant)
  const candidates = (Array.isArray(expenses.data) ? expenses.data : [])
    .map(toExpenseRow)
    .filter((row): row is ExpenseRow => row !== null)
    .filter((row) => (merchant === '' ? true : row.note !== null && foldName(row.note).includes(merchant)))
    .filter((row) => req.amountCents === null || row.amountCents === req.amountCents)
  if (candidates.length === 0) {
    const what = merchant === '' ? 'ese gasto' : `un gasto de «${merchant}»`
    return { kind: 'reply', text: `No encontré ${what} en los últimos ${ASSIGN_LOOKBACK_DAYS} días. No cambié nada.` }
  }

  const tripRefs = toNamedRefs(trips.data)
  const groupRefs = toNamedRefs(groups.data)
  const tripMatches = req.targetKind === 'group' ? [] : matchByName(tripRefs, req.target)
  const groupMatches = req.targetKind === 'trip' ? [] : matchByName(groupRefs, req.target)

  if (tripMatches.length + groupMatches.length === 0) {
    return { kind: 'reply', text: noTargetReply(req.target, tripRefs, groupRefs) }
  }
  if (tripMatches.length > 1 || groupMatches.length > 1) {
    const names = [...tripMatches.map((t) => `viaje ${t.name}`), ...groupMatches.map((g) => `grupo ${g.name}`)]
    return {
      kind: 'reply',
      text: `Hay varios que coinciden con «${req.target}»: ${listNames(names)}. Decime cuál, por ejemplo: "categorizá el gasto de ${req.merchant || 'este gasto'} como viaje ${tripMatches[0]?.name ?? groupMatches[0]?.name}".`,
    }
  }

  const trip = tripMatches[0]
  const group = groupMatches[0]
  // A group alone: honest answer, no expense choice needed.
  if (!trip && group) return { kind: 'reply', text: replyGroupInApp(group.name) }
  if (!trip) return { kind: 'reply', text: REPLY_ASSIGN_UNCLEAR }

  const picked = pickExpense(candidates)
  if ('one' in picked) {
    if (!group) return { kind: 'reply', text: await linkToTrip(db, userId, picked.one, trip, deps.logLabel) }
    // A trip AND a group with that name: never guess.
    const label = expenseLabel(picked.one)
    return {
      kind: 'buttons',
      body: `¿El gasto de ${label} va al viaje personal ${trip.name} o al grupo ${group.name}?`,
      buttons: [
        { id: assignButtonId(picked.one.id, 't', trip.id), title: truncate(`Viaje ${trip.name}`, BUTTON_TITLE_MAX) },
        { id: assignButtonId(picked.one.id, 'g', group.id), title: truncate(`Grupo ${group.name}`, BUTTON_TITLE_MAX) },
      ],
      fallback: `¿Al viaje personal ${trip.name} o al grupo ${group.name}? Repetí el pedido diciendo "como viaje ${trip.name}" o "como grupo ${group.name}".`,
    }
  }

  // Several expenses on the same latest day: ask which one (and the destination is not ambiguous, or it is asked after).
  const choices = picked.several
  const repeatHint = `Repetí el pedido con el monto, por ejemplo: "categorizá el gasto de ${req.merchant || 'este gasto'} de ${formatMoney(choices[0]?.amountCents ?? 0)} como viaje ${trip.name}".`
  const fallback = `Encontré varios gastos:\n${describeChoices(choices)}\n${repeatHint}`
  if (group) return { kind: 'reply', text: fallback }
  return {
    kind: 'buttons',
    body: `Encontré varios gastos, ¿cuál va al viaje ${trip.name}?\n${describeChoices(choices)}`,
    buttons: choices.slice(0, MAX_BUTTONS).map((row) => ({
      id: assignButtonId(row.id, 't', trip.id),
      title: truncate(`${formatMoney(row.amountCents)} ${row.note ?? ''}`.trim(), BUTTON_TITLE_MAX),
    })),
    fallback,
  }
}

async function runInSession<R>(deps: AssignDeps, userId: string, run: (db: AssignDb) => Promise<R>): Promise<R | string> {
  try {
    const outcome = await withUserScopedClient(deps.scoped, userId, run)
    return outcome.ok ? outcome.value : REPLY_ASSIGN_DATA_FAILED
  } catch (error) {
    console.error(`${deps.logLabel}: assign failed`, error instanceof Error ? error.name : 'unknown')
    return REPLY_ASSIGN_FAILED
  }
}

/**
 * Handles a sentence the router classified as assign. The Plus check happens in the core, BEFORE this runs. Never
 * throws. Sends exactly one message (a reply, or buttons with a plain-text fallback).
 */
export async function handleAssignText(deps: AssignDeps, userId: string, text: string): Promise<void> {
  const req = parseAssignRequest(text)
  if (!req) return deps.sendReply(REPLY_ASSIGN_UNCLEAR)
  const plan = await runInSession(deps, userId, (db) => planAssign(db, userId, req, deps))
  if (typeof plan === 'string') return deps.sendReply(plan)
  if (plan.kind === 'reply') return deps.sendReply(plan.text)
  let delivered = false
  try {
    delivered = await deps.sendButtons(plan.body, plan.buttons)
  } catch (error) {
    console.error(`${deps.logLabel}: assign buttons failed`, error instanceof Error ? error.name : 'unknown')
  }
  if (!delivered) return deps.sendReply(plan.fallback)
}

/** A tap on one of the question's buttons. The core already checked that the number is linked to `userId`. */
export async function handleAssignButton(deps: AssignDeps, userId: string, buttonId: string): Promise<void> {
  const match = BUTTON_PATTERN.exec(buttonId)
  if (!match) return deps.sendReply(REPLY_ASSIGN_BUTTON_UNKNOWN)
  const txId = (match[1] ?? '').toLowerCase()
  const kind = (match[2] ?? '').toLowerCase()
  const targetId = (match[3] ?? '').toLowerCase()
  // A group is never written from WhatsApp (see the header): the tap only gets the honest answer.
  if (kind === 'g') return deps.sendReply(REPLY_ASSIGN_GROUP_APP)

  const reply = await runInSession(deps, userId, async (db) => {
    const [tx, trip] = await Promise.all([
      db
        .from('transactions')
        .select(EXPENSE_COLUMNS)
        .eq('id', txId)
        .eq('owner_id', userId)
        .eq('kind', 'expense')
        .eq('status', 'posted')
        .limit(1),
      db.from('trips').select('id, name').eq('id', targetId).eq('owner_id', userId).is('archived_at', null).limit(1),
    ])
    if (tx.error || trip.error) {
      console.error(`${deps.logLabel}: assign button lookup failed`, tx.error?.code ?? trip.error?.code)
      return REPLY_ASSIGN_DATA_FAILED
    }
    const row = Array.isArray(tx.data) ? toExpenseRow(tx.data[0]) : null
    const tripRef = toNamedRefs(trip.data)[0]
    if (!row || !tripRef) return REPLY_ASSIGN_GONE
    return linkToTrip(db, userId, row, tripRef, deps.logLabel)
  })
  return deps.sendReply(reply)
}
