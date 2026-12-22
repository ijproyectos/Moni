import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import type { Cents } from '@/shared/lib/money'

/** What the person owes in one group (the sum of their pending debts there). */
export interface GroupDebt {
  groupId: string
  groupName: string
  cents: Cents
}

/**
 * "Debés $X en <Grupo>": shown only when the person owes in groups. One group opens that group; several show the total
 * and open Grupos. The amount follows the hide-amounts eye.
 */
export function GroupDebtBanner({ debts }: { debts: readonly GroupDebt[] }) {
  const owing = debts.filter((d) => d.cents > 0)
  if (owing.length === 0) return null
  const total = owing.reduce((sum, d) => sum + d.cents, 0)
  const single = owing.length === 1 ? owing[0] : null
  return (
    <Link
      to={single ? `/grupos/${single.groupId}` : '/grupos'}
      className="mx-[18px] flex min-h-14 items-center justify-between gap-3 rounded-[22px] border border-[#E3B23C] px-4 py-3 text-[15px] font-semibold text-[#0C2418] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3B23C] dark:text-[#F1EEDD]"
    >
      <span className="min-w-0 flex-1 truncate">
        Debés{' '}
        <AmountDisplay cents={total} className="font-extrabold text-[#B7791F] dark:text-[#F2C94C]" /> en{' '}
        {single ? single.groupName : `${owing.length} grupos`}
      </span>
      <span className="flex shrink-0 items-center gap-1 text-[14px]">
        Ver reparto
        <ChevronRight aria-hidden="true" className="size-4" strokeWidth={2.4} />
      </span>
    </Link>
  )
}
