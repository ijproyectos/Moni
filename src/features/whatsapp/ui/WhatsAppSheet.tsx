import { useEffect, useState } from 'react'
import { useAuth } from '@/features/auth/api/authContext'
import { CopyField } from '@/features/walletImport/ui/CopyField'
import { useOnlineStatus } from '@/shared/lib/useOnlineStatus'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { DecisionSheet } from '@/shared/ui/DecisionSheet'
import { useToast } from '@/shared/ui/toastContext'
import { useRequestWhatsAppLinkCode, useUnlinkWhatsApp, useWhatsAppStatus } from '../api/useWhatsApp'
import {
  formatCountdown,
  formatWhatsappNumber,
  secondsLeft,
  whatsappErrorMessage,
  whatsappLink,
  whatsappNumber,
  type WhatsAppLinkCode,
} from '../domain/whatsapp'
import { readWhatsappConsent, writeWhatsappConsent } from '../domain/whatsappConsent'

const STATUS_POLL_MS = 4000

const CONSENT_POINTS = [
  'Los mensajes que mandes al número de Moni se procesan con inteligencia artificial (Anthropic) para entender el gasto.',
  'Moni guarda el vínculo entre tu número y tu cuenta, y el registro de lo que cargaste para poder deshacerlo.',
  'Podés desvincular tu número cuando quieras desde acá.',
]

function ConsentStep({ onAccept }: { onAccept: () => void }) {
  const [accepted, setAccepted] = useState(false)
  return (
    <div className="flex flex-col gap-3.5">
      <p className="text-[16px] leading-6 text-text-muted">Antes de vincular tu número, tenés que saber esto:</p>
      <ul className="flex flex-col gap-1.5 text-[15px] leading-[22px]">
        {CONSENT_POINTS.map((item) => (
          <li key={item} className="flex gap-2">
            <span aria-hidden="true">•</span>
            {item}
          </li>
        ))}
      </ul>
      <a href="/legal/privacidad" target="_blank" rel="noopener noreferrer" className="text-[15px] font-bold underline">
        Política de privacidad
      </a>
      <label className="flex items-start gap-3 text-[14px] leading-5">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
          className="mt-0.5 size-5 shrink-0"
        />
        Entiendo y acepto que mis mensajes de WhatsApp se procesen con inteligencia artificial y se guarden para poder deshacerlos.
      </label>
      <Button onClick={onAccept} disabled={!accepted}>
        Acepto y continuar
      </Button>
    </div>
  )
}

