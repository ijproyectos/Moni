import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { ToastProvider } from '@/shared/ui/Toast'
import { WalletImportPage } from './WalletImportPage'

const repo = vi.hoisted(() => ({
  getWalletStatus: vi.fn(),
  createWalletToken: vi.fn(),
  revokeWalletToken: vi.fn(),
  setWalletDefaultAccount: vi.fn(),
  listRecentWalletImports: vi.fn(),
}))
vi.mock('../api/walletImportRepository', async (original) => ({
  ...(await original<typeof import('../api/walletImportRepository')>()),
  ...repo,
}))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('@/shared/lib/env', () => ({
  envResult: { ok: true, env: { VITE_SUPABASE_URL: 'https://proj.supabase.co/', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' } },
}))
vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    data: [
      { id: 'a1', name: 'Visa Galicia', archivedAt: null },
      { id: 'a2', name: 'Vieja', archivedAt: '2026-01-01T00:00:00Z' },
      { id: 'a3', name: 'Efectivo', archivedAt: null },
    ],
  }),
}))

const TOKEN = 'mwt_SECRET_token_value'
const URL = 'https://proj.supabase.co/functions/v1/wallet-ingest'
const disabled = { enabled: false, plus: true, createdAt: null, lastUsedAt: null, defaultAccountId: null, imported30d: 0 }
const enabled = {
  enabled: true,
  plus: true,
  createdAt: '2026-12-01T15:00:00Z',
  lastUsedAt: '2026-12-07T21:30:00Z',
  defaultAccountId: 'a1',
  imported30d: 3,
}

function Where() {
  const loc = useLocation()
  return <output data-testid="where">{loc.pathname + loc.search}</output>
}

function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const tree = (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/perfil/configuracion/apple-pay']}>
        <ToastProvider>
          <Routes>
            <Route path="/perfil/configuracion/apple-pay" element={<WalletImportPage />} />
            <Route path="*" element={null} />
          </Routes>
          <Where />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(tree)
  return { user: userEvent.setup(), client, view, tree }
}

