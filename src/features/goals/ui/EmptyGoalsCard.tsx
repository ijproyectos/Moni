import mascotAssistant from '@/assets/mascot/personaje_metas-de-ahorro.svg'
import { Button } from '@/shared/ui/Button'

interface EmptyGoalsCardProps {
  description: string
  onCreate: () => void
}

/** Slim empty state for "no goals yet": mascot, copy and the CTA in a compact card. */
export function EmptyGoalsCard({ description, onCreate }: EmptyGoalsCardProps) {
  return (
    <div className="flex flex-col gap-3 rounded-[24px] border border-line bg-card p-3">
      <div className="flex items-center gap-3">
        <img src={mascotAssistant} alt="" className="size-14 shrink-0" />
        <div className="min-w-0">
          <h2 className="font-display text-base font-extrabold leading-5 text-ink">
            Todavía no tenés metas
          </h2>
          <p className="text-[13px] leading-[18px] text-text-muted">{description}</p>
        </div>
      </div>
      <Button onClick={onCreate}>Crear mi primera meta</Button>
    </div>
  )
}
