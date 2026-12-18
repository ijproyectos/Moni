import { ChevronRight, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { RECURRING_PERIOD_LABELS } from '@/features/groups/domain/group'
import { KindTile } from '@/features/fixedExpenses/ui/KindTile'
import { formatDayMonth } from '@/shared/lib/dates'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { Button } from '@/shared/ui/Button'
import { Skeleton } from '@/shared/ui/Skeleton'
import { useGroupRecurringItems } from '../api/useGroupRecurringItems'
import type { GroupRecurringItem } from '../domain/groupRecurringItems'
import { ConfirmGroupRecurringSheet } from './ConfirmGroupRecurringSheet'

/** One line saying what this item means for me: I pay it, or I only owe my part to whoever pays. */
function roleLine(item: GroupRecurringItem) {
  if (item.iPay) {
    return (
      <>
        Lo pagás vos: <AmountDisplay cents={item.totalCents} />
        {item.shareCents > 0 && (
          <>
            {' '}
            · tu parte <AmountDisplay cents={item.shareCents} />
          </>
        )}
      </>
    )
  }
  return (
    <>
      Te corresponde <AmountDisplay cents={item.shareCents} /> · lo paga {item.paidByName}
    </>
  )
}

/**
 * "De tus grupos": the recurring expenses of my Hogar groups next to my own fixed expenses and subscriptions. Read-only
 * view of the group items (the group stays the source of truth); the payer can register the payment choosing the account.
 */
export function GroupRecurringSection() {
  const { items, isLoading, hasError } = useGroupRecurringItems()
  const [paying, setPaying] = useState<GroupRecurringItem | null>(null)

  return (
    <section aria-labelledby="group-recurring-title" className="flex flex-col gap-2.5">
      <h2 id="group-recurring-title" className="font-display text-[17px] font-semibold tracking-[-0.02em]">
        De tus grupos
      </h2>
      {isLoading && items.length === 0 ? (
        <div role="status" aria-label="Cargando gastos de tus grupos">
          <Skeleton className="h-20" />
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-[22px] border border-dashed border-line px-4 py-3 text-[14px] leading-5 text-text-muted">
          {hasError
            ? 'No pudimos cargar los gastos recurrentes de tus grupos. Probá de nuevo en un rato.'
            : 'Cuando un grupo de Hogar tenga gastos recurrentes (alquiler, luz, expensas), los ves acá y también en el grupo.'}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-[24px] border border-line bg-card">
          {items.map((item) => {
            const pending = item.pendingOccurrenceId !== null
            return (
              <li key={item.key} className="flex flex-col gap-2 px-4 py-3">
                <Link
                  to={`/grupos/${item.groupId}/recurrentes`}
                  aria-label={`${item.name}, grupo ${item.groupName}`}
                  className="flex min-h-14 items-center gap-3"
                >
                  <KindTile kindId="other" name={item.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[17px] font-extrabold leading-6">{item.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-text-muted">
                      <span className="inline-flex items-center gap-1 rounded-full bg-tint-green px-2 py-0.5 font-extrabold text-ink">
                        <Users aria-hidden="true" className="size-3.5" />
                        Grupo · {item.groupName}
                      </span>
                      <span>{RECURRING_PERIOD_LABELS[item.period]}</span>
                    </span>
                    <span className="block text-[14px] text-text-muted">
                      {pending ? 'Para registrar' : 'Próximo'} · {formatDayMonth(item.dueOn)}
                    </span>
                    <span className="block text-[14px] font-bold text-ink">{roleLine(item)}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-text-muted" />
                </Link>
                {pending && item.iPay && (
                  <Button variant="dark" onClick={() => setPaying(item)} aria-label={`Registrar pago de ${item.name}`}>
                    Registrar pago
                  </Button>
                )}
                {pending && !item.iPay && (
                  <Link to={`/grupos/${item.groupId}`} className="text-[14px] font-extrabold text-ink underline">
                    Ver saldos del grupo
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {paying && <ConfirmGroupRecurringSheet item={paying} onClose={() => setPaying(null)} />}
    </section>
  )
}
