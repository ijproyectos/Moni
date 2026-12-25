import { CircleDollarSign } from 'lucide-react'
import { formatArs, formatRate, formatUsd } from '@/shared/lib/money'
import { DecisionSheet } from '@/shared/ui/DecisionSheet'

interface UsdChoiceSheetProps {
  usdCents: number
  pesosCents: number
  rate: number
  onDollars: () => void
  onPesos: () => void
  onCancel: () => void
}

/** Asked when a movement typed in dollars is saved: keep the original in US$ or store only the pesos. */
export function UsdChoiceSheet({ usdCents, pesosCents, rate, onDollars, onPesos, onCancel }: UsdChoiceSheetProps) {
  return (
    <DecisionSheet
      icon={<CircleDollarSign className="size-6" />}
      iconTone="neutral"
      title="¿Lo guardamos en pesos o en dólares?"
      onClose={onCancel}
      actions={[
        { label: 'En dólares', onClick: onDollars },
        { label: 'En pesos', tone: 'outline', onClick: onPesos },
        { label: 'Cancelar', tone: 'outline', onClick: onCancel },
      ]}
    >
      <p>
        {formatUsd(usdCents)} equivalen a {formatArs(pesosCents)} al dólar tarjeta de hoy ({formatRate(rate)}).
      </p>
    </DecisionSheet>
  )
}
