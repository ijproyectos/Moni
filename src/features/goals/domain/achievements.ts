import type { AhorroEntry } from '@/features/ahorros/domain/ahorros'
import type { BudgetStatus } from '@/features/budgets/domain/budget'
import { cushionMonths, type MonthFigures } from '@/features/health/domain/healthInputs'
import { registeredSavingsBalanceArs } from '@/features/health/domain/recordedSavings'
import type { Transaction } from '@/features/transactions/domain/transaction'
import { formatArs, type Cents } from '@/shared/lib/money'
import { addDays, monthStart, type IsoDate } from '@/shared/lib/month'
import type { GoalAchievement } from './badges'
import type { SavingsGoal, SavingsMovement } from './savings'

// "Mis logros": achievements that reward real financial behavior and are computed, on the client, from what the person
// recorded. Nothing is stored, nothing is invented: if the data says it, it is unlocked; otherwise the progress shown is
// the real figure. Voided and scheduled rows never count. Every threshold is a named constant below.

/** A movement below this is not a record of real life (it would unlock things with junk entries). $500. */
export const MIN_MOVEMENT_CENTS: Cents = 500_00
/** Consecutive days with at least one recorded movement. */
export const STREAK_DAYS = 7
/** A closed month needs at least this income and this spending to say anything about the margin. $10.000. */
export const MIN_MONTH_FIGURE_CENTS: Cents = 10_000_00
/** The margin of a closed month, as a share of its income, that counts as "positive". */
export const MIN_MARGIN_RATIO = 0.05
/** Budgets of a month, and how many of them must have spending, for "everything within limits" to mean something. */
export const MIN_BUDGETS = 2
/** Savings: a month counts when what was set aside, net of withdrawals, reaches this. $1.000. */
export const MIN_SAVING_CENTS: Cents = 1_000_00
export const SAVING_MONTHS = 3
/** Months of expenses the savings cover: first level and second level. */
export const CUSHION_LEVELS = [1, 3] as const
/** Closed months with real spending needed to know "what a month costs" (the cushion's denominator). */
export const CUSHION_MIN_MONTHS = 2
/** A goal smaller than this does not count as a reached goal. $10.000. */
export const MIN_GOAL_TARGET_CENTS: Cents = 10_000_00

export type AchievementStatus = 'locked' | 'in-progress' | 'unlocked'

export type AchievementKey =
  | 'primer-gasto'
  | 'racha-de-registro'
  | 'mes-con-margen'
  | 'presupuestos-al-dia'
  | 'primer-ahorro'
  | 'habito-de-ahorro'
  | 'colchon-1-mes'
  | 'colchon-3-meses'
  | 'meta-cumplida'

export interface Achievement {
  key: AchievementKey
  name: string
  /** Exactly what is needed to unlock it (always shown; it is the rule). */
  requirement: string
  status: AchievementStatus
  /** Real progress toward the target, 0..1; null when there is nothing to measure yet. */
  ratio: number | null
  /** "3 de 7 días", with the real figure. Null when there is no source number to show. */
  progress: string | null
  /** One honest line with the real source figure, or what is missing. */
  detail: string
}

export interface AchievementSources {
  /** Today in Argentina. */
  today: IsoDate
  transactions: readonly Pick<Transaction, 'kind' | 'amountCents' | 'occurredOn' | 'status' | 'voidedAt'>[]
  /** Closed months only (before the current one) that have loaded, with their figures. */
  closedMonths: readonly (MonthFigures & { month: IsoDate })[]
  /** Budget status of each closed month that has loaded. */
  closedBudgets: readonly { month: IsoDate; budgets: readonly BudgetStatus[] }[]
  ahorroEntries: readonly AhorroEntry[]
  goalMovements: readonly SavingsMovement[]
  goals: readonly Pick<SavingsGoal, 'name' | 'targetCents' | 'reservedCents' | 'status'>[]
  goalAchievements: readonly Pick<GoalAchievement, 'targetCents'>[]
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)
const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const decimal = (n: number) => (Math.round(n * 10) / 10).toString().replace('.', ',')

function status(done: boolean, ratio: number | null): AchievementStatus {
  return done ? 'unlocked' : ratio !== null && ratio > 0 ? 'in-progress' : 'locked'
}

function realMovements(sources: AchievementSources) {
  return sources.transactions.filter(
    (t) =>
      t.status === 'posted' &&
      t.voidedAt === null &&
      (t.kind === 'expense' || t.kind === 'income') &&
      t.amountCents >= MIN_MOVEMENT_CENTS &&
      t.occurredOn <= sources.today,
  )
}