describe('WalletImportPage', () => {
  beforeEach(() => {
    Object.values(repo).forEach((m) => m.mockReset())
    repo.getWalletStatus.mockResolvedValue(disabled)
    repo.listRecentWalletImports.mockResolvedValue([])
    repo.revokeWalletToken.mockResolvedValue(undefined)
    repo.setWalletDefaultAccount.mockResolvedValue(undefined)
  })

  it('activate shows the token once with copy and the warning; it never reaches the query cache nor comes back', async () => {
    repo.createWalletToken.mockResolvedValue(TOKEN)
    repo.getWalletStatus.mockResolvedValueOnce(disabled).mockResolvedValue(enabled)
    const { user, client, view, tree } = renderPage()
    await user.click(await screen.findByRole('button', { name: 'Activar' }))

    expect(await screen.findByLabelText('Tu código')).toHaveTextContent(TOKEN)
    expect(
      screen.getByText('Guardalo en el atajo: no lo vas a volver a ver. Si lo perdés, generá uno nuevo.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copiar tu código' }))
    await expect(navigator.clipboard.readText()).resolves.toBe(TOKEN)

    // The refetch after activation shows the enabled state, but the token stays only in component memory.
    expect(await screen.findByText('Activado el')).toBeInTheDocument()
    const cached = JSON.stringify([
      client.getQueryCache().getAll().map((q) => q.state.data),
      client.getMutationCache().getAll().map((m) => m.state.data),
    ])
    expect(cached).not.toContain(TOKEN)

    // Leaving and coming back (or a refetch on a fresh screen): the token is gone for good.
    view.unmount()
    render(tree)
    expect(await screen.findByText('Activado el')).toBeInTheDocument()
    expect(screen.queryByText(TOKEN)).toBeNull()
    expect(screen.queryByLabelText('Tu código')).toBeNull()
  })

  it('«Listo, ya lo guardé» hides the token', async () => {
    repo.createWalletToken.mockResolvedValue(TOKEN)
    const { user } = renderPage()
    await user.click(await screen.findByRole('button', { name: 'Activar' }))
    await user.click(await screen.findByRole('button', { name: 'Listo, ya lo guardé' }))
    expect(screen.queryByText(TOKEN)).toBeNull()
  })

  it('shows created and last used dates when enabled', async () => {
    repo.getWalletStatus.mockResolvedValue(enabled)
    renderPage()
    expect(await screen.findByText('01/12/2026 12:00')).toBeInTheDocument()
    expect(screen.getByText('07/12/2026 18:30')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Activar' })).toBeNull()
  })

  it('rotating asks for confirmation first, then shows the new token', async () => {
    repo.getWalletStatus.mockResolvedValue(enabled)
    repo.createWalletToken.mockResolvedValue(TOKEN)
    const { user } = renderPage()
    await user.click(await screen.findByRole('button', { name: 'Generar código nuevo' }))
    expect(screen.getByText(/El código anterior deja de funcionar/)).toBeInTheDocument()
    expect(repo.createWalletToken).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(repo.createWalletToken).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Generar código nuevo' }))
    await user.click(screen.getByRole('button', { name: 'Sí, generar' }))
    expect(await screen.findByLabelText('Tu código')).toHaveTextContent(TOKEN)
    expect(repo.createWalletToken).toHaveBeenCalledTimes(1)
  })

  it('deactivating asks for confirmation and revokes', async () => {
    repo.getWalletStatus.mockResolvedValue(enabled)
    const { user } = renderPage()
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }))
    expect(screen.getByText('¿Desactivar Apple Pay?')).toBeInTheDocument()
    expect(repo.revokeWalletToken).not.toHaveBeenCalled()
    repo.getWalletStatus.mockResolvedValue(disabled)
    await user.click(screen.getByRole('button', { name: 'Sí, desactivar' }))
    await waitFor(() => expect(repo.revokeWalletToken).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('button', { name: 'Activar' })).toBeInTheDocument()
  })

  it('the account picker lists non-archived accounts and calls the RPC', async () => {
    repo.getWalletStatus.mockResolvedValue(enabled)
    const { user } = renderPage()
    const picker = await screen.findByRole('combobox', { name: /Cuenta para Apple Pay/ })
    expect(picker).toHaveValue('a1')
    const options = within(picker).getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Sin elegir', 'Visa Galicia', 'Efectivo'])
    expect(
      screen.getByText('Si el nombre de la tarjeta coincide con una de tus cuentas, uso esa; si no, esta.'),
    ).toBeInTheDocument()
    await user.selectOptions(picker, 'a3')
    await waitFor(() => expect(repo.setWalletDefaultAccount).toHaveBeenCalledWith('a3'))
    await user.selectOptions(picker, '')
    await waitFor(() => expect(repo.setWalletDefaultAccount).toHaveBeenLastCalledWith(null))
  })

  it('shows a Spanish message when the account is archived', async () => {
    repo.getWalletStatus.mockResolvedValue(enabled)
    repo.setWalletDefaultAccount.mockRejectedValue({ message: 'account_archived' })
    const { user } = renderPage()
    await user.selectOptions(await screen.findByRole('combobox', { name: /Cuenta para Apple Pay/ }), 'a3')
    expect(await screen.findByText('Esa cuenta está archivada. Elegí otra.')).toBeInTheDocument()
  })

  it('the Shortcut URL comes from VITE_SUPABASE_URL and can be copied', async () => {
    const { user } = renderPage()
    expect(await screen.findByLabelText('URL del atajo')).toHaveTextContent(URL)
    await user.click(screen.getByRole('button', { name: 'Copiar url del atajo' }))
    await expect(navigator.clipboard.readText()).resolves.toBe(URL)
  })

  it('offers the importable Shortcut as the main way to set it up', async () => {
    renderPage()
    const steps = await screen.findByRole('region', { name: 'Instalar el atajo en el iPhone' })
    expect(within(steps).getByRole('link', { name: 'Instalar atajo' })).toHaveAttribute(
      'href',
      'shortcuts://import-shortcut?url=https%3A%2F%2Fij-moni.netlify.app%2FMoni-Apple-Pay.shortcut&name=Moni%20Apple%20Pay',
    )
    expect(within(steps).getByRole('link', { name: 'descargá el archivo' })).toHaveAttribute('href', '/Moni-Apple-Pay.shortcut')
  })

  it('renders the step-by-step Shortcut instructions and the notes', async () => {
    renderPage()
    const steps = await screen.findByRole('region', { name: 'Instalar el atajo en el iPhone' })
    const text = steps.textContent ?? ''
    for (const fragment of [
      'Automatización',
      'Nueva automatización',
      'Transacción',
      'Ejecutar inmediatamente',
      'Obtener contenido de URL',
      'Método: POST',
      'x-moni-wallet-token',
      'amount = Cantidad',
      'merchant = Comercio',
      'card = Tarjeta o pase',
      'name = Nombre',
      'Obtener valor del diccionario',
      'Mostrar notificación',
      'Si el iPhone avisa un pago rechazado, Moni igual puede recibirlo: borralo desde Actividad.',
      'Los pagos con Mercado Pago no se duplican.',
    ]) {
      expect(text).toContain(fragment)
    }
    expect(within(steps).getAllByRole('listitem').length).toBeGreaterThanOrEqual(10)
  })

  it('lists recent imports with their labels and links registered ones to the movement', async () => {
    repo.getWalletStatus.mockResolvedValue(enabled)
    repo.listRecentWalletImports.mockResolvedValue([
      { id: 'w1', transactionId: 't1', cents: 150000, merchant: 'Café Martínez', card: 'Visa', outcome: 'posted', reason: null, receivedAt: '2026-12-07T21:30:00Z' },
      { id: 'w2', transactionId: null, cents: 2000, merchant: 'Kiosco', card: null, outcome: 'duplicate', reason: null, receivedAt: '2026-12-06T10:00:00Z' },
      { id: 'w3', transactionId: null, cents: 5000, merchant: 'Rappi', card: null, outcome: 'skipped_mp', reason: null, receivedAt: '2026-12-05T10:00:00Z' },
      { id: 'w4', transactionId: null, cents: null, merchant: null, card: null, outcome: 'rejected', reason: 'importe inválido', receivedAt: '2026-12-04T10:00:00Z' },
      { id: 'w5', transactionId: 't5', cents: 3000, merchant: 'Coto', card: 'Mercado Pago', outcome: 'skipped_mp', reason: 'mp_card', receivedAt: '2026-12-03T10:00:00Z' },
    ])
    const { user } = renderPage()
    const list = await screen.findByRole('region', { name: 'Últimos pagos recibidos' })
    expect(await within(list).findByText('Registrado')).toBeInTheDocument()
    expect(within(list).getByText('Repetido')).toBeInTheDocument()
    expect(within(list).getByText('Ya estaba por Mercado Pago')).toBeInTheDocument()
    expect(within(list).getByText('Rechazado: importe inválido')).toBeInTheDocument()
    expect(within(list).getByText('Lo trae Mercado Pago')).toBeInTheDocument()
    expect(within(list).getByText('$1.500')).toBeInTheDocument()
    expect(within(list).getAllByRole('link')).toHaveLength(1)
    await user.click(within(list).getByRole('link', { name: /Café Martínez/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('/actividad?mov=t1')
  })

  it('a lapsed Plus with an active token only gets the way to revoke it', async () => {
    repo.getWalletStatus.mockResolvedValue({ ...enabled, plus: false })
    const { user } = renderPage()
    expect(
      await screen.findByText('Tu código sigue activo aunque ya no tengas Plus; desactivalo si no lo usás.'),
    ).toBeInTheDocument()
    for (const hidden of ['Generar código nuevo', 'Activar']) {
      expect(screen.queryByRole('button', { name: hidden })).toBeNull()
    }
    expect(screen.queryByRole('combobox', { name: /Cuenta para Apple Pay/ })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Instalar el atajo en el iPhone' })).toBeNull()
    expect(repo.listRecentWalletImports).not.toHaveBeenCalled()

    repo.getWalletStatus.mockResolvedValue({ ...disabled, plus: false })
    await user.click(screen.getByRole('button', { name: 'Desactivar' }))
    await user.click(screen.getByRole('button', { name: 'Sí, desactivar' }))
    await waitFor(() => expect(repo.revokeWalletToken).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Importar pagos de Apple Pay es parte de Moni Plus.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Desactivar' })).toBeNull()
  })

  it('does not ask for recent imports while it is not enabled', async () => {
    renderPage()
    await screen.findByRole('button', { name: 'Activar' })
    expect(repo.listRecentWalletImports).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Últimos pagos recibidos' })).toBeNull()
  })
})
