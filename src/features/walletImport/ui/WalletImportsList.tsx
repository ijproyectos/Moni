import { Link } from 'react-router'
import { formatArs } from '@/shared/lib/money'
import { cn } from '@/shared/ui/cn'
import { formatWalletDate, movementPath, outcomeLabel, type WalletImport } from '../domain/walletImport'

const OUTCOME_TONE: Record<WalletImport['outcome'], string> = {
  posted: 'text-income',
  duplicate: 'text-text-muted',
  skipped_mp: 'text-text-muted',
  rejected: 'text-expense',
}

function Row({ item }: { item: WalletImport }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-ink">{item.merchant ?? 'Sin comercio'}</span>
        <span className="block text-[12px] text-text-muted">{formatWalletDate(item.receivedAt)}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <span className="text-[15px] font-bold text-ink">{item.cents == null ? '—' : formatArs(item.cents)}</span>
        <span className={cn('text-[12px] font-semibold', OUTCOME_TONE[item.outcome])}>{outcomeLabel(item)}</span>
      </span>
    </>
  )
  if (item.outcome === 'posted' && item.transactionId) {
    return (
      <li>
        <Link to={movementPath(item.transactionId)} className="flex items-center gap-3 py-2.5">
          {body}
        </Link>
      </li>
    )
  }
  return <li className="flex items-center gap-3 py-2.5">{body}</li>
}

/** The last payments the Shortcut sent, with what Moni did with each one. */
export function WalletImportsList({ items, isLoading }: { items: readonly WalletImport[]; isLoading: boolean }) {
  return (
    <section aria-labelledby="wallet-recent" className="flex flex-col gap-1 rounded-[20px] border border-line bg-card px-4 py-3">
      <h2 id="wallet-recent" className="font-display text-[17px] font-extrabold text-ink">
        Últimos pagos recibidos
      </h2>
      {items.length === 0 ? (
        <p className="py-2 text-[14px] text-text-muted">
          {isLoading ? 'Cargando…' : 'Todavía no llegó ningún pago desde el atajo.'}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((item) => (
            <Row key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  )
}
