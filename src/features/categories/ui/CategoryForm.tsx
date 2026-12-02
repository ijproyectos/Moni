import { zodResolver } from '@hookform/resolvers/zod'
import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { firstEmoji, isSingleEmoji } from '@/shared/lib/emoji'
import { Button } from '@/shared/ui/Button'
import { cn } from '@/shared/ui/cn'
import {
  CATEGORY_COLORS,
  CATEGORY_ICON_NAMES,
  DEFAULT_CATEGORY_COLOR,
  getCategoryIcon,
  isHexColor,
  readableOn,
} from '@/shared/ui/categoryIcons'
import { categoryFormSchema, type Category, type CategoryFormValues } from '../domain/category'
import type { CategoryKind } from '@/shared/lib/database.types'

interface CategoryFormProps {
  kind: CategoryKind
  initial?: Category
  /** Returns an error message when the name is already used by another active category. */
  validateName: (name: string) => string | null
  isSubmitting: boolean
  submitError: string | null
  onSubmit: (values: CategoryFormValues) => void
  onArchive?: () => void
  /** Extra fields shown before the save button (e.g. the simulated monthly limit). */
  children?: ReactNode
}

export function CategoryForm({
  kind,
  initial,
  validateName,
  isSubmitting,
  submitError,
  onSubmit,
  onArchive,
  children,
}: CategoryFormProps) {
  const {
    register,
    handleSubmit,
    setValue,
    setError,
    watch,
    formState: { errors },
  } = useForm<CategoryFormValues>({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: {
      kind,
      name: initial?.name ?? '',
      icon: initial?.icon ?? 'Tag',
      color: initial?.color ?? DEFAULT_CATEGORY_COLOR,
    },
  })
  const [icon, color] = [watch('icon'), watch('color')]
  const [emojiDraft, setEmojiDraft] = useState(isSingleEmoji(initial?.icon) ? initial.icon : '')
  const [hexDraft, setHexDraft] = useState(color)
  const customEmoji = isSingleEmoji(icon)

  function changeEmoji(raw: string) {
    // The phone keyboard may add several emojis or text: keep the first emoji only.
    const next = firstEmoji(raw)
    setEmojiDraft(next)
    if (next) setValue('icon', next, { shouldValidate: true })
  }

  function changeHex(raw: string) {
    const typed = raw.trim()
    setHexDraft(typed)
    const normalized = typed.startsWith('#') ? typed : `#${typed}`
    if (isHexColor(normalized)) setValue('color', normalized.toUpperCase(), { shouldValidate: true })
  }

  function pickColor(c: string) {
    setHexDraft(c)
    setValue('color', c)
  }

  function submit(values: CategoryFormValues) {
    const taken = validateName(values.name)
    if (taken) {
      setError('name', { message: taken })
      return
    }
    onSubmit(values)
  }

  return (
    <form onSubmit={handleSubmit(submit)} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-extrabold uppercase tracking-[0.1em] text-text-muted">
          Nombre
        </span>
        <label className="flex flex-1 flex-col gap-1">
          <span className="sr-only">Nombre</span>
          <input
            type="text"
            data-autofocus
            maxLength={40}
            placeholder="Nombre de la categoría"
            aria-label="Nombre"
            aria-invalid={Boolean(errors.name) || undefined}
            className="h-14 w-full rounded-[18px] border border-line bg-card px-4 text-[17px] text-ink placeholder:text-text-muted"
            {...register('name')}
          />
        </label>
      </div>
      {errors.name && (
        <p role="alert" className="-mt-2 text-sm text-expense">
          {errors.name.message}
        </p>
      )}

      {/* min-w-0: a fieldset defaults to min-width: min-content and would grow to fit every option. */}
      <fieldset className="min-w-0">
        <legend className="mb-2 text-[13px] font-extrabold uppercase tracking-[0.1em] text-text-muted">
          Ícono
        </legend>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] justify-items-center gap-2">
          {CATEGORY_ICON_NAMES.map((iconName) => {
            const Icon = getCategoryIcon(iconName)
            const selected = icon === iconName
            return (
              <button
                key={iconName}
                type="button"
                aria-pressed={selected}
                aria-label={iconName}
                onClick={() => setValue('icon', iconName)}
                className={cn(
                  'flex aspect-square w-full max-w-12 items-center justify-center rounded-[16px] border-2',
                  selected ? 'border-ink bg-forest text-cream' : 'border-line bg-card text-ink',
                )}
              >
                <Icon aria-hidden="true" className="size-5" strokeWidth={2} />
              </button>
            )
          })}
        </div>
        <label className="mt-3 flex items-center gap-3">
          <span
            aria-hidden="true"
            className={cn(
              'flex size-12 shrink-0 items-center justify-center rounded-[16px] border-2 text-2xl',
              customEmoji ? 'border-ink bg-forest' : 'border-line bg-card',
            )}
          >
            {emojiDraft || '🙂'}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-semibold text-ink">O usá cualquier emoji</span>
            <input
              type="text"
              inputMode="text"
              aria-label="Emoji personalizado"
              placeholder="Abrí el teclado de emojis"
              value={emojiDraft}
              onChange={(e) => changeEmoji(e.target.value)}
              className="h-11 w-full rounded-[14px] border border-line bg-card px-3 text-[17px] text-ink placeholder:text-sm placeholder:text-text-muted"
            />
          </span>
        </label>
        {errors.icon && (
          <p role="alert" className="mt-1 text-sm text-expense">
            {errors.icon.message}
          </p>
        )}
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="mb-2 text-[13px] font-extrabold uppercase tracking-[0.1em] text-text-muted">
          Color
        </legend>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] justify-items-center gap-x-2 gap-y-3 p-1">
          {CATEGORY_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={color === c}
              aria-label={`Color ${c}`}
              onClick={() => pickColor(c)}
              className={cn(
                'flex aspect-square w-full max-w-11 items-center justify-center rounded-full',
                color === c && 'ring-2 ring-ink ring-offset-2 ring-offset-canvas',
              )}
              style={{ backgroundColor: c, color: readableOn(c) }}
            >
              {color === c && <Check aria-hidden="true" className="size-5" strokeWidth={3} />}
            </button>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <input
            type="color"
            aria-label="Elegir color personalizado"
            value={isHexColor(color) ? color.toLowerCase() : DEFAULT_CATEGORY_COLOR.toLowerCase()}
            onChange={(e) => pickColor(e.target.value.toUpperCase())}
            className="size-12 shrink-0 cursor-pointer rounded-full border border-line bg-card p-1"
          />
          <input
            type="text"
            aria-label="Color en hexadecimal"
            aria-invalid={!isHexColor(hexDraft.startsWith('#') ? hexDraft : `#${hexDraft}`) || undefined}
            placeholder="#RRGGBB"
            maxLength={7}
            value={hexDraft}
            onChange={(e) => changeHex(e.target.value)}
            className="h-11 w-32 rounded-[14px] border border-line bg-card px-3 font-mono text-[15px] uppercase text-ink placeholder:text-text-muted"
          />
        </div>
        {errors.color && (
          <p role="alert" className="mt-1 text-sm text-expense">
            {errors.color.message}
          </p>
        )}
      </fieldset>

      {children}

      {submitError && (
        <p role="alert" className="text-center text-sm text-expense">
          {submitError}
        </p>
      )}
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Guardando…' : 'Guardar'}
      </Button>
      {onArchive && (
        <Button variant="ghost" onClick={onArchive} className="text-expense">
          Eliminar categoría
        </Button>
      )}
    </form>
  )
}
