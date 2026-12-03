import { useRef, useState } from 'react'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { useSavings } from '@/features/goals/api/useSavings'
import { formatArs } from '@/shared/lib/money'
import { parseAmountInput } from '@/shared/lib/amountInput'
import { savingsErrorMessage } from '@/features/ahorros/domain/savingsErrors'
import { todayIso } from '@/shared/lib/month'
import { AmountInput } from '@/shared/ui/AmountInput'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { ChoiceChip, SectionLabel } from '@/shared/ui/kit'
import { FIELD_CLASS as fieldClass } from '@/shared/ui/fieldStyles'
import { useToast } from '@/shared/ui/toastContext'
import { useAhorros, useCreateAhorro } from '../api/useAhorros'
import { useSecondaryCurrency } from '@/features/settings/api/useSecondaryCurrency'
import { accountRoom, overSavingMessage } from '../domain/freeToSave'
import { KIND_LABELS, balanceOf, formatSaving, visibleCurrencies, type AhorroCurrency, type AhorroKind } from '../domain/ahorros'

const TITLES: Record<AhorroKind, string> = {
  deposit: 'Agregar ahorro',
  withdrawal: 'Retirar ahorro',
  opening: 'Saldo inicial',
}

const ACCOUNT_REQUIRED_MESSAGE =
  'Elegí de qué cuenta sale la plata. Si ya lo tenías ahorrado, elegí "Lo que ya tenía".'

/**
 * One form for the three things a saving can do: add, withdraw, or load what was already saved (saldo inicial, which is neither an expense nor an income).
 * A peso deposit leaves one of the person's accounts (it counts as the month's expense "Ahorro"); a withdrawal goes back to an account without counting as income.
 * Savings that were already there are recorded as "Lo que ya tenía", which moves no account. Dollars have no account.
 * The request key makes a double tap on "Guardar" a single entry.
 */
