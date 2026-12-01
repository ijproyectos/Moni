import { Check, X } from 'lucide-react'
import type { Account } from '@/features/accounts/domain/account'
import { needsReview, validateDraft, type DraftMovement } from '@/features/ai/domain/draft'
import type { Category } from '@/features/categories/domain/category'
import { parseAmountInput } from '@/shared/lib/amountInput'
import { formatCompactDate } from '@/shared/lib/dates'
import { formatArs } from '@/shared/lib/money'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { Kicker } from '@/shared/ui/Kicker'
import { MINT_PILL } from '@/shared/ui/mentaStyles'
import type { ChatMessage } from '../domain/chat'

interface MovementDraftCardProps {
  /** What is still pending (everything, until something is saved). */
  drafts: readonly DraftMovement[]
  /** What was already saved: a saved card shows it, a pending one says how much is done. */
  savedDrafts?: readonly DraftMovement[]
  accounts: readonly Account[]
  categories: readonly Category[]
  /** Undefined while the person has not decided; afterwards the card only reports the outcome. */
  status?: ChatMessage['draftStatus']
  saving?: boolean
  /** Why the last attempt to save failed (the card stays pending). */
  error?: string | null
  /** Saving needs a connection: "Aceptar" waits for it. */
  offline?: boolean
  onAccept: () => void
  onEdit: () => void
  onDiscard: () => void
}

const OUTCOME = { saved: 'Guardado', discarded: 'Descartado' } as const

/** A movement Moni understood from the chat, to accept, edit or discard in place. Nothing is saved until "Aceptar". */
export function MovementDraftCard({
  drafts: pendingDrafts,
  savedDrafts = [],
  accounts,
  categories,
  status,
  saving = false,
  error = null,
  offline = false,
  onAccept,
  onEdit,
  onDiscard,
}: MovementDraftCardProps) {
  const pending = status === undefined
  const drafts = status === 'saved' && savedDrafts.length > 0 ? savedDrafts : pendingDrafts
  const total = savedDrafts.length + pendingDrafts.length
  // Same rules as the confirmation sheet: low confidence, no category or an unmatched account must be looked at first.
  const mustEdit = drafts.some((d) => needsReview(d) || !validateDraft(d).ok)
  const busy = saving || !pending

  return (
    <section aria-label="Movimiento entendido" className="flex flex-col gap-2 rounded-[28px] bg-card px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <Kicker as="span" className="font-medium">
          {drafts.length === 1 ? 'Movimiento' : 'Movimientos'}
        </Kicker>
        {status && (
          <span
            className={cn(
              'flex items-center gap-1.5 rounded-full px-3 py-[5px] text-[14px] font-bold',
              status === 'saved' ? 'bg-ok-bg text-ok-ink' : 'bg-sand text-text-muted',
            )}
          >
            {status === 'saved' ? (
              <Check aria-hidden="true" className="size-[15px]" strokeWidth={2.4} />
            ) : (
              <X aria-hidden="true" className="size-[15px]" strokeWidth={2.4} />
            )}
            {OUTCOME[status]}
          </span>
        )}
      </div>

      <ul className="flex flex-col gap-2">
        {drafts.map((d) => {
          const cents = parseAmountInput(d.amount)
          const category = categories.find((c) => c.id === d.categoryId)?.name
          const account = accounts.find((a) => a.id === d.accountId)?.name
          return (
            <li key={d.key} className="flex flex-col gap-0.5 rounded-2xl bg-canvas px-3 py-2">
              <p className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-medium text-text-muted">{d.kind === 'income' ? 'Ingreso' : 'Gasto'}</span>
                <span className="text-[20px] font-semibold tracking-[-0.02em]">
                  {cents === null ? `$${d.amount}` : formatArs(cents)}
                </span>
              </p>
              <p className="text-[14px] leading-[1.35]">
                {category ?? 'Sin categoría'} · {account ?? 'Sin cuenta'} · {formatCompactDate(d.occurredOn)}
              </p>
              {d.note && <p className="break-words text-[13px] text-text-muted">{d.note}</p>}
            </li>
          )
        })}
      </ul>

      {pending && savedDrafts.length > 0 && (
        <p role="status" className="text-[13px] leading-[1.35] text-text-muted">
          {`Guardé ${savedDrafts.length} de ${total}. Revisá ${pendingDrafts.length === 1 ? 'el que falta' : 'los que faltan'}.`}
        </p>
      )}
      {pending && mustEdit && (
        <p className="text-[13px] leading-[1.35] text-text-muted">
          Hay datos para revisar (categoría, cuenta o monto): tocá Editar antes de guardar.
        </p>
      )}
      {pending && !mustEdit && offline && (
        <p role="status" className="text-[13px] leading-[1.35] text-text-muted">
          Sin conexión: para guardar necesitás internet.
        </p>
      )}
      {error && (
        <p role="alert" className="text-[15px] text-expense">
          {error}
        </p>
      )}

      {pending && (
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
          <button
            type="button"
            className={cn(MINT_PILL, 'h-11 text-[15px] font-semibold')}
            disabled={busy || mustEdit || offline}
            onClick={onAccept}
          >
            {saving ? 'Guardando…' : 'Aceptar'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onEdit}
            className={cn('h-11 rounded-full bg-sand px-4 text-[14px] font-medium disabled:opacity-60', FOCUS_RING)}
          >
            Editar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onDiscard}
            className={cn('h-11 rounded-full px-3 text-[14px] font-medium underline disabled:opacity-60', FOCUS_RING)}
          >
            Descartar
          </button>
        </div>
      )}
    </section>
  )
}