function CodeStep({ code, number, onRegenerate, busy }: { code: WhatsAppLinkCode; number: string; onRegenerate: () => void; busy: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const left = secondsLeft(code.expiresAt, now)

  if (left === 0) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[15px] leading-[22px]">El código venció. Generá uno nuevo para seguir.</p>
        <Button onClick={onRegenerate} disabled={busy}>
          {busy ? 'Generando…' : 'Generar código nuevo'}
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <CopyField label="Tu código" value={code.code} />
      <p role="timer" className="text-[14px] text-text-muted">
        Vence en {formatCountdown(left)}
      </p>
      <p className="text-[15px] leading-[22px]">
        Mandá <span className="font-bold">VINCULAR {code.code}</span> al WhatsApp de Moni ({formatWhatsappNumber(number)}).
      </p>
      <a
        href={whatsappLink(number, code.code)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-12 items-center justify-center rounded-full bg-forest font-display text-lg font-extrabold text-cream dark:bg-lime dark:text-on-bright"
      >
        Abrir WhatsApp
      </a>
      <p className="text-[13px] text-text-muted">Esperando tu mensaje… cuando llegue, esta pantalla se actualiza sola.</p>
    </div>
  )
}

/** Configuración › WhatsApp: link (or unlink) the phone number that loads expenses by message. Plus only. */
export function WhatsAppSheet({ onClose }: { onClose: () => void }) {
  const { user } = useAuth()
  const toast = useToast()
  const online = useOnlineStatus()
  const number = whatsappNumber()
  const [consented, setConsented] = useState(() => readWhatsappConsent(user?.id))
  const [code, setCode] = useState<WhatsAppLinkCode | null>(null)
  const [confirmingUnlink, setConfirmingUnlink] = useState(false)
  const status = useWhatsAppStatus(true, code ? STATUS_POLL_MS : false)
  const request = useRequestWhatsAppLinkCode()
  const unlink = useUnlinkWhatsApp()
  const linked = status.data?.linked === true

  async function generate() {
    try {
      setCode(await request.mutateAsync())
    } catch (e) {
      toast.show(whatsappErrorMessage(e), { tone: 'error' })
    } finally {
      request.reset()
    }
  }

  async function doUnlink() {
    try {
      await unlink.mutateAsync()
      setCode(null)
      toast.show('Número desvinculado')
    } catch (e) {
      toast.show(whatsappErrorMessage(e), { tone: 'error' })
    }
    setConfirmingUnlink(false)
  }

  function body() {
    if (status.isPending) return <p className="text-[15px] text-text-muted">Cargando…</p>
    if (status.isError) return <p className="text-[15px] text-expense">No pudimos ver el estado de WhatsApp. Probá de nuevo en un rato.</p>
    if (linked) {
      return (
        <div className="flex flex-col gap-3.5">
          <p className="text-[17px] font-extrabold">Vinculado ••••{status.data?.phoneLast4 ?? ''}</p>
          <p className="text-[15px] leading-[22px] text-text-muted">
            Mandá un mensaje como &quot;almuerzo 2500&quot; al WhatsApp de Moni para cargar un gasto. Si te equivocás, respondé
            &quot;deshacer&quot;.
          </p>
          <Button variant="secondary" onClick={() => setConfirmingUnlink(true)} disabled={!online || unlink.isPending}>
            Desvincular
          </Button>
        </div>
      )
    }
    if (number === '') {
      return <p className="text-[16px] leading-6 text-text-muted">Próximamente: cargá tus gastos mandando un mensaje por WhatsApp.</p>
    }
    if (!consented) {
      return (
        <ConsentStep
          onAccept={() => {
            writeWhatsappConsent(user?.id)
            setConsented(true)
          }}
        />
      )
    }
    return (
      <div className="flex flex-col gap-3.5">
        <ol className="flex flex-col gap-1.5 text-[15px] leading-[22px]">
          <li>1. Generá tu código.</li>
          <li>
            2. Mandá <span className="font-bold">VINCULAR &lt;código&gt;</span> al número de Moni ({formatWhatsappNumber(number)}).
          </li>
          <li>3. Listo, mandá &quot;almuerzo 2500&quot; para cargar un gasto.</li>
        </ol>
        {code ? (
          <CodeStep code={code} number={number} onRegenerate={() => void generate()} busy={request.isPending} />
        ) : (
          <Button onClick={() => void generate()} disabled={!online || request.isPending}>
            {request.isPending ? 'Generando…' : 'Generar código'}
          </Button>
        )}
      </div>
    )
  }

  return (
    <>
      <BottomSheet title="Cargá gastos por WhatsApp" onClose={onClose}>
        {body()}
      </BottomSheet>
      {confirmingUnlink && (
        <DecisionSheet
          icon={<span aria-hidden="true">×</span>}
          iconTone="neutral"
          title="¿Desvincular tu número?"
          onClose={() => setConfirmingUnlink(false)}
          actions={[
            { label: 'Quedarme', onClick: () => setConfirmingUnlink(false) },
            {
              label: unlink.isPending ? 'Desvinculando…' : 'Desvincular',
              tone: 'outline',
              onClick: () => void doUnlink(),
              disabled: unlink.isPending,
            },
          ]}
        >
          Moni deja de leer los mensajes de ese número. Lo que ya cargaste se mantiene. Podés volver a vincularlo cuando quieras.
        </DecisionSheet>
      )}
    </>
  )
}
