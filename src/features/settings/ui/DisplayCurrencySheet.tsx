import { CurrencyPickerSheet } from '@/shared/ui/CurrencyPickerSheet'
import { useDisplayCurrency } from '@/shared/ui/displayCurrencyContext'

interface DisplayCurrencySheetProps {
  onClose: () => void
}

/** "Moneda de visualización": elegís una y toda la app convierte los montos (guardados en ARS) para mostrarlos así. */
export function DisplayCurrencySheet({ onClose }: DisplayCurrencySheetProps) {
  const { currency, setCurrency, ratesUpdatedAt, ratesStale } = useDisplayCurrency()

  return (
    <CurrencyPickerSheet
      title="Moneda de visualización"
      selected={currency}
      onSelect={setCurrency}
      onClose={onClose}
      intro={
        <p className="text-[13px] text-text-muted">
          Tus gastos e ingresos se guardan siempre en pesos. Elegí otra moneda solo para verlos
          convertidos en toda la app — no cambia nada de lo que ya cargaste.
        </p>
      }
      note={
        currency !== 'ARS' && (
          <p className="text-[12px] text-text-muted">
            {ratesUpdatedAt
              ? `Tasas actualizadas el ${new Date(ratesUpdatedAt).toLocaleDateString('es-AR')}${
                  ratesStale ? ' (sin conexión, puede estar desactualizada)' : ''
                }.`
              : 'Buscando la tasa de cambio…'}
          </p>
        )
      }
    />
  )
}
