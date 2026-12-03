import {
  ChevronRight,
  Heart,
  House,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  UserPlus,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import mascotGroup from '@/assets/mascot/personaje_gastos-en-grupo.svg'
import { PlusPromoDialog } from '@/features/plus/ui/PlusPromoDialog'
import { isPlusRequired, toUserMessage } from '@/shared/lib/errors'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { Avatar, SectionLabel, SplitBar, Toggle } from '@/shared/ui/kit'
import { SegmentedControl } from '@/shared/ui/SegmentedControl'
import { useToast } from '@/shared/ui/toastContext'
import type { GroupKind } from '@/shared/lib/database.types'
import { normalizeKind, type GroupFormValues } from '../domain/group'
import { useCreateGroup } from '../api/useGroups'
import { patchOverlay, type Recurring } from '../mock/overlayStore'
import { useAddGuest } from '../api/useGroupGuests'
import { useSetGroupPhoto } from '../api/useGroupPhotos'
import { optimizePhoto } from '@/shared/lib/imageOptimize'
import { GroupPhotoPicker } from './GroupPhotoPicker'
import { FEATURES } from '@/shared/config/features'
import { AddPersonSheet } from './AddPersonSheet'
import { ContactsInvite } from './ContactsInvite'
import { InvitePanel } from './InvitePanel'
import { fieldClass } from './styles'

const OPTIONS: {
  kind: GroupKind
  title: string
  text: string
  icon: LucideIcon
}[] = [
  {
    kind: 'pareja',
    title: 'Pareja',
    text: 'De a dos y siempre abierto. Moni lleva el saldo: quién puso más y cuánto te debe.',
    icon: Heart,
  },
  {
    kind: 'amigos',
    title: 'Amigos',
    text: 'Una salida, un asado, un cumple. Se divide y se cierra con un resumen.',
    icon: UsersRound,
  },
  {
    kind: 'hogar',
    title: 'Hogar',
    text: 'Con quienes vivís: alquiler, expensas, luz e internet. Se repite todos los meses.',
    icon: House,
  },
]

// Screen 048 — ¿Con quién compartís gastos?
export function CreateGroupPage() {
  const navigate = useNavigate()
  const [kind, setKind] = useState<GroupKind | null>(null)

  return (
    <section className="flex flex-col gap-3 px-5 pt-14">
      <button
        type="button"
        aria-label="Cerrar"
        onClick={() => navigate('/grupos')}
        className="flex size-12 items-center justify-center rounded-full bg-sand"
      >
        <X aria-hidden="true" className="size-6" />
      </button>
      <h1 className="mt-3 font-display text-[34px] font-extrabold leading-[40px]">
        ¿Con quién compartís gastos?
      </h1>
      <p className="text-[17px] text-text-muted">Elegí una opción. Después sumás a la gente.</p>
      <ul className="mt-1 flex flex-col gap-3">
        {OPTIONS.map((o) => (
          <li key={o.kind}>
            <button
              type="button"
              onClick={() => setKind(o.kind)}
              className="flex w-full items-center gap-4 rounded-[24px] border border-line bg-card p-4 text-left"
            >
              <span className="flex size-[60px] shrink-0 items-center justify-center rounded-[18px] bg-tint-green">
                <o.icon aria-hidden="true" className="size-7" strokeWidth={2} />
              </span>
              <span className="flex-1">
                <span className="flex items-center gap-2 text-[22px] font-extrabold">
                  {o.title}
                </span>
                <span className="block text-[15px] leading-5 text-text-muted">{o.text}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-6 shrink-0" />
            </button>
          </li>
        ))}
      </ul>
      <Link
        to="/grupos/unirse"
        className="mt-3 flex min-h-12 items-center justify-center gap-2 text-[18px] font-extrabold"
      >
        <KeyRound aria-hidden="true" className="size-5 -scale-x-100" /> Ya tengo un código
      </Link>
      {kind && <NewGroupSheet kind={kind} onClose={() => setKind(null)} />}
    </section>
  )
}

interface PendingGuest {
  name: string
  alias: string
}

const TITLES: Record<GroupKind, string> = {
  pareja: 'Gastos de pareja',
  amigos: 'Grupo de amigos',
  casa: 'Gastos del hogar',
  hogar: 'Gastos del hogar',
  viaje: 'Viaje en grupo',
}
const DEFAULT_NAMES: Record<GroupKind, string> = {
  pareja: 'Nosotros',
  amigos: '',
  casa: '',
  hogar: '',
  viaje: '',
}
const RECURRING_ICONS = { house: House, plug: Plug, refresh: RefreshCw }

// Screens 049 / 050 / 051 / 082 / 096 / 099 / 129 — create sheets per kind.
function NewGroupSheet({ kind, onClose }: { kind: GroupKind; onClose: () => void }) {
  const navigate = useNavigate()
  const toast = useToast()
  const create = useCreateGroup()
  const addGuest = useAddGuest()
  const setPhoto = useSetGroupPhoto()
  // Optional photo: optimised when picked (so a bad file is refused right away) and uploaded once the group exists.
  const [photo, setPickedPhoto] = useState<{ image: Blob; url: string } | null>(null)
  const pickPhoto = async (file: File) => {
    setError(null)
    try {
      const image = await optimizePhoto(file)
      setPickedPhoto((old) => {
        if (old) URL.revokeObjectURL(old.url)
        return { image, url: URL.createObjectURL(image) }
      })
    } catch (e) {
      setError(toUserMessage(e))
    }
  }
  const clearPhoto = () =>
    setPickedPhoto((old) => {
      if (old) URL.revokeObjectURL(old.url)
      return null
    })
  const [name, setName] = useState(DEFAULT_NAMES[kind])
  const [guests, setGuests] = useState<PendingGuest[]>([])
  const [adding, setAdding] = useState(false)
  const [split, setSplit] = useState<'half' | 'income'>('half')
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null)
  // Free plan: the server rejects a second active group; show the Plus upsell instead of an error.
  const [upsell, setUpsell] = useState(false)
  const couple = kind === 'pareja'
  const partner = guests[0]
  // Only people added during creation can be removed; the creator ("Vos") is always part of the group.
  const removeGuest = (name: string) => setGuests((list) => list.filter((g) => g.name !== name))

  async function submit() {
    setError(null)
    if (!name.trim()) return setError('Ponele un nombre al grupo.')
    try {
      const groupId = await create.mutateAsync({ name: name.trim(), kind: normalizeKind(kind) as GroupFormValues['kind'] })
      // The group exists from here on: a person that could not be added is reported, not a reason to lose the group.
      const failed: string[] = []
      for (const g of guests) {
        try {
          await addGuest.mutateAsync({ groupId, name: g.name, alias: g.alias })
        } catch {
          failed.push(g.name)
        }
      }
      patchOverlay(groupId, {
        coupleSplit: split,
      })
      let photoFailed = false
      if (photo) {
        try {
          await setPhoto.mutateAsync({ groupId, image: photo.image })
        } catch {
          photoFailed = true
        }
      }
      const problems = [
        failed.length && `No pudimos sumar a ${failed.join(', ')}: agregala desde Personas.`,
        photoFailed && 'No pudimos subir la foto: probá de nuevo desde Editar grupo.',
      ].filter(Boolean)
      toast.show(problems.length ? `Grupo creado. ${problems.join(' ')}` : 'Grupo creado', {
        mascotUrl: mascotGroup,
      })
      // Next step: show the invite code before landing on the group.
      setCreated({ id: groupId, name: name.trim() })
    } catch (e) {
      if (isPlusRequired(e)) setUpsell(true)
      else setError(toUserMessage(e))
    }
  }

  if (upsell) return <PlusPromoDialog feature="groups" onClose={() => setUpsell(false)} />

  if (created) {
    const finish = () => {
      onClose()
      navigate(`/grupos/${created.id}`)
    }
    return (
      <BottomSheet title="Invitá a la gente" onClose={finish}>
        <div className="flex flex-col gap-5">
          <ContactsInvite groupId={created.id} />
          <InvitePanel groupId={created.id} groupName={created.name} onDone={finish} />
        </div>
      </BottomSheet>
    )
  }

  if (adding) {
    return (
      <AddPersonSheet
        title={couple ? 'Invitar a tu pareja' : 'Sumar persona'}
        code={null}
        groupName={name}
        feminine={couple}
        onClose={() => setAdding(false)}
        single={couple}
        existingNames={couple ? [] : guests.map((g) => g.name)}
        onAddGuest={(n, a) => {
          setGuests((list) => (couple ? [{ name: n, alias: a }] : [...list, { name: n, alias: a }]))
          return true
        }}
      />
    )
  }

  return (
    <BottomSheet title={TITLES[kind]} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <SectionLabel>Nombre</SectionLabel>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Nombre"
          maxLength={60}
          placeholder={kind === 'hogar' ? 'Ej: Depto Palermo' : 'Ej: Asado del viernes'}
          className={fieldClass}
        />
        <SectionLabel>
          Foto <span className="font-bold normal-case tracking-normal">· opcional</span>
        </SectionLabel>
        <GroupPhotoPicker
          kind={kind}
          photoUrl={photo?.url ?? null}
          onPick={(file) => void pickPhoto(file)}
          onRemove={clearPhoto}
        />

        {couple ? (
          <>
            <SectionLabel className="mt-1">Tu pareja</SectionLabel>
            <div className="rounded-[24px] border border-line bg-card p-4">
              {partner ? (
                <div className="flex items-center gap-3">
                  <Avatar name={partner.name} />
                  <span className="flex-1">
                    <span className="block text-[18px] font-extrabold">{partner.name}</span>
                    <span className="block text-[14px] text-text-muted">Lo cargás vos</span>
                  </span>
                  <span className="rounded-full bg-tint-gold px-3 py-0.5 text-[13px] font-extrabold">
                    Sin cuenta
                  </span>
                  <RemoveGuestButton name={partner.name} onRemove={() => removeGuest(partner.name)} />
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <span className="flex size-12 items-center justify-center rounded-full bg-tint-red">
                    <UserPlus aria-hidden="true" className="size-5" />
                  </span>
                  <span className="flex-1">
                    <span className="block text-[18px] font-extrabold">Tu pareja</span>
                    <span className="block text-[14px] text-text-muted">
                      Le mandás el código y se une
                    </span>
                  </span>
                  <span className="rounded-full bg-tint-gold px-3 py-0.5 text-[13px] font-extrabold">
                    Pendiente
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-full border-2 border-line text-[16px] font-extrabold"
              >
                {partner ? 'Cambiar' : 'Agregarla por nombre'}{' '}
                <ChevronRight aria-hidden="true" className="size-4" />
              </button>
            </div>
            {FEATURES.groupGuestsAndSimulatedSplits ? (
              <>
                <SectionLabel className="mt-1">¿Cómo dividen?</SectionLabel>
                <SegmentedControl
                  label="Cómo dividen"
                  value={split}
                  onChange={setSplit}
                  options={[
                    { value: 'half', label: '50/50' },
                    { value: 'income', label: 'Según ingresos' },
                  ]}
                />
                {split === 'income' ? (
                  <div className="rounded-[20px] border border-line bg-card p-4">
                    <div className="flex justify-between text-[17px] font-extrabold">
                      <span>Vos 60 %</span>
                      <span>{partner?.name ?? 'Tu pareja'} 40 %</span>
                    </div>
                    <SplitBar share={0.6} rest="blush" className="mt-2" />
                    <p className="mt-2 text-[14px] leading-5 text-text-muted">
                      Se calcula con los ingresos que cargó cada uno. Cada uno ve solo el
                      porcentaje.
                    </p>
                  </div>
                ) : (
                  <p className="text-[15px] leading-5 text-text-muted">
                    Cada gasto que carguen se suma al saldo. Cuando quieran, saldan cuentas.
                  </p>
                )}
              </>
            ) : (
              <p className="text-[15px] leading-5 text-text-muted">
                Cada gasto que carguen se suma al saldo. Cuando quieran, saldan cuentas.
              </p>
            )}
          </>
        ) : (
          <>
            <SectionLabel className="mt-1">
              {kind === 'hogar' ? 'Quiénes viven' : 'Quiénes están'}
            </SectionLabel>
            <div className="rounded-[24px] border border-line bg-card px-4 py-2">
              <ul className="divide-y divide-line">
                <li className="flex items-center gap-3 py-2">
                  <Avatar name="Vos" />
                  <span className="flex-1">
                    <span className="block text-[18px] font-extrabold">Vos</span>
                    <span className="block text-[14px] text-text-muted">Tiene Moni</span>
                  </span>
                  <span className="rounded-full bg-sand px-3 py-0.5 text-[13px] font-extrabold">
                    Vos
                  </span>
                </li>
                {guests.map((g) => (
                  <li key={g.name} className="flex items-center gap-3 py-2">
                    <Avatar name={g.name} />
                    <span className="flex-1">
                      <span className="block text-[18px] font-extrabold">{g.name}</span>
                      <span className="block text-[14px] text-text-muted">Lo cargás vos</span>
                    </span>
                    <span className="rounded-full bg-tint-gold px-3 py-0.5 text-[13px] font-extrabold">
                      Sin cuenta
                    </span>
                    <RemoveGuestButton name={g.name} onRemove={() => removeGuest(g.name)} />
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="my-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-full border-2 border-dashed border-line text-[17px] font-extrabold"
              >
                <Plus aria-hidden="true" className="size-5" /> Agregar persona
              </button>
            </div>
            {kind === 'hogar' && (
              <p className="text-[15px] leading-5 text-text-muted">
                Después de crear el grupo podés cargar tus gastos recurrentes (alquiler, expensas, servicios) desde Editar grupo.
              </p>
            )}
            <p className="text-[15px] leading-5 text-text-muted">
              Cuando crees el grupo te damos un código para los que tienen Moni. A los que no, los
              agregás con el nombre y se cuentan igual.
            </p>
          </>
        )}

        {error && (
          <p role="alert" className="text-center text-sm text-expense">
            {error}
          </p>
        )}
        <Button onClick={() => void submit()} disabled={create.isPending}>
          {create.isPending ? 'Creando…' : kind === 'amigos' ? 'Crear grupo' : 'Crear'}
        </Button>
      </div>
    </BottomSheet>
  )
}

/** Removes a person added during creation, before the group exists (44px target). */
function RemoveGuestButton({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Quitar a ${name}`}
      onClick={onRemove}
      className="flex size-11 shrink-0 items-center justify-center rounded-full bg-sand"
    >
      <X aria-hidden="true" className="size-5" />
    </button>
  )
}

export function RecurringList({
  items,
  onChange,
}: {
  items: Recurring[]
  onChange: (items: Recurring[]) => void
}) {
  return (
    <ul className="divide-y divide-line rounded-[24px] border border-line bg-card px-4">
      {items.map((r) => {
        const Icon = RECURRING_ICONS[r.icon]
        return (
          <li key={r.id} className="flex items-center gap-3 py-2.5">
            <span className="flex size-11 items-center justify-center rounded-full bg-lime/35">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            <span className="flex-1">
              <span className="block text-[17px] font-extrabold">{r.name}</span>
              <span className="block text-[14px] text-text-muted">Todos los {r.day}</span>
            </span>
            <Toggle
              label={r.name}
              checked={r.enabled}
              onChange={(enabled) =>
                onChange(items.map((x) => (x.id === r.id ? { ...x, enabled } : x)))
              }
            />
          </li>
        )
      })}
    </ul>
  )
}
