import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { PlusRoute } from '@/app/PlusRoute'
import { ToastProvider } from '@/shared/ui/Toast'
import { WalletImportSettingRow } from './WalletImportSettingRow'

const plus = vi.hoisted(() => ({ value: { isPlus: true, isFree: false, isLoading: false } }))
const repo = vi.hoisted(() => ({ getWalletStatus: vi.fn(), revokeWalletToken: vi.fn() }))
vi.mock('@/features/plus/api/usePlus', () => ({ usePlus: () => plus.value }))
vi.mock('@/features/plus/ui/PlusSheet', () => ({ PlusSheet: () => null }))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../api/walletImportRepository', async (original) => ({
  ...(await original<typeof import('../api/walletImportRepository')>()),
  ...repo,
}))

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>
}

function renderWith(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/perfil/configuracion']}>
        <ToastProvider>
          {children}
          <Where />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

const PROMO = 'Pagá con Apple Pay y listo'
const NOTICE = 'Tu código sigue activo aunque ya no tengas Plus; desactivalo si no lo usás.'
const status = (enabled: boolean) => ({
  enabled,
  plus: false,
  createdAt: null,
  lastUsedAt: null,
  defaultAccountId: null,
  imported30d: 0,
})

describe('Apple Pay settings entry', () => {
  beforeEach(() => {
    Object.values(repo).forEach((m) => m.mockReset())
    repo.getWalletStatus.mockResolvedValue(status(false))
    repo.revokeWalletToken.mockResolvedValue(undefined)
  })

  it('Plus opens the Apple Pay screen (no status read needed)', async () => {
    plus.value = { isPlus: true, isFree: false, isLoading: false }
    const user = renderWith(<WalletImportSettingRow />)
    await user.click(screen.getByRole('button', { name: /Apple Pay \(Atajos de iOS\)/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('/perfil/configuracion/apple-pay')
    expect(screen.queryByRole('dialog', { name: PROMO })).toBeNull()
    expect(repo.getWalletStatus).not.toHaveBeenCalled()
  })

  it('Free without a token gets the Moni Plus promo and stays on Configuración', async () => {
    plus.value = { isPlus: false, isFree: true, isLoading: false }
    const user = renderWith(<WalletImportSettingRow />)
    await waitFor(() => expect(repo.getWalletStatus).toHaveBeenCalled())
    await user.click(screen.getByRole('button', { name: /Apple Pay \(Atajos de iOS\)/ }))
    expect(screen.getByRole('dialog', { name: PROMO })).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/perfil/configuracion')
    expect(screen.queryByRole('button', { name: 'Desactivar Apple Pay' })).toBeNull()
  })

  it('Free whose token is still active can deactivate it inline after confirming', async () => {
    plus.value = { isPlus: false, isFree: true, isLoading: false }
    repo.getWalletStatus.mockResolvedValue(status(true))
    const user = renderWith(<WalletImportSettingRow />)
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desactivar Apple Pay' }))
    expect(screen.getByText('¿Desactivar Apple Pay?')).toBeInTheDocument()
    expect(repo.revokeWalletToken).not.toHaveBeenCalled()

    repo.getWalletStatus.mockResolvedValue(status(false))
    await user.click(screen.getByRole('button', { name: 'Sí, desactivar' }))
    await waitFor(() => expect(repo.revokeWalletToken).toHaveBeenCalledTimes(1))
    // The refetch shows the token is gone: back to the regular (promo) row.
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull())
    expect(screen.queryByRole('dialog', { name: PROMO })).toBeNull()
    expect(screen.getByRole('button', { name: /Apple Pay \(Atajos de iOS\)/ })).toBeInTheDocument()
  })

  it('Free reaching the screen by URL sees the promo, never the content', () => {
    plus.value = { isPlus: false, isFree: true, isLoading: false }
    renderWith(
      <PlusRoute feature="apple_pay" fallback="/perfil/configuracion">
        <p>contenido</p>
      </PlusRoute>,
    )
    expect(screen.getByRole('dialog', { name: PROMO })).toBeInTheDocument()
    expect(screen.queryByText('contenido')).toBeNull()
  })
})
