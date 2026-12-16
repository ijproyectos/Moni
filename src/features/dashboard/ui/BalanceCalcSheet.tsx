import type { ReactNode } from 'react'
import { pendingDebtsCents, type BalanceLine, type HomeBalance } from '../domain/homeBalance'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { cn } from '@/shared/ui/cn'

function Row({ label, tag, children }: { label: string; tag?: string; children: ReactNode }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-2">
      <span className="min-w-0 text-[15px] text-ink">
        <span className="break-words">{label}</span>
        {tag && (
          <span className="ml-2 inline-block rounded-full bg-tint-gold px-2 py-0.5 text-[12px] font-extrabold">{tag}</span>
        )}
      </span>
      <span className="shrink-0 font-display text-[16px] font-extrabold tabular-nums text-ink">{children}</span>
    </li>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-[13px] font-extrabold uppercase tracking-wide text-text-muted">{title}</h3>
      {children}
    </section>
  )
}

/** "Ver cálculo": which accounts make up "Disponible en cuentas" and which debts are kept apart from it. */
export function BalanceCalcSheet({ balance, onClose }: { balance: HomeBalance; onClose: () => void }) {
  const accounts: readonly BalanceLine[] = balance.accountLines ?? []
  const cards = balance.cardLines ?? []
  const groupDebt = balance.groupDebtCents
  const pending = pendingDebtsCents(balance)
  return (
    <BottomSheet title="Cómo se calcula" subtitle="Disponible en cuentas y deudas pendientes" onClose={onClose}>
      <div className="flex flex-col gap-5 pt-2">
        <Section title="Disponible en cuentas">
          {accounts.length === 0 ? (
            <p className="text-[15px] text-text-muted">No tenés cuentas activas.</p>
          ) : (
            <ul className="divide-y divide-line">
              {accounts.map((a) => (
                <Row key={a.id} label={a.name} tag={a.cents < 0 ? 'En negativo' : undefined}>
                  <AmountDisplay cents={a.cents} className={cn(a.cents < 0 && 'text-expense')} />
                </Row>
              ))}
              <Row label="Total disponible">
                <AmountDisplay cents={balance.totalCents} />
              </Row>
            </ul>
          )}
          <p className="text-[13px] leading-5 text-text-muted">
            Suma efectivo, bancos y billeteras. Las tarjetas de crédito no se descuentan acá.
          </p>
        </Section>

        <Section title="Deudas pendientes">
          <ul className="divide-y divide-line">
            {cards.map((c) => (
              <Row key={c.id} label={`Tarjeta ${c.name}`}>
                −<AmountDisplay cents={c.cents} />
              </Row>
            ))}
            {typeof groupDebt === 'number' && groupDebt > 0 && (
              <Row label="Lo que debés en grupos">
                −<AmountDisplay cents={groupDebt} />
              </Row>
            )}
            {pending > 0 && (
              <Row label="Total de deudas pendientes">
                −<AmountDisplay cents={pending} />
              </Row>
            )}
          </ul>
          {pending === 0 && groupDebt !== null && (
            <p className="text-[15px] text-text-muted">No tenés deudas pendientes.</p>
          )}
          {groupDebt === null && (
            <p className="text-[13px] leading-5 text-text-muted">
              Lo que debés en grupos no está disponible por ahora; ese dato no está incluido.
            </p>
          )}
          <p className="text-[13px] leading-5 text-text-muted">
            Lo que te deben otras personas no se suma a tu disponible hasta que te paguen.
          </p>
        </Section>
      </div>
    </BottomSheet>
  )
}
