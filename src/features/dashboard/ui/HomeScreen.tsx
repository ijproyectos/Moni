import type { ReactNode } from 'react'
import type { MonthSummary, RecentMovement } from '../domain/monthSummary'
import { HomeHeader } from './HomeHeader'
import { MoniAgent } from '@/features/assistant/ui/MoniAgent'
import { QuickAdd } from '@/features/transactions/ui/QuickAdd'
import type { HomeBalance } from '../domain/homeBalance'
import { GroupDebtBanner, type GroupDebt } from './GroupDebtBanner'
import { HomeHero } from './HomeHero'
import { TodayHighlights } from './TodayHighlights'
import { WhatChangedRow } from './WhatChangedRow'
import type { ChangeCandidate } from '../domain/homeChanges'
import { RecentMovements, type MovementActions } from './RecentMovements'

interface HomeScreenProps {
  /** Everything about the current month: totals, categories. */
  summary: MonthSummary
  /** The month before, to compare spending at the same day. */
  previousSummary?: MonthSummary
  /** Newest movements across the whole history. Defaults to the month's own. */
  movements?: readonly RecentMovement[]
  /** Edit and void from the list; without it the rows are plain. */
  movementActions?: MovementActions
  /** First name for the greeting. */
  name?: string | null
  /** "Disponible en cuentas": the real sum of the non-card accounts, the debts kept apart and the accounts behind the figure. */
  balance?: HomeBalance
  /** What the person owes in each group; the banner under "Cargar gasto" is left out when there is nothing. */
  groupDebts?: readonly GroupDebt[]
  /** Movements to detect what is new since the last review ("Lo que cambió"); without them the row is left out. */
  changes?: readonly ChangeCandidate[]
  /** Whose "last reviewed" moment is kept. */
  userId?: string | null
  /** Pending "¿Lo pasás a dólares?" prompts of Apple Pay purchases charged abroad (renders nothing without them). */
  walletFxPrompt?: ReactNode
  /** Pending "¿Lo cargamos en una cuenta?" prompts of Apple Pay payments with no account (renders nothing without them). */
  walletPendingPrompt?: ReactNode
}

export function HomeScreen({
  summary,
  movements,
  movementActions,
  name = null,
  balance = { totalCents: 0, methodCount: 0 },
  groupDebts = [],
  changes,
  userId = null,
  walletFxPrompt = null,
  walletPendingPrompt = null,
}: HomeScreenProps) {
  const recent = movements ?? summary.recent

  return (
    <div>
      <MoniAgent name={name} />
      <HomeHeader name={name} />

      <div className="flex flex-col gap-6 pb-4 pt-3">
        <TodayHighlights placement="top" />
        <HomeHero balance={balance} monthExpenseCents={summary.expenseCents} />
        <QuickAdd />
        {walletPendingPrompt}
        {walletFxPrompt}
        <GroupDebtBanner debts={groupDebts} />
        <TodayHighlights placement="below" />
        <WhatChangedRow transactions={changes} userId={userId} />
        {recent.length > 0 ? (
          <RecentMovements movements={recent} actions={movementActions} variant="latest" />
        ) : (
          <section aria-labelledby="recent-title" className="mx-[18px] flex flex-col gap-2">
            <h2
              id="recent-title"
              className="font-display text-[17px] font-extrabold tracking-[-0.02em] text-[#0B3D2E] dark:text-ink"
            >
              Movimientos
            </h2>
            <p className="rounded-[20px] bg-[#FAF8EC] px-4 py-3 text-[14px] text-[#566A5C] dark:bg-card dark:text-text-muted">
              Todavía no hay movimientos. Cargá tu primer gasto o ingreso y aparece acá.
            </p>
          </section>
        )}
      </div>
    </div>
  )
}