/** Days (ISO) that have at least one real movement, oldest first, never after today. */
export function recordingDays(sources: AchievementSources): IsoDate[] {
  return [...new Set(realMovements(sources).map((t) => t.occurredOn))].sort()
}

/** Longest run of consecutive days, and the run that is alive today (it may end yesterday: today is not over). */
export function streaks(days: readonly IsoDate[], today: IsoDate): { best: number; current: number } {
  const set = new Set(days)
  let best = 0
  for (const day of days) {
    if (set.has(addDays(day, -1))) continue
    let length = 1
    while (set.has(addDays(day, length))) length += 1
    best = Math.max(best, length)
  }
  let cursor = set.has(today) ? today : addDays(today, -1)
  let current = 0
  while (set.has(cursor)) {
    current += 1
    cursor = addDays(cursor, -1)
  }
  return { best, current }
}

function firstExpense(sources: AchievementSources): Achievement {
  const count = realMovements(sources).filter((t) => t.kind === 'expense').length
  return {
    key: 'primer-gasto',
    name: 'Primer gasto registrado',
    requirement: `Registrá un gasto de ${formatArs(MIN_MOVEMENT_CENTS)} o más.`,
    status: count > 0 ? 'unlocked' : 'locked',
    ratio: count > 0 ? 1 : null,
    progress: null,
    detail:
      count > 0
        ? `Llevás ${count} ${plural(count, 'gasto registrado', 'gastos registrados')}.`
        : 'Todavía no registraste ningún gasto.',
  }
}

function recordingStreak(sources: AchievementSources): Achievement {
  const { best, current } = streaks(recordingDays(sources), sources.today)
  const done = best >= STREAK_DAYS
  const shown = done ? STREAK_DAYS : current
  const ratio = clamp01(shown / STREAK_DAYS)
  return {
    key: 'racha-de-registro',
    name: `Racha de ${STREAK_DAYS} días`,
    requirement: `Registrá al menos un movimiento de ${formatArs(MIN_MOVEMENT_CENTS)} o más ${STREAK_DAYS} días seguidos.`,
    status: status(done, ratio),
    ratio,
    progress: `${shown} de ${STREAK_DAYS} ${plural(STREAK_DAYS, 'día', 'días')}`,
    detail: done
      ? `Tu mejor racha fue de ${best} días seguidos.`
      : current > 0
        ? `Tu racha actual es de ${current} ${plural(current, 'día', 'días')} seguidos.`
        : 'No tenés una racha activa: registrá un movimiento hoy para empezarla.',
  }
}

/** The closed month with the best margin that meets the rules, or the best attempt for the progress. */
function marginMonth(sources: AchievementSources): Achievement {
  const requirement = `Cerrá un mes con ingresos y gastos de al menos ${formatArs(MIN_MONTH_FIGURE_CENTS)} y te quede un margen positivo de al menos el ${Math.round(MIN_MARGIN_RATIO * 100)}% de lo que ingresó.`
  const eligible = sources.closedMonths.filter(
    (m) => m.incomeCents >= MIN_MONTH_FIGURE_CENTS && m.expenseCents >= MIN_MONTH_FIGURE_CENTS,
  )
  const ratioOf = (m: MonthFigures) => (m.incomeCents - m.expenseCents) / m.incomeCents
  const winner = eligible.find((m) => ratioOf(m) >= MIN_MARGIN_RATIO)
  if (winner) {
    return {
      key: 'mes-con-margen',
      name: 'Mes con margen',
      requirement,
      status: 'unlocked',
      ratio: 1,
      progress: null,
      detail: `Cerraste ${monthLabel(winner.month)} con ${formatArs(winner.incomeCents - winner.expenseCents)} de margen sobre ${formatArs(winner.incomeCents)} de ingresos.`,
    }
  }
  const last = eligible.at(-1)
  return {
    key: 'mes-con-margen',
    name: 'Mes con margen',
    requirement,
    status: 'locked',
    ratio: null,
    progress: null,
    detail: last
      ? `En ${monthLabel(last.month)} ingresaron ${formatArs(last.incomeCents)} y gastaste ${formatArs(last.expenseCents)}: no quedó el margen mínimo.`
      : 'Todavía no hay un mes cerrado con ingresos y gastos registrados.',
  }
}

