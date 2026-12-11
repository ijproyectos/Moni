import { useState } from 'react'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'

interface AiConsentSheetProps {
  /** Only after the explicit acceptance (checkbox ticked + "Acepto y continuar"). */
  onAccept: () => void
  /** "Ahora no" or closing the sheet: nothing is sent. */
  onDecline: () => void
}

const SENT = [
  'Tus preguntas y los datos de gastos necesarios para responderlas. En grupos, también los nombres de sus integrantes.',
  'Las fotos o PDF de comprobantes que escaneás.',
  'El audio de tu voz, cuando usás la voz.',
]

/** Informed consent before the first use of any AI feature: what is sent, to whom and what is not. */
export function AiConsentSheet({ onAccept, onDecline }: AiConsentSheetProps) {
  const [accepted, setAccepted] = useState(false)

  return (
    <BottomSheet title="Antes de usar la inteligencia artificial" onClose={onDecline}>
      <div className="flex flex-col gap-3.5">
        <p className="text-[16px] leading-6 text-text-muted">
          Para responderte, leer comprobantes y entender tu voz, Moni envía información a un proveedor externo de inteligencia
          artificial (Anthropic).
        </p>
        <div className="flex flex-col gap-1.5">
          <p className="text-[15px] font-bold">Qué se envía</p>
          <ul className="flex flex-col gap-1.5 text-[15px] leading-[22px]">
            {SENT.map((item) => (
              <li key={item} className="flex gap-2">
                <span aria-hidden="true">•</span>
                {item}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[15px] leading-[22px]">
          <span className="font-bold">Qué no se envía: </span>
          tus contraseñas ni los tokens de Mercado Pago.
        </p>
        <p className="text-[15px] leading-[22px]">
          Moni no da asesoramiento financiero y puede equivocarse: revisá lo que te responde antes de decidir.
        </p>
        <p className="text-[15px] leading-[22px]">
          Podés retirar este permiso cuando quieras desde Ajustes.{' '}
          <a href="/legal/privacidad" target="_blank" rel="noopener noreferrer" className="font-bold underline">
            Política de privacidad
          </a>
        </p>
        <label className="flex items-start gap-3 text-[14px] leading-5">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            className="mt-0.5 size-5 shrink-0"
          />
          Entiendo y acepto que Moni envíe esta información al proveedor de inteligencia artificial.
        </label>
        <Button onClick={onAccept} disabled={!accepted}>
          Acepto y continuar
        </Button>
        <Button variant="secondary" onClick={onDecline}>
          Ahora no
        </Button>
      </div>
    </BottomSheet>
  )
}
