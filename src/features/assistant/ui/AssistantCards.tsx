import { formatArs } from '@/shared/lib/money'
import { cn } from '@/shared/ui/cn'
import { Kicker } from '@/shared/ui/Kicker'
import { ProgressBar } from '@/shared/ui/kit'
import { budgetRatio, type AssistantCard, type BudgetsCard, type InstallmentsCard, type SavingsCard } from '../domain/cards'

const SECTION = 'flex max-w-[92%] flex-col gap-2 self-start rounded-[28px] bg-card px-3.5 py-3'
const STATE_INK = { ok: 'text-ok-ink', warning: 'text-warn-ink', over: 'text-bad-ink' } as const
const STATE_LABEL = { ok: 'En camino', warning: 'Cerca del límite', over: 'Superado' } as const

function BudgetsView({ card }: { card: BudgetsCard }) {
  return (
    <section aria-label="Presupuestos del mes" className={SECTION}>
      <Kicker as="span" className="font-medium">
        Presupuestos del mes
      </Kicker>
      <ul className="flex flex-col gap-2.5">
        {card.budgets.map((b) => (
          <li key={b.category} className="flex flex-col gap-1">
            <p className="flex justify-between gap-2 text-[13.5px] font-medium">
              <span className="min-w-0 truncate">{b.category}</span>
              <span className={STATE_INK[b.state]}>
                {Math.round(b.percent)} % · {STATE_LABEL[b.state]}
              </span>
            </p>
            <ProgressBar value={budgetRatio(b)} label={`${b.category}: ${Math.round(b.percent)} % del límite`} />
            <p className="text-[12px] text-text-muted">
              {formatArs(b.spent)} de {formatArs(b.amount)}
              {b.remaining >= 0 ? ` · quedan ${formatArs(b.remaining)}` : ` · te pasaste ${formatArs(-b.remaining)}`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function InstallmentsView({ card }: { card: InstallmentsCard }) {
  return (
    <section aria-label="Tus cuotas" className={SECTION}>
      <Kicker as="span" className="font-medium">
        Tus cuotas
      </Kicker>
      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-canvas px-3 py-2">
        <div>
          <p className="text-[12px] text-text-muted">Te falta pagar</p>
          <p className="text-[18px] font-semibold tracking-[-0.02em]">{formatArs(card.total_remaining_amount)}</p>
        </div>
        <div>
          <p className="text-[12px] text-text-muted">Próximos 30 días</p>
          <p className="text-[18px] font-semibold tracking-[-0.02em]">{formatArs(card.due_next_30_days)}</p>
        </div>
      </div>
      {card.total_unconfirmed_amount > 0 && (
        <p className="text-[12.5px] text-text-muted">{formatArs(card.total_unconfirmed_amount)} están por confirmar.</p>
      )}
      <ul className="flex flex-col gap-1.5">
        {card.purchases.map((p) => (
          <li key={p.purchase} className="flex justify-between gap-2 text-[13.5px]">
            <span className="min-w-0">
              <span className="block truncate font-medium">{p.purchase}</span>
              <span className="text-[12px] text-text-muted">
                {p.remaining_installments} de {p.installments_total} cuotas por pagar
                {p.ready_to_confirm_installments > 0 ? ' · lista para confirmar' : ''}
              </span>
            </span>
            <span className="shrink-0 text-right">
              {formatArs(p.next_installment_amount)}
              <span className="block text-[12px] text-text-muted">{formatArs(p.remaining_amount)} en total</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function SavingsView({ card }: { card: SavingsCard }) {
  return (
    <section aria-label="Tus ahorros" className={SECTION}>
      <Kicker as="span" className="font-medium">
        Tus ahorros
      </Kicker>
      {card.ahorros.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {card.ahorros.map((a) => (
            <li key={a.currency} className="rounded-2xl bg-canvas px-3 py-2">
              <p className="text-[12px] text-text-muted">Ahorros en {a.currency === 'USD' ? 'dólares' : 'pesos'}</p>
              <p className="text-[18px] font-semibold tracking-[-0.02em]">
                {a.currency === 'USD' ? `US$ ${formatArs(a.balance).slice(1)}` : formatArs(a.balance)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {card.goals.length > 0 && (
        <ul className="flex flex-col gap-2.5">
          {card.goals.map((g) => (
            <li key={g.name} className="flex flex-col gap-1">
              <p className="flex justify-between gap-2 text-[13.5px] font-medium">
                <span className="min-w-0 truncate">{g.name}</span>
                <span>{Math.round(g.percent)} %</span>
              </p>
              <ProgressBar value={g.percent / 100} label={`${g.name}: ${Math.round(g.percent)} % de la meta`} />
              <p className="text-[12px] text-text-muted">
                {formatArs(g.reserved)} de {formatArs(g.target)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Cards for the structured data of an answer. Built only from the tool output computed by code; the text bubble stays as is. */
export function AssistantCards({ cards }: { cards: readonly AssistantCard[] }) {
  return (
    <div className={cn('contents')}>
      {cards.map((card) =>
        card.kind === 'budgets' ? (
          <BudgetsView key={card.kind} card={card} />
        ) : card.kind === 'installments' ? (
          <InstallmentsView key={card.kind} card={card} />
        ) : (
          <SavingsView key={card.kind} card={card} />
        ),
      )}
    </div>
  )
}
