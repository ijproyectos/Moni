import { useState, type FormEvent } from 'react'
import { Button } from './Button'

interface NameFormProps {
  /** Accessible label and visible caption of the field. */
  label: string
  placeholder: string
  initialValue: string
  maxLength: number
  /** When true an empty name cannot be saved. */
  required?: boolean
  isSubmitting: boolean
  submitError: string | null
  onSubmit: (value: string) => void
}

/** One text field and a save button: renaming something without touching anything else. Presentational. */
export function NameForm({
  label,
  placeholder,
  initialValue,
  maxLength,
  required = false,
  isSubmitting,
  submitError,
  onSubmit,
}: NameFormProps) {
  const [value, setValue] = useState(initialValue)
  const trimmed = value.trim()
  const blocked = isSubmitting || (required && trimmed === '')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!blocked) onSubmit(trimmed)
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 rounded-[22px] bg-card px-4 py-3">
        <span className="text-[12.5px] font-semibold text-text-muted">{label}</span>
        <input
          type="text"
          aria-label={label}
          placeholder={placeholder}
          maxLength={maxLength}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="min-w-0 bg-transparent text-[16px] font-medium text-ink outline-none placeholder:text-text-muted"
        />
      </label>
      {submitError && (
        <p role="alert" className="text-center text-sm text-expense">
          {submitError}
        </p>
      )}
      <Button type="submit" disabled={blocked}>
        Guardar
      </Button>
    </form>
  )
}
