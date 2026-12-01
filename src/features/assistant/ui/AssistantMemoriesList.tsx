import mascot from '@/assets/mascot/expresion_atento.svg'
import { formatCompactDate } from '@/shared/lib/dates'
import { Button } from '@/shared/ui/Button'
import { cn } from '@/shared/ui/cn'
import { EmptyState } from '@/shared/ui/EmptyState'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { Panel } from '@/shared/ui/kit'
import { groupMemoriesByKind, MEMORY_KIND_LABELS, type AssistantMemory } from '../domain/memory'

interface AssistantMemoriesListProps {
  memories: readonly AssistantMemory[]
  loading: boolean
  /** A short message when the notes could not be loaded. */
  error: string | null
  onRetry: () => void
  onDelete: (memory: AssistantMemory) => void
  onDeleteAll: () => void
}

/** "Lo que Moni sabe de vos": what the assistant saved because the person asked, grouped by kind. Presentational. */
export function AssistantMemoriesList({ memories, loading, error, onRetry, onDelete, onDeleteAll }: AssistantMemoriesListProps) {
  return (
    <>
      <p className="text-[15px] leading-6 text-text-muted">
        Son las notas cortas que Moni guarda cuando le contás algo sobre vos que sirve para próximas charlas, y te avisa cuando lo hace. No guarda tus conversaciones. Podés borrar la que quieras cuando quieras.
      </p>

      {loading ? (
        <p role="status" className="py-6 text-center text-[15px] text-text-muted">
          Cargando…
        </p>
      ) : error ? (
        <div role="alert" className="flex flex-col items-start gap-1 text-[15px] text-expense">
          <p>{error}</p>
          <button type="button" onClick={onRetry} className={cn('min-h-11 font-extrabold underline', FOCUS_RING)}>
            Reintentar
          </button>
        </div>
      ) : memories.length === 0 ? (
        <EmptyState
          mascotUrl={mascot}
          title="Moni todavía no sabe nada de vos"
          description="Si le contás algo útil para próximas charlas, como una meta o cómo preferís que te hable, puede anotarlo acá y te avisa. No guarda tus conversaciones."
        />
      ) : (
        <>
          {groupMemoriesByKind(memories).map(({ kind, items }) => (
            <section key={kind} aria-label={MEMORY_KIND_LABELS[kind]} className="flex flex-col gap-2">
              <h2 className="text-[13px] font-extrabold uppercase tracking-wide text-text-muted">{MEMORY_KIND_LABELS[kind]}</h2>
              <ul className="flex flex-col gap-2">
                {items.map((memory) => (
                  <li key={memory.id}>
                    <Panel className="flex items-start gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[15px] leading-6 text-ink">{memory.content}</p>
                        <p className="text-[13px] text-text-muted">{formatCompactDate(memory.createdOn)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDelete(memory)}
                        aria-label={`Borrar: ${memory.content}`}
                        className={cn('-my-1 min-h-11 shrink-0 rounded-full px-3 text-[14px] font-extrabold text-expense', FOCUS_RING)}
                      >
                        Borrar
                      </button>
                    </Panel>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <Button variant="secondary" onClick={onDeleteAll}>
            Borrar todo
          </Button>
        </>
      )}
    </>
  )
}
