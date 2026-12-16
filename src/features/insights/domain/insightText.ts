import { formatUsdCents } from '@/features/subscriptions/domain/subscription'
import { formatArs } from '@/shared/lib/money'
import type { Insight } from './insights'

/** Plain-text copy of an insight (headline and detail), for surfaces that cannot render amount components. */
export function insightText(insight: Insight): { title: string; subtitle: string } {
  switch (insight.kind) {
    case 'ant':
      return {
        title: `${insight.labels.join(' + ')} = ${formatArs(insight.yearlyCents)} al año`,
        subtitle: `Son unos ${formatArs(insight.weeklyCents)} por semana en ${insight.count} ${
          insight.count === 1 ? 'compra chica' : 'compras chicas'
        }.`,
      }
    case 'subscription': {
      const money = (cents: number) => (insight.usd ? formatUsdCents(cents) : formatArs(cents))
      return {
        title: `${insight.name} subió ${insight.percent}%`,
        subtitle: `Pasó de ${money(insight.fromCents)} a ${money(insight.toCents)} ${
          insight.period === 'yearly' ? 'por año' : 'por mes'
        }.`,
      }
    }
    case 'unusual':
      return {
        title: `${insight.categoryName}: ${formatArs(insight.currentCents)} este mes`,
        subtitle: `Es un ${insight.percent}% más que tu promedio de meses anteriores (${formatArs(insight.averageCents)}).`,
      }
  }
}
