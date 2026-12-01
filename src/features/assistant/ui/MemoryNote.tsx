import { Link } from 'react-router'
import { cn } from '@/shared/ui/cn'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { ASSISTANT_MEMORY_PATH, memoryNote, type MemoryChanges } from '../domain/memory'

/** Small, quiet note under a Moni message that saved or forgot something, with a way to see all of it. */
export function MemoryNote({ changes }: { changes: MemoryChanges }) {
  return (
    <p className="-mt-1 max-w-[86%] self-start px-2 text-[13px] leading-5 text-text-muted">
      {memoryNote(changes)}.{' '}
      <Link to={ASSISTANT_MEMORY_PATH} className={cn('inline-flex min-h-11 items-center font-bold underline', FOCUS_RING)}>
        Ver lo que sabe de vos
      </Link>
    </p>
  )
}
