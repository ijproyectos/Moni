import { countOf } from '@/shared/lib/plural'
import {
  Bell,
  Check,
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  Image as ImageIcon,
  Plus,
  Share2,
  Upload,
  WalletCards,
} from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import mascotUrl from '@/assets/mascot/expresion_picaro.svg'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import {
  canHoldTransferData,
  hasTransferData,
  transferLines,
} from '@/features/accounts/domain/account'
import { useProfile } from '@/features/auth/api/useProfile'
import { firstName } from '@/features/auth/domain/profile'
import { formatLongDay } from '@/shared/lib/dates'
import { formatArs } from '@/shared/lib/money'
import { todayIso } from '@/shared/lib/month'
import { copyText, downloadFile, shareFile, shareText } from '@/shared/lib/share'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Button } from '@/shared/ui/Button'
import { cn } from '@/shared/ui/cn'
import { Avatar, CheckDot, DashedButton, IconTile, Page, SectionLabel } from '@/shared/ui/kit'
import { PageHeader } from '@/shared/ui/PageHeader'
import { SegmentedControl } from '@/shared/ui/SegmentedControl'
import { useToast } from '@/shared/ui/toastContext'
import { useFormatMoney } from '@/shared/ui/useFormatMoney'
import { useGroupLedger } from '../api/useGroupLedger'
import { debtSentence, personName, type Ledger, type Person } from '../domain/ledger'
import { buildSummaryModel, summaryText } from '../domain/summaryShare'
import { renderSummaryImage } from '../lib/summaryImage'
import { patchOverlay } from '../mock/overlayStore'
import { AvatarStack } from './groupVisuals'

function useSummaryData() {
  const { id: groupId = '' } = useParams()
  const data = useGroupLedger(groupId)
  const accounts = useAccounts()
  // Accounts that have transfer data (alias and / or CBU / CVU). Nothing from them goes into a summary by itself:
  // only the account the person chose AND confirmed for this group is used.
  const shareable = (accounts.data ?? []).filter(
    (a) => canHoldTransferData(a) && hasTransferData(a),
  )
  const shared = shareable.find((a) => a.id === data.overlay.collectAccountId) ?? null
  const myTransfer = shared ? transferLines(shared).join(' · ') : ''
  const aliasOf = (p: Person | undefined) => (p?.isMe ? myTransfer : (p?.alias ?? ''))
  return { groupId, ...data, shareable, shared, myTransfer, aliasOf }
}

function sentence(ledger: Ledger, meId: string, from: string, to: string, cents: number) {
  const f = personName(ledger.people, from)
  const t = personName(ledger.people, to)
  if (from === meId) return `Le pasás ${formatArs(cents)} a ${t}`
  if (to === meId) return `${f} me pasa ${formatArs(cents)}`
  return `${f} le pasa ${formatArs(cents)} a ${t}`
}

