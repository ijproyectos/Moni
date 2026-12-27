import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/shared/ui/Toast'
import type { WalletPendingPayment } from '../domain/walletPendingPayment'
import { WalletPendingPrompt, WalletPendingPrompts } from './WalletPendingPrompt'

const repo = vi.hoisted(() => ({
  listWalletPendingPayments: vi.fn(),
  resolveWalletPendingPayment: vi.fn(),
}))
vi.mock('../api/walletPendingRepository', () => repo)
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    data: [
      { id: 'a1', name: 'Efectivo' },
      { id: 'a2', name: 'Galicia' },
    ],
  }),
}))

const payment: WalletPendingPayment = {
  id: 'p1',
  amountCents: 120_000,
  merchant: 'Netflix',
  card: 'Cocos',
  receivedAt: '2026-12-08T15:00:00Z',
}
const accounts = [
  { id: 'a1', name: 'Efectivo' },
  { id: 'a2', name: 'Galicia' },
]

describe('WalletPendingPrompt', () => {
  it('renders nothing without pending payments', () => {
    const { container } = render(<WalletPendingPrompt payments={[]} accounts={accounts} onResolve={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('says what was paid, where and with which card', () => {
    render(<WalletPendingPrompt payments={[payment]} accounts={accounts} onResolve={() => {}} />)
    expect(screen.getByRole('article', { name: 'Pago pendiente en Netflix' })).toHaveTextContent(
      'Pagaste $1.200 en Netflix con Cocos y no tenés una cuenta con ese nombre.',
    )
    expect(screen.getByRole('button', { name: 'Crear cuenta «Cocos» y cargar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cargar en otra cuenta' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Descartar' })).toBeInTheDocument()
  })

  it('reports create_account and dismiss', async () => {
    const onResolve = vi.fn()
    render(<WalletPendingPrompt payments={[payment]} accounts={accounts} onResolve={onResolve} />)
    await userEvent.click(screen.getByRole('button', { name: 'Crear cuenta «Cocos» y cargar' }))
    expect(onResolve).toHaveBeenLastCalledWith(payment, { action: 'create_account' })
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    expect(onResolve).toHaveBeenLastCalledWith(payment, { action: 'dismiss' })
  })

  it('picks another account, defaulting to the first, and can go back', async () => {
    const onResolve = vi.fn()
    render(<WalletPendingPrompt payments={[payment]} accounts={accounts} onResolve={onResolve} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cargar en otra cuenta' }))
    const select = screen.getByRole('combobox', { name: 'Cuenta para el pago en Netflix' })
    expect(select).toHaveValue('a1')
    await userEvent.click(screen.getByRole('button', { name: 'Volver' }))
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cargar en otra cuenta' }))
    await userEvent.selectOptions(screen.getByRole('combobox'), 'a2')
    await userEvent.click(screen.getByRole('button', { name: 'Cargar acá' }))
    expect(onResolve).toHaveBeenCalledWith(payment, { action: 'use_account', accountId: 'a2' })
  })

  it('has no button that cannot work: no card -> no create; no accounts -> no picker', () => {
    render(<WalletPendingPrompt payments={[{ ...payment, card: null }]} accounts={[]} onResolve={() => {}} />)
    expect(screen.getByRole('article')).toHaveTextContent('Pagaste $1.200 en Netflix y no tenés una cuenta para cargarlo.')
    expect(screen.queryByRole('button', { name: /Crear cuenta/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cargar en otra cuenta' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Descartar' })).toBeInTheDocument()
  })

  it('disables the buttons while saving', () => {
    render(<WalletPendingPrompt payments={[payment]} accounts={accounts} onResolve={() => {}} busyId="p1" />)
    for (const name of ['Crear cuenta «Cocos» y cargar', 'Cargar en otra cuenta', 'Descartar']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
  })
})

function renderContainer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <WalletPendingPrompts />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { invalidate }
}

describe('WalletPendingPrompts (Inicio)', () => {
  beforeEach(() => {
    repo.listWalletPendingPayments.mockReset()
    repo.resolveWalletPendingPayment.mockReset()
  })

  it('shows nothing when there are no pending payments', async () => {
    repo.listWalletPendingPayments.mockResolvedValue([])
    renderContainer()
    await waitFor(() => expect(repo.listWalletPendingPayments).toHaveBeenCalled())
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('creates the account, refreshes balances and lists, and the card goes away', async () => {
    repo.listWalletPendingPayments.mockResolvedValueOnce([payment]).mockResolvedValue([])
    repo.resolveWalletPendingPayment.mockResolvedValue(undefined)
    const { invalidate } = renderContainer()
    await userEvent.click(await screen.findByRole('button', { name: 'Crear cuenta «Cocos» y cargar' }))
    expect(repo.resolveWalletPendingPayment).toHaveBeenCalledWith('p1', { action: 'create_account' })
    await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
    expect(await screen.findByText('Listo, creé la cuenta «Cocos» y cargué el pago')).toBeInTheDocument()
    // movements, accounts, dashboard and trips caches + the pending list
    expect(invalidate.mock.calls.length).toBeGreaterThanOrEqual(5)
  })

  it('posts on the chosen account', async () => {
    repo.listWalletPendingPayments.mockResolvedValueOnce([payment]).mockResolvedValue([])
    repo.resolveWalletPendingPayment.mockResolvedValue(undefined)
    renderContainer()
    const card = await screen.findByRole('article', { name: 'Pago pendiente en Netflix' })
    await userEvent.click(within(card).getByRole('button', { name: 'Cargar en otra cuenta' }))
    await userEvent.selectOptions(within(card).getByRole('combobox'), 'a2')
    await userEvent.click(within(card).getByRole('button', { name: 'Cargar acá' }))
    expect(repo.resolveWalletPendingPayment).toHaveBeenCalledWith('p1', { action: 'use_account', accountId: 'a2' })
    expect(await screen.findByText('Listo, cargué el pago')).toBeInTheDocument()
  })

  it('dismisses without refreshing balances', async () => {
    repo.listWalletPendingPayments.mockResolvedValueOnce([payment]).mockResolvedValue([])
    repo.resolveWalletPendingPayment.mockResolvedValue(undefined)
    const { invalidate } = renderContainer()
    await userEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    expect(repo.resolveWalletPendingPayment).toHaveBeenCalledWith('p1', { action: 'dismiss' })
    expect(await screen.findByText('Listo, descarté el pago')).toBeInTheDocument()
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1))
  })

  it('explains an error and keeps the card', async () => {
    repo.listWalletPendingPayments.mockResolvedValue([payment])
    repo.resolveWalletPendingPayment.mockRejectedValue({ message: 'no_category' })
    renderContainer()
    await userEvent.click(await screen.findByRole('button', { name: 'Crear cuenta «Cocos» y cargar' }))
    expect(await screen.findByText(/Creá una categoría de gastos/)).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Pago pendiente en Netflix' })).toBeInTheDocument()
  })
})
