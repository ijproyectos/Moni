import { TripLinkSelect } from '@/features/trips/ui/TripLinkSelect'
import { Users } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import mascotHappy from '@/assets/mascot/expresion_feliz.svg'
import mascotMoney from '@/assets/mascot/personaje_carga-de-dinero.svg'
import { useAccounts } from '@/features/accounts/api/useAccounts'
import { useCardCommitments } from '@/features/accounts/api/useCardCommitments'
import { commitmentOf } from '@/features/accounts/domain/cardCommitments'
import { useDefaultAccountId } from '@/features/accounts/api/useDefaultAccount'
import { isCreditCard } from '@/features/accounts/domain/account'
import { checkOverdraft, type OverdraftWarning } from '@/features/accounts/domain/overdraft'
import { OverdraftSheet } from '@/features/accounts/ui/OverdraftSheet'
import { checkCreditLimit, type CreditLimitWarning } from '@/features/cards/domain/creditLimit'
import { useFreshSavings } from '@/features/goals/api/useSavings'
import {
  checkSavingsCommitted,
  type SavingsCommittedWarning,
} from '@/features/goals/domain/savings'
import { SavingsCommittedSheet } from '@/features/goals/ui/SavingsCommittedSheet'
import { CreditLimitSheet } from '@/features/cards/ui/CreditLimitSheet'
import { useCategories } from '@/features/categories/api/useCategories'
import { useDailyAllowance } from '@/features/dashboard/api/useDailyAllowance'
import { AhorroSheet } from '@/features/ahorros/ui/AhorroSheet'
import { SharedMovementForm } from '@/features/groups/ui/SharedMovementForm'
import { useDollarCardRate } from '@/features/subscriptions/api/useDollarCardRate'
import { formatAmountInput } from '@/shared/lib/amountInput'
import { formatRelativeDay } from '@/shared/lib/dates'
import { todayIso } from '@/shared/lib/month'
import { toUserMessage } from '@/shared/lib/errors'
import { BottomSheet } from '@/shared/ui/BottomSheet'
import { Skeleton } from '@/shared/ui/Skeleton'
import { SegmentedControl, type SegmentOption } from '@/shared/ui/SegmentedControl'
import { useToast } from '@/shared/ui/toastContext'
import {
  useCreateTransaction,
  useCreateTransfer,
  useUpdateTransaction,
} from '../api/useTransactions'
import type {
  EntryKind,
  Transaction,
  TransactionFormValues,
  TransferFormValues,
} from '../domain/transaction'
import { hasUsdOriginal } from '../domain/transaction'
import type { MovementPrefill, SheetMode } from './movementSheetContext'
import { ExpenseSaved, type SavedExpense } from './ExpenseSaved'
import { ShareRow } from './FormRows'
import { RenameMovementSheet } from './RenameMovementSheet'
import { TransactionForm, type TransactionDraft } from './TransactionForm'
import { TransferForm } from './TransferForm'
import { UsdChoiceSheet } from './UsdChoiceSheet'

interface MovementSheetProps {
  initialMode: SheetMode
  /** Edit mode: prefilled and the kind cannot change. */
  transaction?: Transaction
  /** Transfer tab: destination preselected (paying a credit card). */
  transferTo?: string
  /** Transfer tab: amount prefilled (e.g. the billed debt of the card). */
  transferAmountCents?: number
  /** New expense that belongs to this personal trip (opened from Viajes). */
  tripId?: string
  /** New expense / income: values the form starts with ("Repetir uno reciente"). */
  initialValues?: MovementPrefill
  /** New expense: starts with "Dividir con un grupo" on. */
  initialShared?: boolean
  onClose: () => void
}

// Screen 19: Gasto / Ingreso. Transfers open from Medios de pago with their own title.
const MODE_OPTIONS: readonly SegmentOption<SheetMode>[] = [
  { value: 'expense', label: 'Gasto' },
  { value: 'income', label: 'Ingreso' },
]

type PendingOverdraft =
  | { type: 'currency'; values: TransactionFormValues }
  | {
      type: 'limit'
      values: TransactionFormValues
      accountName: string
      warning: CreditLimitWarning
    }
  | {
      type: 'expense'
      values: TransactionFormValues
      accountName: string
      warning: OverdraftWarning
    }
  | { type: 'transfer'; values: TransferFormValues; accountName: string; warning: OverdraftWarning }
  | {
      type: 'savings'
      movement: 'expense' | 'transfer'
      values: TransactionFormValues | TransferFormValues
      warning: SavingsCommittedWarning
    }

