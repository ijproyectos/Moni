import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'

/** A read-only monospace value with a «Copiar» button. Nothing is stored: the value only goes to the clipboard. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <span className="text-[13px] font-semibold text-text-muted">{label}</span>
      <div className="flex items-center gap-2 rounded-[14px] border border-line bg-sand px-3 py-2">
        <code aria-label={label} className="min-w-0 flex-1 break-all font-mono text-[14px] leading-5 text-ink">
          {value}
        </code>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={`Copiar ${label.toLowerCase()}`}
          className={cn(
            'inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-forest px-3 text-[14px] font-bold text-cream dark:bg-lime dark:text-on-bright',
            FOCUS_RING,
          )}
        >
          {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
    </div>
  )
}
