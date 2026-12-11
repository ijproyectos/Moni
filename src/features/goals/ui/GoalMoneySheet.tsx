import { useRef, useState } from 'react'
import { formatAmountInput, parseAmountInput } from '@/shared/lib/amountInput'
import { savingsErrorMessage } from '@/features/ahorros/domain/savingsErrors'
import { formatSaving } from '@/features/ahorros/domain/ahorros'
import { AmountInput } from '@/shared/ui/AmountInput'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { MoniSays, SectionLabel } from '@/shared/ui/kit'
import { useToast } from '@/shared/ui/toastContext'
import { useAddDeposit, useWithdrawReserve } from '../api/useSavings'
import type { SavingsAccount, SavingsGoal } from '../domain/savings'

/**
 * Add money to a goal or take it out. A deposit leaves the goal's account (it counts as the month's expense) and a
 * withdrawal goes back to it without counting as income. A deposit cannot exceed what is free in the account (the
 * figure the savings overview reports); if it does, the free amount is shown and can be used with one tap.
 * Wallet balances are not shown by design, so a wallet has no figure and no client-side cap: the server refuses.
 */
export function GoalMoneySheet({
  goal,
  account,
  usdFreeCents = 0,
  mode,
  onClose,
}: {
  goal: SavingsGoal
  account: SavingsAccount | undefined
  /** Dollars left in the dollar savings for goals (dollar goals only). */
  usdFreeCents?: number
  mode: 'deposit' | 'withdraw'
  onClose: () => void
}) {
  const toast = useToast()
  const addDeposit = useAddDeposit()
  const withdraw = useWithdrawReserve()
  const requestKey = useRef(crypto.randomUUID())
  const saving = useRef(false)
  const deposit = mode === 'deposit'
  const usd = goal.currency === 'USD'
  const formatArs = (cents: number) => formatSaving(cents, goal.currency)
  const [addToSavings, setAddToSavings] = useState(false)
  const hideFigures = !usd && account?.kind === 'wallet'
  const free = usd ? Math.max(0, usdFreeCents) : Math.max(0, account?.freeCents ?? 0)
  const max = deposit
    ? usd
      ? addToSavings
        ? Number.POSITIVE_INFINITY
        : free
      : hideFigures
        ? Number.POSITIVE_INFINITY
        : free
    : goal.reservedCents
  const [text, setText] = useState(
    deposit && goal.suggestedCents !== null
      ? formatAmountInput(
          hideFigures ? goal.suggestedCents : Math.min(goal.suggestedCents, free) || goal.suggestedCents,
        )
      : '',
  )
  const [error, setError] = useState<string | null>(null)
  const amount = parseAmountInput(text) ?? 0
  const tooMuch = amount > max
  const blocked = deposit && !usd && !goal.accountUsable

  async function submit() {
    if (amount <= 0 || tooMuch || saving.current) return
    saving.current = true
    setError(null)
    try {
      const input = {
        goalId: goal.id,
        amountCents: amount,
        requestKey: requestKey.current,
        currency: goal.currency,
      }
      if (deposit) await addDeposit.mutateAsync({ ...input, addToSavings: usd && addToSavings })
      else await withdraw.mutateAsync(input)
      toast.show(deposit ? `Reservaste ${formatArs(amount)}` : `Liberaste ${formatArs(amount)}`)
      onClose()
    } catch (e) {
      setError(savingsErrorMessage(e))
      saving.current = false
      requestKey.current = crypto.randomUUID()
    }
  }

  return (
    <BottomSheet
      title={deposit ? 'Agregar a la meta' : 'Retirar de la meta'}
      subtitle={goal.name}
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        <SectionLabel>{deposit ? '¿Cuánto reservás?' : '¿Cuánto liberás?'}</SectionLabel>
        <AmountInput
          aria-label={deposit ? 'Monto a reservar' : 'Monto a liberar'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          invalid={tooMuch}
        />
        <p className="text-[15px] leading-5 text-text-muted">
          {deposit ? (
            hideFigures ? null : (
              <>
                {usd ? 'En tus ahorros en dólares' : `En ${goal.accountName}`} tenés{' '}
                <strong className="text-ink">{formatArs(free)}</strong> libres
              </>
            )
          ) : (
            <>
              Reservado en esta meta:{' '}
              <strong className="text-ink">{formatArs(goal.reservedCents)}</strong>
            </>
          )}
        </p>

        {tooMuch && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-[14px] bg-tint-red p-3 text-[15px] leading-5"
          >
            <span>
              {deposit
                ? free > 0
                  ? `Te pasás por ${formatArs(amount - free)}: solo tenés ${formatArs(free)} libres en ${usd ? 'tus ahorros en dólares' : goal.accountName}. El resto ya está reservado o no hay saldo.`
                  : usd
                    ? 'Primero sumá dólares a tus ahorros: todo lo que hay ya está reservado en otras metas.'
                    : `${goal.accountName} no tiene dinero libre ahora: todo lo que hay ya está reservado o gastado.`
                : `Esta meta tiene reservados ${formatArs(goal.reservedCents)}.`}
            </span>
            {max > 0 && (
              <Button variant="dark" onClick={() => setText(formatAmountInput(max))}>
                Usar {formatArs(max)}
              </Button>
            )}
          </div>
        )}
        {blocked && (
          <p role="alert" className="text-[15px] leading-5 text-expense">
            La cuenta de esta meta ya no está disponible. Editá la meta para pasarla a otra cuenta.
          </p>
        )}

        {usd && deposit && (
          <label className="flex items-start gap-2 text-[15px] leading-5">
            <input
              type="checkbox"
              className="mt-1 size-5 accent-forest"
              checked={addToSavings}
              onChange={(e) => setAddToSavings(e.target.checked)}
            />
            <span>Estos dólares todavía no están en mis ahorros: sumarlos también a Ahorros en dólares</span>
          </label>
        )}
        <MoniSays>
          {usd
            ? 'No mueve plata de ninguna cuenta: separa dólares dentro de tus ahorros. Si los retirás, vuelven a quedar libres.'
            : 'Sale de tu cuenta y cuenta como egreso del mes. Si lo retirás, vuelve a tu cuenta sin sumar como ingreso.'}
        </MoniSays>
        {error && (
          <p role="alert" className="text-center text-sm text-expense">
            {error}
          </p>
        )}
        <Button
          disabled={amount <= 0 || tooMuch || blocked || addDeposit.isPending || withdraw.isPending}
          onClick={() => void submit()}
        >
          {deposit ? 'Reservar' : 'Retirar'} {amount > 0 ? formatArs(amount) : ''}
        </Button>
      </div>
    </BottomSheet>
  )
}
