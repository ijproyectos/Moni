import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/shared/ui/Toast'
import type { WalletFxChoice } from '../domain/walletFxChoice'
import { WalletFxPrompt, WalletFxPrompts } from './WalletFxPrompt'

const repo = vi.hoisted(() => ({
  listPendingWalletFxChoices: vi.fn(),
  resolveWalletFxChoice: vi.fn(),
}))
vi.mock('../api/walletFxRepository', async (original) => ({
  ...(await original<typeof import('../api/walletFxRepository')>()),
  ...repo,
}))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

const choice: WalletFxChoice = {
  id: 'ch1',
  transactionId: 'tx1',
  merchant: 'Padaria',
  currency: 'BRL',
  originalCents: 4250,
  usdCents: 850,
  rate: 1500,
  arsCents: 1_275_000,
  createdAt: '2026-12-08T15:00:00Z',
}

describe('WalletFxPrompt', () => {
  it('renders nothing without pending choices', () => {
    const { container } = render(<WalletFxPrompt choices={[]} onResolve={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the merchant, the charged amount, the pesos recorded and the USD equivalent', () => {
    render(<WalletFxPrompt choices={[choice]} onResolve={() => {}} />)
    const card = screen.getByRole('article', { name: 'Pago en Padaria' })
    expect(card).toHaveTextContent('Padaria · R$ 42,50')
    expect(card).toHaveTextContent('Lo cargué en pesos: $12.750. En dólares son US$ 8,50 (dólar tarjeta $1.500).')
  })

  it('reports each answer and disables the buttons while saving', async () => {
    const onResolve = vi.fn()
    const { rerender } = render(<WalletFxPrompt choices={[choice]} onResolve={onResolve} />)
    await userEvent.click(screen.getByRole('button', { name: 'Pasar a dólares' }))
    expect(onResolve).toHaveBeenLastCalledWith(choice, 'usd')
    await userEvent.click(screen.getByRole('button', { name: 'Dejar en pesos' }))
    expect(onResolve).toHaveBeenLastCalledWith(choice, 'pesos')
    rerender(<WalletFxPrompt choices={[choice]} onResolve={onResolve} busyId="ch1" />)
    expect(screen.getByRole('button', { name: 'Pasar a dólares' })).toBeDisabled()
  })
})

function renderContainer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <WalletFxPrompts />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('WalletFxPrompts (Inicio)', () => {
  beforeEach(() => {
    repo.listPendingWalletFxChoices.mockReset()
    repo.resolveWalletFxChoice.mockReset()
  })

  it('shows nothing when there are no pending choices', async () => {
    repo.listPendingWalletFxChoices.mockResolvedValue([])
    renderContainer()
    await waitFor(() => expect(repo.listPendingWalletFxChoices).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Pasar a dólares' })).not.toBeInTheDocument()
  })

  it('"Pasar a dólares" calls the RPC with usd and the prompt goes away', async () => {
    repo.listPendingWalletFxChoices.mockResolvedValueOnce([choice]).mockResolvedValue([])
    repo.resolveWalletFxChoice.mockResolvedValue(undefined)
    renderContainer()
    await userEvent.click(await screen.findByRole('button', { name: 'Pasar a dólares' }))
    expect(repo.resolveWalletFxChoice).toHaveBeenCalledWith('ch1', 'usd')
    await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
    expect(await screen.findByText('Listo, quedó en dólares')).toBeInTheDocument()
  })

  it('"Dejar en pesos" resolves it with pesos', async () => {
    repo.listPendingWalletFxChoices.mockResolvedValueOnce([choice]).mockResolvedValue([])
    repo.resolveWalletFxChoice.mockResolvedValue(undefined)
    renderContainer()
    await userEvent.click(await screen.findByRole('button', { name: 'Dejar en pesos' }))
    expect(repo.resolveWalletFxChoice).toHaveBeenCalledWith('ch1', 'pesos')
    await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
  })

  it('explains a movement that changed since it was recorded', async () => {
    repo.listPendingWalletFxChoices.mockResolvedValue([choice])
    repo.resolveWalletFxChoice.mockRejectedValue({ message: 'fx_movement_changed' })
    renderContainer()
    const card = await screen.findByRole('article', { name: 'Pago en Padaria' })
    await userEvent.click(within(card).getByRole('button', { name: 'Pasar a dólares' }))
    expect(await screen.findByText(/no lo pasé a dólares/)).toBeInTheDocument()
  })
})
