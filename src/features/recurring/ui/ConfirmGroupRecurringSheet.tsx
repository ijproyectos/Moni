import { useState } from 'react'
import mascotHappy from '@/assets/mascot/expresion_feliz.svg'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { isCreditCard } from '@/features/accounts/domain/account'
import { useConfirmOccurrence } from '@/features/groups/api/useGroups'
import { formatDayMonth } from '@/shared/lib/dates'
import { toUserMessage } from '@/shared/lib/errors'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { SectionLabel } from '@/shared/ui/kit'
import { useToast } from '@/shared/ui/toastContext'
import type { GroupRecurringItem } from '../domain/groupRecurringItems'

const fieldClass =
  'h-14 w-full rounded-[18px] border border-line bg-card px-4 text-[17px] text-ink placeholder:text-text-muted'

/**
 * "Registrar pago" of a group recurring expense from the personal hub. Only the payer sees it, and the account is required
 * here: that is what makes the money leave the balance (the group screen can register without one).
 */
export function ConfirmGroupRecurringSheet({ item, onClose }: { item: GroupRecurringItem; onClose: () => void }) {
  const toast = useToast()
  const accounts = useAccounts()
  const confirm = useConfirmOccurrence(item.groupId)
  const [accountId, setAccountId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const list = accounts.data ?? []
  const account = list.find((a) => a.id === accountId)

  async function submit() {
    if (!item.pendingOccurrenceId || !account) return
    setError(null)
    try {
      await confirm.mutateAsync({ occurrenceId: item.pendingOccurrenceId, amountCents: null, payerAccountId: account.id })
      toast.show(`Registraste ${item.name}`, { mascotUrl: mascotHappy })
      onClose()
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  return (
    <BottomSheet title="Registrar pago" subtitle={`${item.name} · Grupo ${item.groupName}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-[16px] leading-6 text-ink">
          Vence el {formatDayMonth(item.dueOn)}. Se registra el gasto en el grupo por{' '}
          <strong>
            <AmountDisplay cents={item.totalCents} />
          </strong>{' '}
          y se reparte entre quienes participan. Tu parte es{' '}
          <strong>
            <AmountDisplay cents={item.shareCents} />
          </strong>
          .
        </p>
        {accounts.isLoading ? null : list.length === 0 ? (
          <p className="text-[15px] text-text-muted">Para registrar el pago necesitás tener una cuenta. Creala en Cuentas y volvé.</p>
        ) : (
          <label className="flex flex-col gap-1">
            <SectionLabel>Cuenta o tarjeta</SectionLabel>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              aria-label="Cuenta o tarjeta"
              className={fieldClass}
            >
              <option value="">Elegí una cuenta</option>
              {list.map((a) => (
                <option key={a.id} value={a.id}>
                  {isCreditCard(a) ? `${a.name} · Tarjeta` : a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {account && (
          <p role="status" className="text-[15px] font-bold text-ink">
            Se descuenta de {account.name}: <AmountDisplay cents={item.totalCents} />
          </p>
        )}
        {error && (
          <p role="alert" className="text-center text-sm text-expense">
            {error}
          </p>
        )}
        <Button disabled={!account || confirm.isPending} onClick={() => void submit()}>
          {confirm.isPending ? 'Registrando…' : 'Registrar pago'}
        </Button>
      </div>
    </BottomSheet>
  )
}