/** "Nuevo gasto" screen (19): expense, income, transfer, or edit of an existing movement. */
export function MovementSheet({
  initialMode,
  transaction,
  transferTo,
  transferAmountCents,
  tripId,
  initialValues,
  initialShared = false,
  onClose,
}: MovementSheetProps) {
  const isEdit = Boolean(transaction)
  const [mode, setMode] = useState<SheetMode>(
    transaction ? (transaction.kind as EntryKind) : initialMode,
  )
  const [submitError, setSubmitError] = useState<string | null>(null)
  // Edit mode of an expense: the trip it belongs to ('' = none). Saved together with the other fields.
  const [tripChoice, setTripChoice] = useState(transaction?.tripId ?? '')
  // "Compartido": the expense goes to one of the person's groups instead of a plain movement.
  const [shared, setShared] = useState(initialShared && !transaction)
  const [ahorroOpen, setAhorroOpen] = useState(false)
  const [draft, setDraft] = useState<TransactionDraft | undefined>(() =>
    initialValues && !transaction
      ? {
          amount: initialValues.amountCents ? formatAmountInput(initialValues.amountCents) : '',
          note: initialValues.note ?? '',
          categoryId: initialValues.categoryId ?? '',
          accountId: initialValues.accountId ?? '',
          occurredOn: todayIso(),
        }
      : undefined,
  )
  // Screen 20: after saving a personal expense. `formKey` remounts the form for "Cargar otro".
  const [saved, setSaved] = useState<SavedExpense | null>(null)
  const [formKey, setFormKey] = useState(0)
  const [clock] = useState(() =>
    new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }),
  )
  const allowance = useDailyAllowance()
  const dailyCents = allowance.allowance.kind === 'ok' ? allowance.allowance.dailyCents : null
  const navigate = useNavigate()
  const toast = useToast()

  const accountsQuery = useAccounts({ includeArchived: isEdit })
  const cardCommitments = useCardCommitments()
  const categoriesQuery = useCategories(undefined, { includeArchived: isEdit })
  const defaultAccount = useDefaultAccountId()
  const createTransaction = useCreateTransaction()
  const updateTransaction = useUpdateTransaction()
  const createTransfer = useCreateTransfer()
  const freshSavings = useFreshSavings()
  const dollarRate = useDollarCardRate()
  // Undefined while loading; null when it failed with nothing cached (US$ is then disabled in the form).
  const usdRate = dollarRate.data?.sell ?? (dollarRate.isPending ? 'loading' : null)

  const accounts = useMemo(
    () =>
      (accountsQuery.data ?? []).filter(
        (a) => a.archivedAt === null || a.id === transaction?.accountId,
      ),
    [accountsQuery.data, transaction?.accountId],
  )
  const categories = useMemo(
    () =>
      (categoriesQuery.data ?? []).filter(
        (c) => c.kind === mode && (c.archivedAt === null || c.id === transaction?.categoryId),
      ),
    [categoriesQuery.data, mode, transaction?.categoryId],
  )

  // Any new expense can be shared; so can an existing individual one, unless it belongs to a trip or is an installment.
  const canShare = !isEdit || (!transaction?.tripId && !transaction?.installmentPlanId)
  const isLoading =
    accountsQuery.isLoading || categoriesQuery.isLoading || defaultAccount.isLoading
  const loadFailed = accountsQuery.isError || categoriesQuery.isError

  // Every way of adding a movement (+ button, Inicio, Cuentas, Actividad) opens this sheet, so the
  // overdraft warning lives here once. The ref stops a double tap from saving the movement twice.
  const [pending, setPending] = useState<PendingOverdraft | null>(null)
  const saving = useRef(false)
  // Escape or a tap outside while the warning is open only dismisses the warning, not the whole sheet.
  const pendingRef = useRef(pending)
  useEffect(() => {
    pendingRef.current = pending
  }, [pending])

  /** Fresh balances right before saving: another movement may have changed them since the sheet opened. */
  async function currentAccounts() {
    const fresh = await accountsQuery.refetch()
    return fresh.data ?? accountsQuery.data ?? []
  }

  /** Would this movement leave the account under what its savings goals reserve? (A card holds no reserves.) */
  async function savingsWarning(
    accountId: string,
    amountCents: number,
    releasedCents = 0,
  ): Promise<SavingsCommittedWarning | null> {
    const overview = await freshSavings()
    const account = overview?.accounts.find((a) => a.id === accountId)
    if (!account) return null
    return checkSavingsCommitted({
      accountName: account.name,
      balanceCents: account.balanceCents,
      reservedCents: account.reservedCents,
      amountCents,
      releasedCents,
    })
  }

  /** First step of saving: a movement typed in dollars asks whether to keep the original (never when it already has one). */
  async function saveTransaction(values: TransactionFormValues) {
    if (saving.current) return
    setSubmitError(null)
    const alreadyUsd = transaction ? hasUsdOriginal(transaction) : false
    if (values.originalAmountCents && values.fxRate && !alreadyUsd) {
      setPending({ type: 'currency', values })
      return
    }
    await checkAndSave(values)
  }

  /** The person's answer: "En pesos" drops the original so the repository never sees a half state. */
  async function chooseCurrency(values: TransactionFormValues, keepDollars: boolean) {
    setPending(null)
    if (keepDollars) {
      await checkAndSave(values)
      return
    }
    const { fxRate: _f, originalAmountCents: _o, ...rest } = values
    void _f
    void _o
    await checkAndSave({ ...rest, currency: 'ARS' })
  }

  async function checkAndSave(values: TransactionFormValues) {
    if (saving.current) return
    // Editing never asks about money: the balances are derived from recorded movements, so a correction
    // (name, category, date, amount) must only need "Guardar", whatever the account currently shows.
    if (values.kind === 'expense' && !transaction) {
      const account = (await currentAccounts()).find((a) => a.id === values.accountId)
      const released = 0
      // A credit card runs on debt, not on money in hand: buying with it never "falls short".
      if (account && isCreditCard(account)) {
        // A card runs on credit, not on money in hand: the only limit is the credit limit.
        const limitWarning = checkCreditLimit({
          limitCents: account.creditLimitCents,
          balanceCents: account.balanceCents,
          scheduledCents: commitmentOf(cardCommitments.byAccount, account.id).scheduledCents,
          amountCents: values.amount,
          releasedCents: released,
        })
        if (limitWarning) {
          setPending({ type: 'limit', values, accountName: account.name, warning: limitWarning })
          return
        }
      }
      if (account && !isCreditCard(account)) {
        const committed = await savingsWarning(account.id, values.amount, released)
        if (committed) {
          setPending({ type: 'savings', movement: 'expense', values, warning: committed })
          return
        }
      }
      const warning =
        account && !isCreditCard(account)
          ? checkOverdraft({
              balanceCents: account.balanceCents,
              amountCents: values.amount,
              releasedCents: released,
            })
          : null
      if (account && warning) {
        setPending({ type: 'expense', values, accountName: account.name, warning })
        return
      }
    }
    await commitTransaction(values)
  }

  async function commitTransaction(values: TransactionFormValues) {
    if (saving.current) return
    saving.current = true
    setSubmitError(null)
    // Today's allowance as it was before this expense: the confirmation subtracts from it.
    const dailyBefore = dailyCents
    try {
      if (transaction) {
        const { kind: _kind, ...rest } = values
        void _kind
        // Only when the person changed it: link / unlink the SAME movement (no copy, no new charge).
        const tripChanged = (tripChoice || null) !== (transaction.tripId ?? null)
        await updateTransaction.mutateAsync({
          id: transaction.id,
          values: rest,
          ...(tripChanged ? { tripId: tripChoice || null } : {}),
        })
        toast.show('Movimiento actualizado', { mascotUrl: mascotHappy })
      } else {
        // An expense opened from a trip belongs to it; it is saved like any other movement.
        const created = await createTransaction.mutateAsync(
          tripId && values.kind === 'expense' ? { ...values, tripId } : values,
        )
        if (values.kind === 'expense') {
          // Screen 20 replaces the toast for a personal expense.
          setSaved({
            transactionId: created?.id ?? null,
            installmentPlanId: created?.installmentPlanId ?? null,
            amountCents: values.amount,
            categoryName: categories.find((c) => c.id === values.categoryId)?.name ?? null,
            accountName: accounts.find((a) => a.id === values.accountId)?.name ?? null,
            occurredOn: values.occurredOn,
            dailyBeforeCents: dailyBefore,
          })
          return
        }
        toast.show('Ingreso guardado', { mascotUrl: mascotMoney })
      }
      onClose()
    } catch (e) {
      setSubmitError(toUserMessage(e))
    } finally {
      saving.current = false
      setPending(null)
    }
  }

  async function saveTransfer(values: TransferFormValues) {
    if (saving.current) return
    setSubmitError(null)
    const account = (await currentAccounts()).find((a) => a.id === values.fromAccountId)
    if (account && !isCreditCard(account)) {
      const committed = await savingsWarning(account.id, values.amount)
      if (committed) {
        setPending({ type: 'savings', movement: 'transfer', values, warning: committed })
        return
      }
    }
    const warning =
      account && !isCreditCard(account)
        ? checkOverdraft({ balanceCents: account.balanceCents, amountCents: values.amount })
        : null
    if (account && warning) {
      setPending({ type: 'transfer', values, accountName: account.name, warning })
      return
    }
    await commitTransfer(values)
  }

  async function commitTransfer(values: TransferFormValues) {
    if (saving.current) return
    saving.current = true
    setSubmitError(null)
    try {
      await createTransfer.mutateAsync(values)
      toast.show('Transferencia guardada', { mascotUrl: mascotHappy })
      onClose()
    } catch (e) {
      setSubmitError(toUserMessage(e))
    } finally {
      saving.current = false
      setPending(null)
    }
  }

  const title = isEdit
    ? 'Editar movimiento'
    : mode === 'transfer'
      ? 'Transferencia'
      : mode === 'income'
        ? 'Nuevo ingreso'
        : 'Nuevo gasto'
  const segments = isEdit
    ? MODE_OPTIONS.filter((o) => o.value === mode).map((o) => ({ ...o, disabled: true }))
    : MODE_OPTIONS
  const today = todayIso()
  const subtitle = isEdit || mode === 'transfer' ? undefined : `${formatRelativeDay(today, today)} · ${clock}`

  if (saved) {
    return (
      <BottomSheet title="Gasto registrado" variant="screen" bare onClose={onClose}>
        <ExpenseSaved
          saved={saved}
          onAnother={() => {
            setSaved(null)
            setDraft(undefined)
            setSubmitError(null)
            setFormKey((n) => n + 1)
          }}
          onHome={() => {
            onClose()
            navigate('/')
          }}
          onUndone={onClose}
        />
      </BottomSheet>
    )
  }

  // Paid from savings: amount and account are locked, so only the name can change.
  if (transaction?.funding === 'savings') {
    return <RenameMovementSheet transaction={transaction} onClose={onClose} />
  }

  // A new expense in the category "Ahorro": the person is offered to register it in Ahorros instead (it is not consumption).
  const savingCategory =
    !isEdit && mode === 'expense'
      ? (categoriesQuery.data ?? []).find((c) => c.id === draft?.categoryId && /^ahorros?$/i.test(c.name.trim()))
      : undefined

  if (ahorroOpen) {
    return (
      <AhorroSheet
        kind="deposit"
        initial={{
          amountText: draft?.amount,
          accountId: draft?.accountId || null,
          date: draft?.occurredOn || undefined,
          note: draft?.note,
        }}
        onClose={onClose}
      />
    )
  }

  // "Dividir con un grupo" is a row of the form's card; in the shared form it stands alone in its own card.
  const shareRow =
    mode === 'expense' && canShare && !isLoading && !loadFailed ? (
      <ShareRow icon={Users} checked={shared} onChange={setShared} />
    ) : null

  return (
    <BottomSheet
      title={title}
      subtitle={subtitle}
      variant="screen"
      onClose={() => (pendingRef.current ? setPending(null) : onClose())}
    >
      <div className="flex flex-1 flex-col gap-3">
        {mode !== 'transfer' && (
          <SegmentedControl
            label="Tipo de movimiento"
            variant="menta"
            options={segments}
            value={mode}
            onChange={(value) => {
              setSubmitError(null)
              setMode(value)
            }}
          />
        )}

        {shared && shareRow && (
          <div className="rounded-[26px] bg-card px-4 py-0.5">{shareRow}</div>
        )}

        {isLoading ? (
          <div role="status" aria-label="Cargando" className="flex flex-col gap-3">
            <Skeleton className="h-16" />
            <Skeleton className="h-14 rounded-full" />
            <Skeleton className="h-24" />
          </div>
        ) : loadFailed ? (
          <p role="alert" className="py-6 text-center text-text-muted">
            No pudimos cargar tus cuentas y categorías. Probá de nuevo en un rato.
          </p>
        ) : mode === 'transfer' ? (
          accounts.length < 2 ? (
            <p className="py-6 text-center text-[16px] leading-6 text-text-muted">
              Necesitás al menos dos cuentas para transferir.{' '}
              <Link to="/cuentas" onClick={onClose} className="font-semibold text-ink underline">
                Crear una cuenta
              </Link>
            </p>
          ) : (
            <TransferForm
              accounts={accounts}
              defaultToAccountId={transferTo}
              defaultAmountCents={transferAmountCents}
              isSubmitting={createTransfer.isPending}
              submitError={submitError}
              onSubmit={(values) => void saveTransfer(values)}
            />
          )
        ) : shared && mode === 'expense' && canShare ? (
          <SharedMovementForm
            draft={{
              // Editing: what the expense already has, unless the person changed it in the form before sharing.
              amount:
                draft?.amount ?? (transaction ? formatAmountInput(transaction.amountCents) : ''),
              note: draft?.note ?? transaction?.note ?? '',
              occurredOn: draft?.occurredOn ?? transaction?.occurredOn ?? '',
              accountId: draft?.accountId ?? transaction?.accountId ?? '',
              categoryName:
                (categoriesQuery.data ?? []).find(
                  (c) => c.id === (draft?.categoryId ?? transaction?.categoryId),
                )?.name ?? '',
            }}
            replaces={transaction ? { kind: 'transaction', id: transaction.id } : undefined}
            onSaved={onClose}
            onLeave={onClose}
          />
        ) : (
          <TransactionForm
            key={formKey}
            kind={mode}
            draft={draft}
            onDraftChange={setDraft}
            accounts={accounts}
            defaultAccountId={defaultAccount.defaultAccountId}
            categories={categories}
            initial={transaction}
            isSubmitting={createTransaction.isPending || updateTransaction.isPending}
            submitError={submitError}
            onSubmit={(values) => void saveTransaction(values)}
            dailyCents={dailyCents}
            usdRate={usdRate}
            extraRow={shareRow}
            onCreateCategory={() => {
              onClose()
              navigate('/categorias')
            }}
            extra={
              transaction?.kind === 'expense' && mode === 'expense' ? (
                <TripLinkSelect value={tripChoice} onChange={setTripChoice} />
              ) : savingCategory ? (
                <button
                  type="button"
                  onClick={() => setAhorroOpen(true)}
                  className="flex min-h-12 w-full items-center justify-between gap-3 rounded-[18px] bg-tint-green px-4 text-left text-[14.5px] font-extrabold"
                >
                  Registrar como ahorro
                  <span className="text-[13px] font-semibold text-text-muted">No cuenta como gasto</span>
                </button>
              ) : undefined
            }
          />
        )}
      </div>
      {pending?.type === 'currency' && (
        <UsdChoiceSheet
          usdCents={pending.values.originalAmountCents ?? 0}
          pesosCents={pending.values.amount}
          rate={pending.values.fxRate ?? 0}
          onDollars={() => void chooseCurrency(pending.values, true)}
          onPesos={() => void chooseCurrency(pending.values, false)}
          onCancel={() => setPending(null)}
        />
      )}
      {pending?.type === 'limit' && (
        <CreditLimitSheet
          cardName={pending.accountName}
          warning={pending.warning}
          isBusy={createTransaction.isPending || updateTransaction.isPending}
          onCancel={() => setPending(null)}
          onContinue={() => void commitTransaction(pending.values)}
        />
      )}
      {pending?.type === 'savings' && (
        <SavingsCommittedSheet
          warning={pending.warning}
          isBusy={
            createTransaction.isPending || updateTransaction.isPending || createTransfer.isPending
          }
          onCancel={() => setPending(null)}
          onContinue={() =>
            void (pending.movement === 'expense'
              ? commitTransaction(pending.values as TransactionFormValues)
              : commitTransfer(pending.values as TransferFormValues))
          }
        />
      )}
      {pending && (pending.type === 'expense' || pending.type === 'transfer') && (
        <OverdraftSheet
          accountName={pending.accountName}
          warning={pending.warning}
          movement={pending.type}
          isBusy={
            createTransaction.isPending || updateTransaction.isPending || createTransfer.isPending
          }
          onCancel={() => setPending(null)}
          onContinue={() =>
            void (pending.type === 'expense'
              ? commitTransaction(pending.values)
              : commitTransfer(pending.values))
          }
        />
      )}
    </BottomSheet>
  )
}