export function AhorroSheet({
  kind: initialKind,
  currency: initialCurrency = 'ARS',
  initial,
  onClose,
}: {
  kind: AhorroKind
  currency?: AhorroCurrency
  /** What the movement form already had typed when the person chose to register it as savings. */
  initial?: { amountText?: string; accountId?: string | null; date?: string; note?: string }
  onClose: () => void
}) {
  const toast = useToast()
  const create = useCreateAhorro()
  const accounts = useAccounts()
  const [currency, setCurrency] = useState<AhorroCurrency>(initialCurrency)
  const [source, setSource] = useState<'deposit' | 'opening'>(initialKind === 'opening' ? 'opening' : 'deposit')
  // Pesos deposits can be switched to "Lo que ya tenía"; every other combination keeps what the caller asked for.
  const kind: AhorroKind =
    initialKind === 'withdrawal' || currency === 'USD' ? initialKind : source
  const [amountText, setAmountText] = useState(initial?.amountText ?? '')
  const [accountId, setAccountId] = useState<string | null>(initial?.accountId || null)
  const [date, setDate] = useState(initial?.date || todayIso())
  const [note, setNote] = useState(initial?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const requestKey = useRef(crypto.randomUUID())
  const cents = parseAmountInput(amountText) ?? 0
  const entries = useAhorros().data ?? []
  const { usesUsd } = useSecondaryCurrency()
  const currencies = visibleCurrencies(usesUsd, entries)
  const usable = (accounts.data ?? []).filter((a) => a.kind !== 'credit_card' && !a.archivedAt)
  const chosen = usable.find((a) => a.id === accountId)
  const overview = useSavings().data
  const arsDeposit = currency === 'ARS' && kind === 'deposit'
  // Wallet balances are not shown (they are derived), so a wallet has no figure and no client-side cap: the server refuses.
  const room = arsDeposit && accountId && chosen && chosen.kind !== 'wallet' ? accountRoom(overview, accountId) : null
  const overMessage = room && cents > 0 ? overSavingMessage(cents, room.freeCents) : null
  // A withdrawal can never exceed what is saved in that currency.
  const saved = balanceOf(entries, currency)
  const overSavedMessage =
    kind === 'withdrawal' && cents > saved
      ? `No tenés tanto ahorrado: tenés ${formatSaving(Math.max(0, saved), currency)}.`
      : null
  const blockMessage = overMessage ?? overSavedMessage
  const canPickAccount = currency === 'ARS' && kind !== 'opening' && usable.length > 0

  async function save() {
    if (create.isPending) return
    setError(null)
    if (cents <= 0) return setError('Poné un importe.')
    if (blockMessage) return setError(blockMessage)
    if (arsDeposit && !accountId) return setError(ACCOUNT_REQUIRED_MESSAGE)
    try {
      await create.mutateAsync({
        currency,
        kind,
        amountCents: cents,
        occurredOn: date,
        note,
        accountId: currency === 'ARS' && kind !== 'opening' ? accountId : null,
        requestKey: requestKey.current,
      })
      toast.show(kind === 'withdrawal' ? 'Retiro guardado' : 'Ahorro guardado')
      onClose()
    } catch (e) {
      setError(savingsErrorMessage(e))
    }
  }

  return (
    <BottomSheet title={TITLES[kind]} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div role="group" aria-label="Moneda" className={currencies.length > 1 ? 'flex gap-2' : 'hidden'}>
          {currencies.map((c) => (
            <ChoiceChip
              key={c.code}
              selected={currency === c.code}
              onClick={() => {
                setCurrency(c.code)
                if (c.code === 'USD') setAccountId(null)
              }}
              className="min-h-11 flex-1 justify-center"
            >
              {c.label}
            </ChoiceChip>
          ))}
        </div>
        {currency === 'ARS' && initialKind !== 'withdrawal' && (
          <div role="group" aria-label="Origen" className="flex gap-2">
            <ChoiceChip selected={kind === 'deposit'} onClick={() => setSource('deposit')} className="min-h-11 flex-1 justify-center">
              Sale de mi cuenta
            </ChoiceChip>
            <ChoiceChip selected={kind === 'opening'} onClick={() => setSource('opening')} className="min-h-11 flex-1 justify-center">
              Lo que ya tenía
            </ChoiceChip>
          </div>
        )}
        <SectionLabel>{kind === 'opening' ? '¿Cuánto tenías ahorrado?' : '¿Cuánto?'}</SectionLabel>
        <AmountInput
          aria-label="Importe"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
        />
        {room && chosen && (
          <p className="text-[15px] leading-5 text-text-muted">
            En {chosen.name} tenés <strong className="text-ink">{formatArs(room.freeCents)}</strong> libres
          </p>
        )}
        {blockMessage && (
          <p role="alert" className="text-sm text-expense">
            {blockMessage}
          </p>
        )}
        {canPickAccount && (
          <>
            <SectionLabel>{kind === 'deposit' ? 'Sale de la cuenta' : 'Vuelve a la cuenta'}</SectionLabel>
            <div role="group" aria-label="Cuenta" className="flex flex-wrap gap-2">
              {kind === 'withdrawal' && (
                <ChoiceChip selected={accountId === null} onClick={() => setAccountId(null)} className="min-h-11">
                  Ninguna
                </ChoiceChip>
              )}
              {usable.map((a) => (
                <ChoiceChip key={a.id} selected={accountId === a.id} onClick={() => setAccountId(a.id)} className="min-h-11">
                  {a.name}
                </ChoiceChip>
              ))}
            </div>
          </>
        )}
        <p className="text-[14px] leading-5 text-text-muted">
          {currency === 'USD'
            ? 'Los dólares ahorrados no mueven el saldo de tus cuentas.'
            : kind === 'opening'
              ? 'Es plata que ya tenías ahorrada: no sale de tus cuentas ni cuenta como gasto ni como ingreso.'
              : 'Sale de tu cuenta y cuenta como egreso del mes. Si lo retirás, vuelve a tu cuenta sin sumar como ingreso.'}
        </p>
        <label className="flex flex-col gap-1">
          <SectionLabel>Fecha</SectionLabel>
          <input type="date" max={todayIso()} className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <input
          aria-label="Nota"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          placeholder="Nota (opcional)"
          className={fieldClass}
        />
        {error && (
          <p role="alert" className="text-center text-sm text-expense">
            {error}
          </p>
        )}
        <Button onClick={() => void save()} disabled={create.isPending || blockMessage !== null}>
          {create.isPending ? 'Guardando…' : kind === 'withdrawal' ? 'Retirar' : 'Guardar'}
        </Button>
        <p className="sr-only">{KIND_LABELS[kind]}</p>
      </div>
    </BottomSheet>
  )
}
