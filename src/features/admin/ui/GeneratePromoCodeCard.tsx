import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { adminApi } from '../api/adminRepository'
import { describeGeneratePromoCodeError } from '../domain/messages'
import type { GeneratedPromoCode, PromoDurationKind } from '../domain/types'
import { PanelCard } from './widgets'

const DAYS_MIN = 1
const DAYS_MAX = 365
const FIELD =
  'w-full rounded-2xl border border-line bg-card px-4 py-3 text-[16px] text-ink placeholder:text-placeholder'

const DURATION_LABEL: Record<PromoDurationKind, string> = {
  temporal: 'Temporal',
  monthly: 'Mes a mes',
  infinite: 'Infinito',
}

/** Generates a single-use Moni Plus code. The plaintext is returned once and never shown again. */
export function GeneratePromoCodeCard() {
  const [durationKind, setDurationKind] = useState<PromoDurationKind>('temporal')
  const [days, setDays] = useState('30')
  const [copied, setCopied] = useState(false)

  const generate = useMutation({
    mutationFn: () =>
      adminApi.generatePromoCode({
        durationKind,
        durationDays: durationKind === 'temporal' ? Number(days) : null,
      }),
    onSuccess: () => setCopied(false),
  })

  const daysValid =
    durationKind !== 'temporal' ||
    (/^\d+$/.test(days) && Number(days) >= DAYS_MIN && Number(days) <= DAYS_MAX)

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  function startOver() {
    generate.reset()
    setCopied(false)
  }

  if (generate.data) {
    return <GeneratedCodeResult data={generate.data} copied={copied} onCopy={copyCode} onDone={startOver} />
  }

  return (
    <PanelCard title="Generar código de Moni Plus">
      <p className="text-[14px] text-text-muted">
        El código es de un solo uso: queda para la primera persona que lo canjee. Después de generarlo
        se muestra una sola vez.
      </p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Duración">
        {(['temporal', 'monthly', 'infinite'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={durationKind === kind}
            onClick={() => setDurationKind(kind)}
            className={`min-h-11 rounded-full px-4 text-[15px] font-bold ${
              durationKind === kind ? 'bg-forest text-cream' : 'bg-sand text-ink'
            }`}
          >
            {DURATION_LABEL[kind]}
          </button>
        ))}
      </div>
      {durationKind === 'temporal' && (
        <input
          value={days}
          onChange={(event) => setDays(event.target.value)}
          inputMode="numeric"
          placeholder="Cantidad de días (1 a 365)"
          aria-label="Cantidad de días"
          className={FIELD}
        />
      )}
      {durationKind === 'monthly' && (
        <p className="text-[13px] text-text-muted">
          Otorga 30 días y se renueva solo cada 30 días hasta que se corte desde el perfil de la persona.
        </p>
      )}
      {durationKind === 'infinite' && (
        <p className="text-[13px] text-text-muted">Otorga acceso sin fecha de vencimiento.</p>
      )}
      <Button
        variant="dark"
        className="h-12 w-auto self-start px-8 text-base"
        disabled={!daysValid || generate.isPending}
        onClick={() => generate.mutate()}
      >
        {generate.isPending ? 'Generando…' : 'Generar código'}
      </Button>
      {generate.isError && (
        <p role="alert" className="text-[15px] font-semibold text-expense">
          {describeGeneratePromoCodeError(generate.error)}
        </p>
      )}
    </PanelCard>
  )
}

function GeneratedCodeResult({
  data,
  copied,
  onCopy,
  onDone,
}: {
  data: GeneratedPromoCode
  copied: boolean
  onCopy: (code: string) => void
  onDone: () => void
}) {
  return (
    <PanelCard title="Código generado">
      <p role="alert" className="text-[14px] font-semibold text-expense">
        Copialo ahora: no se vuelve a mostrar.
      </p>
      <p className="rounded-2xl bg-sand px-4 py-3 text-center font-display text-[22px] font-extrabold tracking-[0.08em]">
        {data.code}
      </p>
      <p className="text-[14px] text-text-muted">
        {DURATION_LABEL[data.duration_kind]}
        {data.duration_kind === 'temporal' ? ` · ${data.duration_days} días` : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="dark"
          className="h-12 w-auto px-6 text-base"
          onClick={() => void onCopy(data.code)}
        >
          Copiar código
        </Button>
        <Button variant="secondary" className="h-12 w-auto px-6 text-base" onClick={onDone}>
          Generar otro
        </Button>
      </div>
      {copied && <p role="status" className="text-[14px] font-semibold">Copiado al portapapeles.</p>}
    </PanelCard>
  )
}