function budgetsOnTrack(sources: AchievementSources): Achievement {
  const requirement = `Cerrá un mes con al menos ${MIN_BUDGETS} presupuestos, con gasto en todos, y que ninguno se pase del límite.`
  const meaningful = sources.closedBudgets.filter(
    (m) => m.budgets.length >= MIN_BUDGETS && m.budgets.every((b) => b.spentCents > 0),
  )
  const winner = meaningful.find((m) => m.budgets.every((b) => b.state !== 'over'))
  if (winner) {
    return {
      key: 'presupuestos-al-dia',
      name: 'Presupuestos al día',
      requirement,
      status: 'unlocked',
      ratio: 1,
      progress: `${winner.budgets.length} de ${winner.budgets.length} presupuestos`,
      detail: `En ${monthLabel(winner.month)} ninguno de tus ${winner.budgets.length} presupuestos se pasó del límite.`,
    }
  }
  const last = meaningful.at(-1)
  if (!last) {
    return {
      key: 'presupuestos-al-dia',
      name: 'Presupuestos al día',
      requirement,
      status: 'locked',
      ratio: null,
      progress: null,
      detail: 'Todavía no hay un mes cerrado con presupuestos y gastos registrados.',
    }
  }
  const within = last.budgets.filter((b) => b.state !== 'over').length
  return {
    key: 'presupuestos-al-dia',
    name: 'Presupuestos al día',
    requirement,
    status: within > 0 ? 'in-progress' : 'locked',
    ratio: within / last.budgets.length,
    progress: `${within} de ${last.budgets.length} presupuestos`,
    detail: `En ${monthLabel(last.month)} ${within} de ${last.budgets.length} presupuestos quedaron dentro del límite.`,
  }
}

const monthKey = (date: string) => date.slice(0, 7)

/** Net pesos set aside per month (free savings + goals, deposits minus withdrawals, posted only). */
export function netSavedByMonth(
  entries: readonly AhorroEntry[],
  movements: readonly SavingsMovement[],
): Map<string, Cents> {
  const out = new Map<string, Cents>()
  const add = (date: string, cents: Cents) => out.set(monthKey(date), (out.get(monthKey(date)) ?? 0) + cents)
  for (const e of entries) {
    if (e.status !== 'posted' || e.currency !== 'ARS') continue
    if (e.kind === 'deposit') add(e.occurredOn, e.amountCents)
    else if (e.kind === 'withdrawal') add(e.occurredOn, -e.amountCents)
  }
  for (const m of movements) {
    if (m.status !== 'posted') continue
    add(m.occurredOn, m.kind === 'withdrawal' ? -m.amountCents : m.amountCents)
  }
  return out
}

function firstSaving(sources: AchievementSources): Achievement {
  const entries = sources.ahorroEntries.filter(
    (e) => e.status === 'posted' && e.currency === 'ARS' && e.kind === 'deposit' && e.amountCents >= MIN_SAVING_CENTS,
  )
  const moves = sources.goalMovements.filter(
    (m) => m.status === 'posted' && m.kind === 'deposit' && m.amountCents >= MIN_SAVING_CENTS,
  )
  const done = entries.length + moves.length > 0
  return {
    key: 'primer-ahorro',
    name: 'Primer ahorro',
    requirement: `Guardá un ahorro en pesos de ${formatArs(MIN_SAVING_CENTS)} o más, en Ahorros o en una meta.`,
    status: done ? 'unlocked' : 'locked',
    ratio: done ? 1 : null,
    progress: null,
    detail: done ? 'Ya registraste ahorros en pesos.' : 'Todavía no registraste ahorros en pesos.',
  }
}

function savingHabit(sources: AchievementSources): Achievement {
  const net = netSavedByMonth(sources.ahorroEntries, sources.goalMovements)
  const months = [...net.values()].filter((v) => v >= MIN_SAVING_CENTS).length
  const shown = Math.min(months, SAVING_MONTHS)
  const ratio = shown / SAVING_MONTHS
  return {
    key: 'habito-de-ahorro',
    name: 'Hábito de ahorro',
    requirement: `Ahorrá al menos ${formatArs(MIN_SAVING_CENTS)} netos (sin contar retiros) en ${SAVING_MONTHS} meses distintos.`,
    status: status(months >= SAVING_MONTHS, ratio),
    ratio,
    progress: `${shown} de ${SAVING_MONTHS} meses`,
    detail:
      months === 0
        ? 'Todavía no hay ningún mes con ahorro neto registrado.'
        : `Ahorraste en ${months} ${plural(months, 'mes', 'meses')} (descontando retiros).`,
  }
}

