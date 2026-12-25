import { Check } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { CURRENCIES } from '@/shared/lib/currencies'
import { BottomSheet } from '@/shared/ui/BottomSheet'

interface CurrencyPickerSheetProps {
  title: string
  /** Code of the currency currently chosen (gets the check mark). */
  selected: string
  /** Called with the chosen code; the sheet closes right after. */
  onSelect: (code: string) => void
  onClose: () => void
  /** Only these codes are offered (e.g. the ones that have a rate). Omit to offer the whole curated list. */
  codes?: readonly string[]
  /** Explanatory copy shown above the search field. */
  intro?: ReactNode
  /** Small line shown between the search field and the list (rate date, warnings...). */
  note?: ReactNode
}

function matches(query: string, code: string, name: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return code.toLowerCase().includes(q) || name.toLowerCase().includes(q)
}

/** Searchable full-screen list of the known currencies. Shared by "Moneda de visualización" and the converter. */
export function CurrencyPickerSheet({ title, selected, onSelect, onClose, codes, intro, note }: CurrencyPickerSheetProps) {
  const [query, setQuery] = useState('')

  const filtered = useMemo(
    () => CURRENCIES.filter((c) => (!codes || codes.includes(c.code)) && matches(query, c.code, c.name)),
    [query, codes],
  )

  return (
    <BottomSheet title={title} onClose={onClose} variant="screen">
      <div className="flex flex-1 flex-col gap-3">
        {intro}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar moneda…"
          aria-label="Buscar moneda"
          className="h-12 w-full rounded-[14px] border border-line bg-card px-4 text-[15px] text-ink placeholder:text-text-muted focus-visible:border-forest dark:focus-visible:border-lime"
        />
        {note}
        <ul className="flex-1 divide-y divide-line overflow-y-auto">
          {filtered.map((c) => (
            <li key={c.code}>
              <button
                type="button"
                role="radio"
                aria-checked={c.code === selected}
                onClick={() => {
                  onSelect(c.code)
                  onClose()
                }}
                className="flex min-h-[54px] w-full items-center gap-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-ink"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sand text-[13px] font-semibold text-forest dark:text-ink">
                  {c.symbol.slice(0, 2)}
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-[15px] font-medium text-ink">{c.code}</span>
                  <span className="block truncate text-[12px] text-text-muted">{c.name}</span>
                </span>
                {c.code === selected && (
                  <Check aria-hidden="true" className="size-5 shrink-0 text-forest dark:text-lime" strokeWidth={2.5} />
                )}
              </button>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="py-6 text-center text-[14px] text-text-muted">No encontramos esa moneda.</li>
          )}
        </ul>
      </div>
    </BottomSheet>
  )
}