// Screens 042 / 056 — Resumen.
export function GroupSummaryPage() {
  const formatMoney = useFormatMoney()
  const navigate = useNavigate()
  const { groupId, ledger, name, aliasOf } = useSummaryData()
  const { data: me } = useProfile()
  const myName = firstName(me?.display_name) || null
  const dates = ledger.expenses.map((e) => e.occurredOn).sort()
  const last = dates[dates.length - 1]
  const when = last ? formatLongDay(last) : ''
  return (
    <Page>
      <PageHeader title="Resumen" fallbackTo={`/grupos/${groupId}`} />
      <article className="rounded-[24px] border border-line bg-card p-4 shadow-sm">
        <header className="flex items-center gap-3">
          <img src={mascotUrl} alt="" className="size-12 rounded-[12px] bg-lime object-contain p-1" />
          <div>
            <h2 className="text-[24px] font-extrabold leading-7">{name}</h2>
            <p className="text-[15px] text-text-muted">
              {when} · {countOf(ledger.people.length, 'persona', 'personas')}
            </p>
          </div>
        </header>
        <SectionLabel className="mt-4">Quién le pasa a quién</SectionLabel>
        {ledger.transfers.length === 0 ? (
          <p className="py-3 text-[16px]">¡Están todos a mano!</p>
        ) : (
          <ul className="divide-y divide-line">
            {ledger.transfers.map((t) => {
              const to = ledger.people.find((p) => p.id === t.toUserId)
              return (
                <li key={`${t.fromUserId}-${t.toUserId}`} className="flex items-center gap-3 py-3">
                  <AvatarStack
                    people={[
                      { name: personName(ledger.people, t.fromUserId) },
                      { name: to?.name ?? '' },
                    ]}
                    size="md"
                  />
                  <span className="flex-1">
                    <span className="block text-[18px] font-extrabold">
                      {debtSentence(ledger.people, t, myName)}
                    </span>
                    {aliasOf(to) && (
                      <span className="flex items-center gap-1 text-[14px] text-text-muted">
                        <Copy aria-hidden="true" className="size-3.5" /> {aliasOf(to)}
                      </span>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        <SectionLabel className="mt-3">Gastos</SectionLabel>
        <table className="mt-1 w-full text-[16px]">
          <tbody>
            {ledger.expenses.map((e) => (
              <tr key={e.id}>
                <td className="py-1">{e.description}</td>
                <td className="py-1 text-text-muted">
                  {e.payers.length > 1
                    ? 'Varios'
                    : personName(ledger.people, e.payers[0]?.personId ?? '')}
                </td>
                <td className="py-1 text-right font-extrabold">{formatMoney(e.amountCents)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-ink">
              <td className="pt-2 text-[17px] font-extrabold" colSpan={2}>
                Total
              </td>
              <td className="pt-2 text-right text-[20px] font-extrabold">
                {formatMoney(ledger.totalCents)}
              </td>
            </tr>
          </tbody>
        </table>
        <SectionLabel className="mt-4">Cuentas</SectionLabel>
        <table className="mt-1 w-full text-[15px]">
          <thead>
            <tr className="text-text-muted">
              <th className="text-left font-normal" />
              <th className="text-right font-normal">Puso</th>
              <th className="text-right font-normal">Su parte</th>
              <th className="text-right font-normal">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {ledger.people.map((p) => {
              const net = ledger.nets[p.id] ?? 0
              return (
                <tr key={p.id}>
                  <td className="py-1 font-extrabold">{p.name}</td>
                  <td className="py-1 text-right">{formatMoney(ledger.paid[p.id] ?? 0)}</td>
                  <td className="py-1 text-right">{formatMoney(ledger.owed[p.id] ?? 0)}</td>
                  <td
                    className={cn(
                      'py-1 text-right font-extrabold',
                      net > 0 ? 'text-income' : net < 0 ? 'text-expense' : '',
                    )}
                  >
                    {formatMoney(net, { signed: true })}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="mt-4 border-t border-dashed border-line pt-3 text-center text-[14px] text-text-muted">
          Hecho con Moni
        </p>
      </article>
      <div data-bottom-action className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-[430px] px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
        <Button variant="dark" onClick={() => navigate(`/grupos/${groupId}/compartir`)}>
          <Upload aria-hidden="true" className="mr-2 size-5" /> Compartir resumen
        </Button>
      </div>
    </Page>
  )
}

// Screens 043 / 044 / 057 / 058 / 059 — Compartir resumen.
export function ShareSummaryPage() {
  const formatMoney = useFormatMoney()
  const navigate = useNavigate()
  const toast = useToast()
  const { groupId, ledger, name, meId, shareable, shared, myTransfer, aliasOf } = useSummaryData()
  const { data: profile } = useProfile()
  const [tab, setTab] = useState<'summary' | 'moni' | 'text'>('summary')
  const [busy, setBusy] = useState(false)
  const [choosingAccount, setChoosingAccount] = useState(false)
  // The account highlighted in the sheet: it is only used after "Incluir en el resumen".
  const [pick, setPick] = useState<string | null>(null)
  const involved = ledger.people.filter(
    (p) => !p.isMe && ledger.transfers.some((t) => t.fromUserId === p.id || t.toUserId === p.id),
  )

  const lineFor = (p: Person) => {
    const out = ledger.transfers.filter((t) => t.fromUserId === p.id)
    const incoming = ledger.transfers.filter((t) => t.toUserId === p.id)
    if (out[0]) {
      const to = out[0].toUserId
      return to === meId
        ? `Pasame ${formatMoney(out[0].amountCents)}`
        : `Pasale ${formatMoney(out[0].amountCents)} a ${personName(ledger.people, to)}`
    }
    if (incoming.length) {
      const total = incoming.reduce((s, t) => s + t.amountCents, 0)
      const from = incoming.map((t) => personName(ledger.people, t.fromUserId))
      return `Te pasan ${formatMoney(total)}${from.length > 1 ? ` entre ${from.join(' y ')}` : ` · ${from[0]}`}`
    }
    return 'Está a mano'
  }
  const groupText = [
    name,
    ...ledger.transfers.map((t) => {
      const to = ledger.people.find((p) => p.id === t.toUserId)
      const alias = aliasOf(to)
      return `${sentence(ledger, meId, t.fromUserId, t.toUserId, t.amountCents)}${alias ? ` (${alias})` : ''}`
    }),
  ].join('\n')

  // The whole detail of the Resumen screen, from the same ledger, as text and as an image.
  const model = buildSummaryModel({
    ledger,
    groupName: name,
    dateLabel: formatLongDay(todayIso()),
    meName: firstName(profile?.display_name) || 'Yo',
    transferOf: (id) => aliasOf(ledger.people.find((p) => p.id === id)),
  })
  const fullText = summaryText(model)
  const fileName = `resumen-${
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9áéíóúñ]+/gi, '-')
      .replace(/^-|-$/g, '') || 'grupo'
  }.png`

  async function makeImage(): Promise<File | null> {
    setBusy(true)
    try {
      const blob = await renderSummaryImage(model)
      return new File([blob], fileName, { type: 'image/png' })
    } catch {
      toast.show('No pudimos armar la imagen. Probá copiar el resumen.', { tone: 'error' })
      return null
    } finally {
      setBusy(false)
    }
  }
  async function download() {
    const file = await makeImage()
    if (!file) return
    downloadFile(file, fileName)
    toast.show('Resumen descargado')
  }
  async function shareImage() {
    const file = await makeImage()
    if (file && !(await shareFile(file, `Resumen de ${name}`))) downloadFile(file, fileName)
  }
  const canShareFiles = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'

  const accountPicker = (
    <button
      type="button"
      onClick={() => {
        setPick(shared?.id ?? null)
        setChoosingAccount(true)
      }}
      className="flex items-center gap-3 rounded-[24px] border border-line bg-card p-4 text-left"
    >
      <IconTile icon={WalletCards} bg="var(--color-tint-green)" />
      <span className="flex-1">
        <SectionLabel>Datos para que te transfieran</SectionLabel>
        <span className="block text-[18px] font-extrabold">
          {shared ? shared.name : 'No incluir mis datos'}
        </span>
        {shared && (
          <span className="block break-all text-[15px] text-text-muted">{myTransfer}</span>
        )}
      </span>
      <span className="flex items-center text-[15px] font-extrabold">
        {shared ? 'Cambiar' : 'Elegir'} <ChevronRight aria-hidden="true" className="size-4" />
      </span>
    </button>
  )

  return (
    <Page>
      <PageHeader title="Compartir resumen" fallbackTo={`/grupos/${groupId}/resumen`} />
      <SegmentedControl
        label="Cómo compartir"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'summary', label: 'Resumen' },
          { value: 'moni', label: 'Avisar en Moni' },
          { value: 'text', label: 'Copiar texto' },
        ]}
      />
      {tab === 'summary' ? (
        <>
          {accountPicker}
          <SectionLabel>Así va a salir</SectionLabel>
          <pre
            aria-label="Resumen completo"
            className="whitespace-pre-wrap break-words rounded-[20px] bg-tint-green p-4 font-body text-[15px] leading-6 text-ink"
          >
            {fullText}
          </pre>
          <div className="flex flex-col gap-2">
            <Button variant="dark" onClick={() => void shareText(fullText, `Resumen de ${name}`)}>
              <Share2 aria-hidden="true" className="mr-2 size-5" /> Compartir
            </Button>
            <Button
              variant="ghost"
              className="border-2 border-line"
              onClick={() => void copyText(fullText, toast, 'Resumen copiado')}
            >
              <Copy aria-hidden="true" className="mr-2 size-5" /> Copiar resumen
            </Button>
            <Button
              variant="ghost"
              className="border-2 border-line"
              disabled={busy}
              onClick={() => void download()}
            >
              <Download aria-hidden="true" className="mr-2 size-5" />{' '}
              {busy ? 'Armando la imagen…' : 'Descargar resumen'}
            </Button>
            {canShareFiles && (
              <Button
                variant="ghost"
                className="border-2 border-line"
                disabled={busy}
                onClick={() => void shareImage()}
              >
                <ImageIcon aria-hidden="true" className="mr-2 size-5" /> Compartir imagen
              </Button>
            )}
          </div>
        </>
      ) : tab === 'moni' ? (
        <>
          <p className="text-[16px] leading-6">
            Cada uno recibe una notificación con lo que tiene que hacer.
          </p>
          <ul className="flex flex-col gap-3">
            {involved.map((p) => (
              <li
                key={p.id}
                className="flex items-center gap-3 rounded-[24px] border border-line bg-card p-4"
              >
                <Avatar name={p.name} size="lg" />
                <span className="flex-1">
                  <span className="block text-[18px] font-extrabold">{p.name}</span>
                  <span className="block text-[15px] leading-5 text-text-muted">{lineFor(p)}</span>
                </span>
                {p.hasMoni ? (
                  <span className="rounded-full bg-tint-green px-3 py-1 text-[13px] font-extrabold">
                    Le llega en Moni
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(`${name}: ${lineFor(p)}`, toast, 'Mensaje copiado')
                    }
                    className="flex min-h-11 items-center gap-1.5 rounded-full border-2 border-ink px-3 text-[15px] font-extrabold"
                  >
                    <Copy aria-hidden="true" className="size-4" /> Copiar
                  </button>
                )}
              </li>
            ))}
          </ul>
          {involved.some((p) => !p.hasMoni) && (
            <p className="text-[15px] leading-5">
              {involved
                .filter((p) => !p.hasMoni)
                .map((p) => p.name)
                .join(' y ')}{' '}
              todavía no tiene Moni: copiale el mensaje y mandalo por donde quieras.
            </p>
          )}
          <div data-bottom-action className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-[430px] px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
            <Button
              variant="dark"
              disabled={involved.length === 0}
              onClick={() => navigate(`/grupos/${groupId}/avisados`)}
            >
              <Bell aria-hidden="true" className="mr-2 size-5" /> Avisar a todos
            </Button>
          </div>
        </>
      ) : (
        <>
          {accountPicker}
          <SectionLabel>Para el grupo</SectionLabel>
          <div className="whitespace-pre-line rounded-[20px] bg-tint-green p-4 text-[16px] leading-7">
            <strong className="font-extrabold">{name}</strong>
            {'\n'}
            {groupText.split('\n').slice(1).join('\n')}
          </div>
          <SectionLabel>Para cada uno</SectionLabel>
          <ul className="flex flex-col gap-3">
            {involved
              .filter((p) => ledger.transfers.some((t) => t.fromUserId === p.id))
              .map((p) => (
                <li
                  key={p.id}
                  className="flex items-center gap-3 rounded-[22px] border border-line bg-card px-4 py-3"
                >
                  <Avatar name={p.name} />
                  <span className="flex-1">
                    <span className="block text-[17px] font-extrabold">{p.name}</span>
                    <span className="block text-[15px] text-text-muted">{lineFor(p)}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        `${name}: ${lineFor(p)}${myTransfer ? ` (${myTransfer})` : ''}`,
                        toast,
                        'Mensaje copiado',
                      )
                    }
                    className="flex min-h-11 items-center gap-1.5 rounded-full border-2 border-ink px-3 text-[15px] font-extrabold"
                  >
                    <Copy aria-hidden="true" className="size-4" /> Copiar
                  </button>
                </li>
              ))}
          </ul>
          <div data-bottom-action className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-[430px] px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
            <Button variant="dark" onClick={() => void copyText(groupText, toast, 'Texto copiado')}>
              <Copy aria-hidden="true" className="mr-2 size-5" /> Copiar texto del grupo
            </Button>
          </div>
        </>
      )}
      {choosingAccount && (
        <BottomSheet title="¿A dónde te transfieren?" onClose={() => setChoosingAccount(false)}>
          <p className="-mt-2 text-[15px] leading-5 text-text-muted">
            Elegí qué cuenta querés compartir. Sus datos solo aparecen en el resumen si confirmás.
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {shareable.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  aria-pressed={pick === a.id}
                  onClick={() => setPick(a.id)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-[20px] border-2 bg-card px-4 py-3 text-left',
                    pick === a.id ? 'border-forest' : 'border-line',
                  )}
                >
                  <IconTile icon={CreditCard} bg="var(--color-tint-green)" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[18px] font-extrabold">{a.name}</span>
                    <span className="block break-all text-[15px] text-text-muted">
                      {transferLines(a).join(' · ')}
                    </span>
                  </span>
                  <CheckDot checked={pick === a.id} />
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                aria-pressed={pick === null}
                onClick={() => setPick(null)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-[20px] border-2 bg-card px-4 py-3 text-left',
                  pick === null ? 'border-forest' : 'border-line',
                )}
              >
                <span className="flex-1 text-[17px] font-extrabold">No incluir mis datos</span>
                <CheckDot checked={pick === null} />
              </button>
            </li>
          </ul>
          {shareable.length === 0 && (
            <p className="mt-3 text-[15px]">
              Todavía no cargaste datos para transferencias en tus medios de pago.
            </p>
          )}
          <DashedButton className="mt-3" onClick={() => navigate('/cuentas')}>
            <Plus aria-hidden="true" className="size-5" /> Cargar datos en Medios de pago
          </DashedButton>
          <Button
            className="mt-3"
            onClick={() => {
              patchOverlay(groupId, { collectAccountId: pick ?? undefined })
              setChoosingAccount(false)
            }}
          >
            {pick ? 'Incluir en el resumen' : 'Listo'}
          </Button>
        </BottomSheet>
      )}
    </Page>
  )
}

// Screens 156 / 157 — Avisos enviados.
export function NoticesSentPage() {
  const formatMoney = useFormatMoney()
  const navigate = useNavigate()
  const toast = useToast()
  const { groupId, ledger, name, meId } = useSummaryData()
  const involved = ledger.people.filter(
    (p) => !p.isMe && ledger.transfers.some((t) => t.fromUserId === p.id || t.toUserId === p.id),
  )
  const withMoni = involved.filter((p) => p.hasMoni)
  const line = (p: Person) => {
    const out = ledger.transfers.find((t) => t.fromUserId === p.id)
    if (out)
      return out.toUserId === meId
        ? `Pasame ${formatMoney(out.amountCents)}`
        : `Pasale ${formatMoney(out.amountCents)} a ${personName(ledger.people, out.toUserId)}`
    const incoming = ledger.transfers.filter((t) => t.toUserId === p.id)
    return `Te pasan ${formatMoney(incoming.reduce((s, t) => s + t.amountCents, 0))}`
  }
  return (
    <Page className="pt-20">
      <span className="mx-auto flex size-24 items-center justify-center rounded-full bg-lime">
        <Check aria-hidden="true" className="size-12" strokeWidth={3} />
      </span>
      <h1 className="text-center font-display text-[30px] font-extrabold leading-9">
        {withMoni.length ? `Avisamos a ${withMoni.map((p) => p.name).join(' y ')}` : 'Listo'}
      </h1>
      <p className="text-center text-[16px] leading-6 text-text-muted">
        Les llegó una notificación con lo que tiene que hacer cada uno.
      </p>
      <ul className="flex flex-col gap-3">
        {involved.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-3 rounded-[24px] border border-line bg-card p-4"
          >
            <Avatar name={p.name} size="lg" />
            <span className="flex-1">
              <span className="block text-[18px] font-extrabold">{p.name}</span>
              <span className="block text-[15px] leading-5 text-text-muted">
                {line(p)}
                {!p.hasMoni && ' · falta mandarle el mensaje'}
              </span>
            </span>
            {p.hasMoni ? (
              <span className="rounded-full bg-tint-green px-3 py-1 text-[13px] font-extrabold">
                Avisado en Moni
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void copyText(`${name}: ${line(p)}`, toast, 'Mensaje copiado')}
                className="flex min-h-11 items-center gap-1.5 rounded-full border-2 border-ink px-3 text-[15px] font-extrabold"
              >
                <Copy aria-hidden="true" className="size-4" /> Copiar
              </button>
            )}
          </li>
        ))}
      </ul>
      {involved.some((p) => !p.hasMoni) && (
        <p className="text-[15px] leading-5">
          {involved
            .filter((p) => !p.hasMoni)
            .map((p) => p.name)
            .join(' y ')}{' '}
          todavía no tiene Moni, así que copiale el mensaje y mandaselo por donde quieras. Las
          notificaciones las ves en Avisos.
        </p>
      )}
      <div data-bottom-action className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-[430px] px-4 pb-[max(env(safe-area-inset-bottom),16px)]">
        <Button onClick={() => navigate(`/grupos/${groupId}`, { replace: true })}>
          <Check aria-hidden="true" className="mr-2 size-5" /> Listo
        </Button>
      </div>
    </Page>
  )
}