function cushion(sources: AchievementSources, level: number): Achievement {
  const key = level === 1 ? 'colchon-1-mes' : 'colchon-3-meses'
  const name = level === 1 ? 'Colchón de 1 mes' : `Colchón de ${level} meses`
  const requirement = `Tené ahorrado en pesos lo que gastás en ${level} ${plural(level, 'mes', 'meses')} (promedio de tus meses cerrados).`
  const spending = sources.closedMonths.filter((m) => m.expenseCents >= MIN_MONTH_FIGURE_CENTS)
  const balance = registeredSavingsBalanceArs(sources.ahorroEntries, sources.goalMovements)
  if (spending.length < CUSHION_MIN_MONTHS || balance === null) {
    return {
      key,
      name,
      requirement,
      status: 'locked',
      ratio: null,
      progress: null,
      detail:
        balance === null
          ? 'Todavía no registraste ahorros en pesos.'
          : `Necesitamos al menos ${CUSHION_MIN_MONTHS} meses cerrados con gastos registrados para saber cuánto gastás por mes.`,
    }
  }
  const months = cushionMonths(balance, spending) ?? 0
  const average = Math.round(spending.reduce((s, m) => s + m.expenseCents, 0) / spending.length)
  const done = months >= level
  const ratio = clamp01(months / level)
  return {
    key,
    name,
    requirement,
    status: status(done, ratio),
    ratio,
    progress: `${decimal(Math.min(months, level))} de ${level} ${plural(level, 'mes', 'meses')}`,
    detail: `Tenés ${formatArs(Math.max(0, balance))} ahorrados y gastás ${formatArs(average)} por mes en promedio: cubrís ${decimal(months)} ${months === 1 ? 'mes' : 'meses'}.`,
  }
}

function goalReached(sources: AchievementSources): Achievement {
  const requirement = `Llegá al 100% de una meta de ${formatArs(MIN_GOAL_TARGET_CENTS)} o más.`
  const reached = sources.goalAchievements.filter((a) => a.targetCents >= MIN_GOAL_TARGET_CENTS)
  if (reached.length > 0) {
    return {
      key: 'meta-cumplida',
      name: 'Meta cumplida',
      requirement,
      status: 'unlocked',
      ratio: 1,
      progress: null,
      detail: `Cumpliste ${reached.length} ${plural(reached.length, 'meta', 'metas')}.`,
    }
  }
  const candidates = sources.goals
    .filter((g) => g.status === 'active' && g.targetCents >= MIN_GOAL_TARGET_CENTS)
    .map((g) => ({ g, ratio: clamp01(g.reservedCents / g.targetCents) }))
    .sort((a, b) => b.ratio - a.ratio)
  const best = candidates[0]
  if (!best) {
    return {
      key: 'meta-cumplida',
      name: 'Meta cumplida',
      requirement,
      status: 'locked',
      ratio: null,
      progress: null,
      detail: 'Todavía no tenés una meta activa de ese monto.',
    }
  }
  return {
    key: 'meta-cumplida',
    name: 'Meta cumplida',
    requirement,
    status: status(false, best.ratio),
    ratio: best.ratio,
    progress: `${formatArs(Math.max(0, best.g.reservedCents))} de ${formatArs(best.g.targetCents)}`,
    detail: `Tu meta más avanzada es ${best.g.name}.`,
  }
}

const MONTH_NAMES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
]

/** "2026-10-01" -> "octubre de 2026". */
export function monthLabel(month: IsoDate): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${MONTH_NAMES[m - 1]} de ${y}`
}

/** Every achievement, in a stable order, computed from what the person recorded. */
export function computeAchievements(sources: AchievementSources): Achievement[] {
  return [
    firstExpense(sources),
    recordingStreak(sources),
    marginMonth(sources),
    budgetsOnTrack(sources),
    firstSaving(sources),
    savingHabit(sources),
    ...CUSHION_LEVELS.map((level) => cushion(sources, level)),
    goalReached(sources),
  ]
}

export function unlockedCount(list: readonly Achievement[]): number {
  return list.filter((a) => a.status === 'unlocked').length
}

/** Closed months (before the month of `today`), oldest first, that a source covers. */
export function closedMonthsOf(months: readonly IsoDate[], today: IsoDate): IsoDate[] {
  const current = monthStart(today)
  return months.filter((m) => monthStart(m) < current)
}
