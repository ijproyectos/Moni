import { zodResolver } from '@hookform/resolvers/zod'
import { Check, ChevronDown, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import mascotHappy from '@/assets/mascot/expresion_feliz.svg'
import { useForm } from 'react-hook-form'
import type { Account } from '@/features/accounts/domain/account'
import type { CategoryTemplate } from '@/features/categories/domain/category'
import { formatAmountInput, parseAmountInput } from '@/shared/lib/amountInput'
import type { GroupKind } from '@/shared/lib/database.types'
import { formatArs } from '@/shared/lib/money'
import { OFFLINE_MESSAGE } from '@/shared/lib/offline'
import { useOnlineStatus } from '@/shared/lib/useOnlineStatus'
import { todayIso } from '@/shared/lib/month'
import { AmountInput } from '@/shared/ui/AmountInput'
import { AmountDisplay } from '@/shared/ui/AmountDisplay'
import { FOCUS_RING } from '@/shared/ui/focusRing'
import { Kicker } from '@/shared/ui/Kicker'
import { MINT_PILL } from '@/shared/ui/mentaStyles'
import { useMyInitial } from '@/shared/ui/myInitialContext'
import { initialsOf } from '../domain/groupsOverview'
import type { ReactNode } from 'react'
import { CategoryChip } from '@/shared/ui/CategoryChip'
import { getCategoryIcon } from '@/shared/ui/categoryIcons'
import { cn } from '@/shared/ui/cn'
import { Avatar } from '@/shared/ui/kit'
import { availableBalance, isCreditCard } from '@/features/accounts/domain/account'
import { checkOverdraft, type OverdraftWarning } from '@/features/accounts/domain/overdraft'
import { OverdraftSheet } from '@/features/accounts/ui/OverdraftSheet'
import { SegmentedControl, type SegmentOption } from '@/shared/ui/SegmentedControl'
import {
  memberLabel,
  sharedExpenseFormSchema,
  type GroupMember,
  type SharedExpenseFormInput,
  type SharedExpenseFormValues,
} from '../domain/group'
import { equalPercentTexts, formatPercentTotal, previewSplit } from '../domain/expensePreview'
import { splitByWeights, type LedgerExpense } from '../domain/ledger'
import { FEATURES } from '@/shared/config/features'
import type { Guest, SimAmount, SimExpense } from '../mock/overlayStore'
import { fieldClass, labelClass } from './styles'
import { withAmountFormatting } from '@/shared/ui/amountField'

type UiMethod = 'equal' | 'amount' | 'percent' | 'income' | 'solo'

export type SimulatedExpenseInput = Omit<SimExpense, 'id' | 'createdAt'>

interface SharedExpenseFormProps {
  /** Active members of the group (they have Moni). */
  members: readonly GroupMember[]
  meId: string
  /** Expense category templates. */
  templates: readonly CategoryTemplate[]
  /** The person's own accounts. */
  accounts: readonly Account[]
  isSubmitting: boolean
  submitError: string | null
  /** Real expense (single payer, equal or percent split among people with Moni). */
  onSubmit: (values: SharedExpenseFormValues) => void
  /** People without Moni (simulated overlay). */
  guests?: readonly Guest[]
  kind?: GroupKind
  /** My share for couples split by income (0..1). */
  incomeShare?: number
  /** Anything the database cannot store yet goes here (in-memory only). */
  onSubmitSimulated?: (expense: SimulatedExpenseInput) => void
  /** Prefill when editing. */
  initial?: LedgerExpense
  /** Prefill for a new expense started elsewhere (e.g. the new-movement sheet). */
  defaults?: Partial<{
    amount: string
    description: string
    occurredOn: string
    templateSlug: string | null
    payerAccountId: string | null
  }>
  submitLabel?: string
  onDelete?: () => void
}

const NO_PERCENTS: Readonly<Record<string, string>> = {}

function methodOptions(
  kind: GroupKind | undefined,
  canStoreByAmount: boolean,
): readonly SegmentOption<UiMethod>[] {
  // "Según ingresos" still depends on a local-only setting; "Por monto" is stored with the group's records.
  const simulatedSplits = FEATURES.groupGuestsAndSimulatedSplits
  const custom: SegmentOption<UiMethod>[] = [
    { value: 'percent', label: 'Por porcentaje' },
    ...(canStoreByAmount ? [{ value: 'amount' as const, label: 'Por monto' }] : []),
  ]
  return kind === 'pareja'
    ? [
        { value: 'equal', label: '50/50' },
        ...(simulatedSplits ? [{ value: 'income' as const, label: 'Según ingresos' }] : []),
        ...custom,
        { value: 'solo', label: 'Solo uno' },
      ]
    : [{ value: 'equal', label: 'Partes iguales' }, ...custom]
}

/** Infers how an existing expense was split so editing starts on the right mode: equal when it matches the equal rule, else exact amounts. */
function inferMethod(initial: LedgerExpense | undefined): UiMethod {
  if (!initial || initial.payers.length !== 1) return 'equal'
  const ids = initial.shares.map((s) => s.personId)
  const equal = equalShares(initial.amountCents, ids, initial.payers[0]?.personId ?? '')
  const same = initial.shares.every((s) => equal.find((e) => e.personId === s.personId)?.cents === s.cents)
  return same ? 'equal' : 'amount'
}

/** "Faltan $X" / "Te pasás $X" / done, from the difference between the total and what is assigned. */
function remainingText(diff: number, unit: (n: number) => string): string {
  if (diff === 0) return 'Listo.'
  return diff > 0 ? `Faltan ${unit(diff)}` : `Te pasás ${unit(-diff)}`
}

/** Mirrors the database: leftover cents go first to the payer, then by ascending id. */
function equalShares(total: number, ids: readonly string[], payerId: string): SimAmount[] {
  const order = [...ids].sort(
    (a, b) => Number(b === payerId) - Number(a === payerId) || (a < b ? -1 : a > b ? 1 : 0),
  )
  const shares = splitByWeights(
    total,
    order,
    order.map(() => 1),
  )
  return ids.map((id) => shares.find((s) => s.personId === id) ?? { personId: id, cents: 0 })
}

// Screens 053 / 054 / 055 / 061 / 089 / 091 / 104 / 132 / 133 — Nuevo / Editar gasto.
export function SharedExpenseForm({
  members,
  meId,
  templates,
  accounts,
  isSubmitting,
  submitError,
  onSubmit,
  guests = [],
  kind,
  incomeShare = 0.6,
  onSubmitSimulated,
  initial,
  defaults,
  submitLabel = 'Guardar gasto',
  onDelete,
}: SharedExpenseFormProps) {
  const online = useOnlineStatus()
  const myInitial = useMyInitial()
  const memberIds = useMemo(() => members.map((m) => m.userId), [members])
  const people = useMemo(
    () => [
      ...members.map((m) => ({
        id: m.userId,
        name: m.userId === meId ? 'Vos' : memberLabel(m),
        hasMoni: true,
      })),
      ...guests.map((g) => ({ id: g.id, name: g.name, hasMoni: false })),
    ],
    [members, guests, meId],
  )
  const allIds = people.map((p) => p.id)
  const couple = kind === 'pareja'

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    watch,
    formState: { errors },
  } = useForm<SharedExpenseFormInput, unknown, SharedExpenseFormValues>({
    resolver: zodResolver(sharedExpenseFormSchema),
    defaultValues: {
      amount: initial ? formatAmountInput(initial.amountCents) : (defaults?.amount ?? ''),
      description: initial?.description ?? defaults?.description ?? '',
      templateSlug: initial?.templateSlug ?? defaults?.templateSlug ?? null,
      occurredOn: initial?.occurredOn ?? defaults?.occurredOn ?? todayIso(),
      paidBy:
        initial?.payers[0]?.personId ?? (memberIds.includes(meId) ? meId : (memberIds[0] ?? '')),
      splitMethod: 'equal',
      participants: memberIds,
      percents: {},
      payerAccountId: defaults?.payerAccountId ?? null,
    },
  })

  const amountText = watch('amount')
  const paidBy = watch('paidBy')
  const percents = watch('percents') ?? NO_PERCENTS
  const templateSlug = watch('templateSlug')
  const payerAccountId = watch('payerAccountId')
  const total = parseAmountInput(amountText ?? '') ?? 0

  const [method, setMethod] = useState<UiMethod>(() => inferMethod(initial))
  const [selected, setSelected] = useState<string[]>(
    initial ? initial.shares.map((s) => s.personId) : allIds,
  )
  const [multiPayer, setMultiPayer] = useState(Boolean(initial && initial.payers.length > 1))
  const [payers, setPayers] = useState<Record<string, string>>(
    initial && initial.payers.length > 1
      ? Object.fromEntries(initial.payers.map((p) => [p.personId, formatAmountInput(p.cents)]))
      : {},
  )
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    initial && inferMethod(initial) === 'amount'
      ? Object.fromEntries(initial.shares.map((x) => [x.personId, x.cents ? formatAmountInput(x.cents) : '']))
      : {},
  )
  const [details, setDetails] = useState(false)
  const [simError, setSimError] = useState<string | null>(null)

  const realSelected = selected.filter((id) => memberIds.includes(id))
  // Keep the real form in sync with the chosen people.
  useEffect(() => {
    setValue('participants', realSelected)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.join(',')])

  const payerList: SimAmount[] = multiPayer
    ? Object.entries(payers)
        .map(([personId, text]) => ({ personId, cents: parseAmountInput(text) ?? 0 }))
        .filter((p) => p.cents > 0)
    : [{ personId: paidBy, cents: total }]
  const payersTotal = payerList.reduce((s, p) => s + p.cents, 0)
  const iPay = payerList.some((p) => p.personId === meId)

  // Only someone who paid can take the payment from their own account. A preselected account (the person's
  // default) comes back when they are the payer again, unless they already chose by hand.
  const [accountTouched, setAccountTouched] = useState(false)
  useEffect(() => {
    if (!iPay) setValue('payerAccountId', null)
    else if (!initial && !accountTouched && defaults?.payerAccountId) {
      setValue('payerAccountId', defaults.payerAccountId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iPay, setValue])

  // Create only: how much money the person has registered, and whether what they advance exceeds it.
  // Wallet balances are never shown (they are derived), so a wallet gives no hint and no warning.
  const chosenAccount = accounts.find((a) => a.id === payerAccountId)
  const myPaidCents = payerList.find((p) => p.personId === meId)?.cents ?? 0
  const balanceHint = (() => {
    if (initial) return null
    if (!chosenAccount) return `Tenés registrado ${formatArs(availableBalance(accounts))}`
    if (chosenAccount.kind === 'wallet' || isCreditCard(chosenAccount)) return null
    return `En ${chosenAccount.name} tenés ${formatArs(chosenAccount.balanceCents)}`
  })()
  const overdraft: OverdraftWarning | null =
    !initial && iPay && chosenAccount && chosenAccount.kind !== 'wallet' && !isCreditCard(chosenAccount)
      ? checkOverdraft({ balanceCents: chosenAccount.balanceCents, amountCents: myPaidCents })
      : null
  const [pendingSend, setPendingSend] = useState<(() => void) | null>(null)
  /** Runs the save, or asks first when the payment leaves the chosen account in negative (never blocks). */
  const guarded = (run: () => void) => {
    if (overdraft) setPendingSend(() => run)
    else run()
  }

  const percentPreview = useMemo(
    () =>
      previewSplit({
        method: 'percent',
        totalCents: total || null,
        payerId: paidBy,
        participantIds: selected,
        percentTexts: percents,
      }),
    [total, paidBy, selected, percents],
  )

  // Shares per person for the current method (null when not computable yet).
  const shares: SimAmount[] | null = (() => {
    if (total <= 0 || selected.length === 0) return null
    if (method === 'equal' || method === 'solo') return equalShares(total, selected, paidBy)
    if (method === 'income') {
      const ids = selected
      return splitByWeights(
        total,
        ids,
        ids.map((id) => (id === meId ? incomeShare : 1 - incomeShare) * 100),
      )
    }
    if (method === 'amount')
      return selected.map((id) => ({
        personId: id,
        cents: parseAmountInput(amounts[id] ?? '') ?? 0,
      }))
    return percentPreview.shares?.map((s) => ({ personId: s.userId, cents: s.shareCents })) ?? null
  })()
  const shareOf = (id: string) => shares?.find((s) => s.personId === id)?.cents
  const amountsSum = method === 'amount' ? (shares ?? []).reduce((s, x) => s + x.cents, 0) : 0

  const usesGuest =
    selected.some((id) => !memberIds.includes(id)) ||
    payerList.some((p) => !memberIds.includes(p.personId))
  const simulated = Boolean(onSubmitSimulated) && (multiPayer || method === 'amount' || usesGuest)

  function setPercentsEqually(ids: readonly string[]) {
    const texts = equalPercentTexts(ids.length)
    setValue('percents', Object.fromEntries(ids.map((id, i) => [id, texts[i] ?? ''])))
  }

  function toggle(id: string) {
    const next = selected.includes(id)
      ? selected.filter((x) => x !== id)
      : allIds.filter((x) => x === id || selected.includes(x))
    setSelected(next)
    if (method === 'percent') setPercentsEqually(next)
  }

  function changeMethod(next: UiMethod) {
    setMethod(next)
    setSimError(null)
    if (next === 'percent') setPercentsEqually(selected)
    if (next === 'amount') {
      // Start from the current split (whatever the previous mode computed) so each share can be tweaked by hand.
      const current = shares && shares.reduce((sum, x) => sum + x.cents, 0) === total ? shares : null
      const seed = current ?? equalShares(total, selected, paidBy)
      setAmounts(
        Object.fromEntries(seed.map((s) => [s.personId, s.cents ? formatAmountInput(s.cents) : ''])),
      )
    }
    if (next === 'solo') {
      const other = allIds.find((id) => id !== paidBy)
      setSelected(other ? [other] : [paidBy])
    }
    if (next === 'equal' || next === 'income') setSelected(allIds)
  }

  function submitSimulated() {
    setSimError(null)
    const description = getValues('description').trim()
    if (total <= 0) return setSimError('Ingresá un monto mayor a cero.')
    if (!description) return setSimError('Contá en qué se gastó.')
    if (selected.length === 0) return setSimError('Elegí al menos una persona.')
    if (multiPayer && payersTotal !== total)
      return setSimError(`Lo que pagó cada uno tiene que sumar ${formatArs(total)}.`)
    const sharesSum = shares?.reduce((s, x) => s + x.cents, 0) ?? 0
    if (!shares || sharesSum !== total)
      return setSimError(
        method === 'percent'
          ? 'Los porcentajes tienen que sumar 100.'
          : `${remainingText(total - sharesSum, formatArs)}: las partes tienen que sumar ${formatArs(total)}.`,
      )
    // A member with a zero share is intentionally excluded: only positive shares are stored.
    const stored = shares.filter((x) => x.cents > 0)
    guarded(() => onSubmitSimulated?.({
      description,
      amountCents: total,
      payers: payerList,
      shares: stored,
      occurredOn: getValues('occurredOn'),
      templateSlug: getValues('templateSlug') ?? null,
      payerAccountId: getValues('payerAccountId') ?? null,
      methodLabel:
        method === 'amount'
          ? 'por monto'
          : method === 'percent'
            ? 'por %'
            : `entre ${selected.length}`,
    }))
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (simulated) return submitSimulated()
    if (method === 'income' && realSelected.length >= 1) {
      setValue('splitMethod', 'percent')
      const pct =
        shares?.map(
          (s) => [s.personId, String(Math.round((s.cents / total) * 10000) / 100)] as const,
        ) ?? []
      const texts = equalPercentTexts(realSelected.length)
      setValue(
        'percents',
        pct.length
          ? Object.fromEntries(adjustTo100(pct))
          : Object.fromEntries(realSelected.map((id, i) => [id, texts[i] ?? ''])),
      )
    } else {
      setValue('splitMethod', method === 'percent' ? 'percent' : 'equal')
    }
    void handleSubmit((values) => guarded(() => onSubmit(values)))()
  }

  const errorText =
    simError ??
    errors.participants?.message ??
    (errors.percents as { message?: string } | undefined)?.message
  const others = people.filter((p) => selected.includes(p.id) && p.id !== paidBy)
  const payerName = people.find((p) => p.id === paidBy)?.name ?? 'Alguien'
  const guestNames = people.filter((p) => !p.hasMoni && selected.includes(p.id)).map((p) => p.name)
  // Informational only: what the split leaves pending between me and the payer.
  const moniNote = (() => {
    if (!shares || multiPayer || total <= 0) return null
    if (paidBy === meId) {
      const owedToMe = shares.filter((x) => x.personId !== meId).reduce((s, x) => s + x.cents, 0)
      const only = others.filter((o) => o.id !== meId)
      if (owedToMe <= 0 || only.length === 0) return null
      return {
        text: only.length === 1 ? `${only[0]?.name} te va a deber` : 'Te van a deber',
        cents: owedToMe,
      }
    }
    const mine = shares.find((x) => x.personId === meId)?.cents ?? 0
    return mine > 0 ? { text: `Le vas a deber a ${payerName}`, cents: mine } : null
  })()

  return (
    <form onSubmit={submit} noValidate className="flex flex-1 flex-col gap-3">
      <section className="flex flex-col gap-2.5 rounded-[26px] bg-card px-[18px] py-4">
        <Kicker as="span">Monto</Kicker>
        <AmountInput
          aria-label="Monto"
          invalid={Boolean(errors.amount)}
          data-autofocus
          scale="hero"
          className="!justify-start"
          size={Math.max(1, (amountText ?? '').length)}
          {...register('amount')}
        />
        {errors.amount && (
          <p role="alert" className="text-sm text-expense">
            {errors.amount.message}
          </p>
        )}
        {balanceHint && <p className="text-[13px] font-semibold text-text-muted">{balanceHint}</p>}
        <input
          type="text"
          aria-label="Descripción"
          placeholder="¿En qué se gastó?"
          maxLength={120}
          autoComplete="off"
          className={`h-9 w-full border-t border-line bg-transparent pt-2 text-[14px] text-ink placeholder:text-text-muted ${FOCUS_RING}`}
          {...register('description')}
        />
        {errors.description && (
          <p role="alert" className="text-sm text-expense">
            {errors.description.message}
          </p>
        )}
      </section>

      <SectionTitle
        action={
          !couple && onSubmitSimulated ? (
            <button
              type="button"
              onClick={() => setMultiPayer((v) => !v)}
              className="text-[15px] font-extrabold"
            >
              {multiPayer ? 'Uno solo' : 'Pagaron varios'}
            </button>
          ) : undefined
        }
      >
        {multiPayer ? '¿Quiénes pagaron?' : '¿Quién pagó?'}
      </SectionTitle>
      <div role="group" aria-label="Quién pagó" className="flex flex-wrap gap-2">
        {people.map((p) => {
          const active = multiPayer ? p.id in payers : paidBy === p.id
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (multiPayer) {
                  setPayers((cur) =>
                    p.id in cur
                      ? Object.fromEntries(Object.entries(cur).filter(([id]) => id !== p.id))
                      : { ...cur, [p.id]: '' },
                  )
                } else if (p.hasMoni || onSubmitSimulated) {
                  setValue('paidBy', p.id)
                }
              }}
              className={cn(
                'inline-flex min-h-11 items-center gap-1.5 rounded-full pl-1 pr-3.5 text-[14px] font-semibold',
                FOCUS_RING,
                active ? 'bg-mint text-white' : 'bg-seg-track text-[#4F6157] dark:text-text-muted',
              )}
            >
              <Avatar name={p.name} size="sm" />
              {p.name}
            </button>
          )
        })}
      </div>
      {multiPayer && Object.keys(payers).length > 0 && (
        <>
          <div className="divide-y divide-line rounded-[22px] border border-line bg-card px-4">
            {Object.keys(payers).map((id) => {
              const person = people.find((p) => p.id === id)
              return (
                <div key={id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={person?.name ?? '?'} size="sm" />
                  <span className="flex-1 text-[17px] font-extrabold">{person?.name}</span>
                  <AmountField
                    label={id === meId ? 'Pagaste' : `Pagó ${person?.name}`}
                    value={payers[id] ?? ''}
                    onChange={(v) => setPayers((cur) => ({ ...cur, [id]: v }))}
                  />
                </div>
              )
            })}
          </div>
          <SumLine
            ok={payersTotal === total}
            text={`Suman ${formatArs(payersTotal)} de ${formatArs(total)}`}
          />
        </>
      )}

      <SectionTitle>{multiPayer ? '¿Entre quiénes se divide?' : '¿Cómo se divide?'}</SectionTitle>
      {!multiPayer && (
        <SegmentedControl
          label="Cómo dividir"
          options={methodOptions(kind, Boolean(onSubmitSimulated))}
          value={method}
          onChange={changeMethod}
          variant="menta"
        />
      )}

      <fieldset>
        <legend className="sr-only">Entre quiénes</legend>
        <ul className="flex flex-col divide-y divide-line rounded-[26px] bg-card px-4 py-0.5">
          {people.map((p) => {
            const checked = selected.includes(p.id)
            const share = shareOf(p.id)
            return (
              <li key={p.id} className="flex min-h-14 items-center gap-3 py-2">
                <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(p.id)}
                    aria-label={p.name}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-full border-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-mint-ink',
                      checked ? 'border-mint bg-mint text-white' : 'border-line bg-card',
                    )}
                  >
                    {checked && <Check className="size-4" strokeWidth={3} />}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold',
                      p.id === meId ? 'bg-mint-soft text-mint-ink' : 'bg-lilac-soft text-[#4A3F96]',
                      !checked && 'opacity-50',
                    )}
                  >
                    {p.id === meId ? myInitial : initialsOf(p.name)}
                  </span>
                  <span
                    className={cn(
                      'min-w-0 truncate text-[15px] font-semibold',
                      !checked && 'text-text-muted',
                    )}
                  >
                    {p.name}
                  </span>
                  {!p.hasMoni && (
                    <span className="shrink-0 rounded-full bg-tint-gold px-2 py-0.5 text-[12px] font-semibold">
                      Sin cuenta
                    </span>
                  )}
                </label>
                {!checked ? (
                  <span className="text-[13px] text-text-muted">No participa</span>
                ) : method === 'amount' ? (
                  <AmountField
                    label={`Parte de ${p.name}`}
                    value={amounts[p.id] ?? ''}
                    onChange={(v) => setAmounts((cur) => ({ ...cur, [p.id]: v }))}
                  />
                ) : method === 'percent' ? (
                  <span className="flex items-center gap-2">
                    {share !== undefined && (
                      <AmountDisplay cents={share} className="text-[15px] font-semibold" />
                    )}
                    <span className="flex h-11 items-center rounded-[14px] border border-line bg-canvas px-3 text-[15px] font-semibold">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Porcentaje de ${p.name}`}
                        value={percents[p.id] ?? ''}
                        onChange={(event) =>
                          setValue('percents', { ...percents, [p.id]: event.target.value })
                        }
                        className="w-14 bg-transparent text-right outline-none"
                      />
                      <span aria-hidden="true" className="ml-1">
                        %
                      </span>
                    </span>
                  </span>
                ) : (
                  share !== undefined && (
                    <span className="flex items-baseline gap-3">
                      {total > 0 && (
                        <span className="text-[13px] text-text-muted">
                          {formatPercentTotal(Math.round((share / total) * 10000))}%
                        </span>
                      )}
                      <AmountDisplay cents={share} className="text-[15px] font-semibold" />
                    </span>
                  )
                )}
              </li>
            )
          })}
        </ul>
      </fieldset>

      {method === 'percent' && !multiPayer && (
        <SumLine
          ok={percentPreview.percentTotalBp === 10000}
          text={
            percentPreview.percentTotalBp === 10000
              ? 'Suman 100%. Listo.'
              : `Suman ${formatPercentTotal(percentPreview.percentTotalBp)}% de 100%. ${remainingText(
                  10000 - percentPreview.percentTotalBp,
                  (bp) => `${formatPercentTotal(bp)}%`,
                )}`
          }
        />
      )}
      {method === 'amount' && !multiPayer && (
        <SumLine
          ok={amountsSum === total && total > 0}
          text={
            total <= 0
              ? 'Ingresá el monto para repartirlo.'
              : `Suman ${formatArs(amountsSum)} de ${formatArs(total)}. ${remainingText(total - amountsSum, formatArs)}`
          }
        />
      )}
      {moniNote && (
        <div className="flex items-center gap-3 rounded-[22px] bg-lilac-soft px-3.5 py-3">
          <img
            src={mascotHappy}
            alt=""
            className="size-8 shrink-0 rounded-full border-2 border-lilac bg-card object-contain p-px"
          />
          <p className="text-[14px] text-lilac-ink dark:text-ink">
            {moniNote.text} <AmountDisplay cents={moniNote.cents} className="font-bold" />.
          </p>
        </div>
      )}
      {(method === 'income' || method === 'solo' || multiPayer || guestNames.length > 0) && shares && (
        <p className="text-[15px] leading-5 text-text-muted">
          {method === 'solo'
            ? `Es solo de ${others[0]?.name ?? payerName}: ${others[0] ? `te debe los ${formatArs(total)} completos.` : 'no se divide.'}`
            : multiPayer
              ? `Partes iguales · ${formatArs(shares[0]?.cents ?? 0)} cada uno.`
              : method === 'income'
                ? `Vos ponés ${formatArs(shareOf(meId) ?? 0)} y ${others.find((o) => o.id !== meId)?.name ?? 'tu pareja'} ${formatArs(shares.find((s) => s.personId !== meId)?.cents ?? 0)}.`
                : `Cada uno pone ${formatArs(shares[0]?.cents ?? 0)}.${others.length > 0 && paidBy === meId ? ` ${others.map((o) => o.name).join(', ')} te ${others.length > 1 ? 'pasan' : 'pasa'} ${formatArs(shares[0]?.cents ?? 0)} a vos.` : ''}`}
          {guestNames.length > 0 &&
            ` ${guestNames.join(' y ')} no ${guestNames.length > 1 ? 'tienen' : 'tiene'} cuenta, pero se cuenta${guestNames.length > 1 ? 'n' : ''}.`}
        </p>
      )}

      <button
        type="button"
        onClick={() => setDetails((v) => !v)}
        aria-expanded={details}
        className="flex items-center gap-1 self-start text-[15px] font-extrabold text-text-muted"
      >
        Fecha, categoría y cuenta
        <ChevronDown
          aria-hidden="true"
          className={cn('size-4 transition', details && 'rotate-180')}
        />
      </button>
      {details && (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className={labelClass}>Fecha</span>
            <input type="date" className={fieldClass} {...register('occurredOn')} />
          </label>
          {templates.length > 0 && (
            <fieldset>
              <legend className={cn(labelClass, 'mb-2')}>Categoría</legend>
              <div className="flex flex-wrap gap-2">
                {templates.map((t) => (
                  <CategoryChip
                    key={t.slug}
                    label={t.name}
                    icon={getCategoryIcon(t.icon)}
                    color={t.color}
                    selected={templateSlug === t.slug}
                    onClick={() =>
                      setValue('templateSlug', templateSlug === t.slug ? null : t.slug)
                    }
                  />
                ))}
              </div>
            </fieldset>
          )}
          {iPay && accounts.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Pagado desde</span>
              <select
                className={fieldClass}
                value={payerAccountId ?? ''}
                onChange={(event) => {
                  setAccountTouched(true)
                  setValue('payerAccountId', event.target.value || null)
                }}
              >
                <option value="">Sin cuenta</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <span className="px-2 text-sm leading-5 text-text-muted">
                {multiPayer
                  ? 'Descuenta de tu cuenta lo que pusiste vos; en tus gastos solo cuenta tu parte.'
                  : 'Descuenta de tu cuenta el total; en tus gastos solo cuenta tu parte.'}
              </span>
            </label>
          )}
        </div>
      )}

      {simulated && (
        <p className="rounded-[14px] bg-tint-gold px-3 py-2 text-[13px] leading-4">
          Este gasto incluye a alguien sin cuenta o una división por monto: se guarda en el grupo
          igual que los demás.
        </p>
      )}
      {initial && (
        <p className="text-[15px] leading-5 text-text-muted">
          Si cambiás algo, Moni recalcula las cuentas y avisa a quienes tienen la app.
        </p>
      )}
      {errorText && (
        <p role="alert" className="text-center text-sm text-expense">
          {errorText}
        </p>
      )}
      {submitError && (
        <p role="alert" className="text-center text-sm text-expense">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-center text-sm font-semibold text-text-muted">
          {OFFLINE_MESSAGE}
        </p>
      )}
      <div className="mt-auto flex gap-2 pt-2">
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            aria-label="Eliminar gasto"
            className="flex size-14 shrink-0 items-center justify-center rounded-full border-2 border-line bg-card text-expense"
          >
            <Trash2 aria-hidden="true" className="size-5" />
          </button>
        )}
        <button
          type="submit"
          disabled={isSubmitting || !online}
          className={cn(MINT_PILL, 'h-[54px] text-[16px] font-bold')}
        >
          {isSubmitting ? 'Guardando…' : submitLabel}
        </button>
      </div>
      {pendingSend && overdraft && chosenAccount && (
        <OverdraftSheet
          accountName={chosenAccount.name}
          warning={overdraft}
          isBusy={isSubmitting}
          onCancel={() => setPendingSend(null)}
          onContinue={() => {
            const run = pendingSend
            setPendingSend(null)
            run()
          }}
        />
      )}
    </form>
  )
}

/** Rounds percentages to 2 decimals and fixes the last one so they add up to exactly 100. */
function adjustTo100(entries: readonly (readonly [string, string])[]): [string, string][] {
  const values = entries.map(([id, v]) => [id, Math.round(Number(v) * 100)] as const)
  const sum = values.reduce((s, [, bp]) => s + bp, 0)
  return values.map(([id, bp], i) => [
    id,
    String(
      ((i === values.length - 1 ? bp + 10000 - sum : bp) / 100).toFixed(2).replace(/\.?0+$/, ''),
    ),
  ])
}

function AmountField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <span className="flex h-11 items-center rounded-[14px] border border-line bg-canvas px-3 text-[18px] font-extrabold">
      $
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={value}
        onChange={withAmountFormatting((e) => onChange(e.target.value))}
        className="w-20 bg-transparent text-right outline-none"
      />
    </span>
  )
}

function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-[15px] font-bold">{children}</h3>
      {action}
    </div>
  )
}

function SumLine({ ok, text }: { ok: boolean; text: string }) {
  return (
    <p
      aria-live="polite"
      className={cn(
        'flex items-center gap-2 rounded-[14px] px-3 py-2 text-[15px] font-extrabold',
        ok ? 'bg-tint-green text-ink' : 'bg-blush/30 text-expense',
      )}
    >
      {ok && <Check aria-hidden="true" className="size-4" strokeWidth={3} />}
      {text}
    </p>
  )
}
