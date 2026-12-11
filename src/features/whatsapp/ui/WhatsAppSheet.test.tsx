import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WhatsAppSheet } from './WhatsAppSheet'
import { whatsappConsentKey } from '../domain/whatsappConsent'

const repo = vi.hoisted(() => ({
  getWhatsAppStatus: vi.fn(),
  requestWhatsAppLinkCode: vi.fn(),
  unlinkWhatsApp: vi.fn(),
}))
vi.mock('../api/whatsappRepository', () => repo)
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

function renderSheet() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <WhatsAppSheet onClose={() => undefined} />
    </QueryClientProvider>,
  )
}

describe('WhatsAppSheet', () => {
  beforeEach(() => {
    localStorage.clear()
    Object.values(repo).forEach((fn) => fn.mockReset())
    repo.getWhatsAppStatus.mockResolvedValue({ linked: false, phoneLast4: null, linkedAt: null })
  })
  afterEach(() => vi.unstubAllEnvs())

  it('shows "Próximamente" and no code button when the number is not configured', async () => {
    vi.stubEnv('VITE_WHATSAPP_NUMBER', '')
    renderSheet()
    expect(await screen.findByText(/Próximamente/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generar código' })).toBeNull()
  })

  it('asks for the consent first, then the steps and the code with a countdown', async () => {
    vi.stubEnv('VITE_WHATSAPP_NUMBER', '5491155556666')
    repo.requestWhatsAppLinkCode.mockResolvedValue({ code: 'ABCD2345', expiresAt: new Date(Date.now() + 600_000).toISOString() })
    const user = userEvent.setup()
    renderSheet()
    const accept = await screen.findByRole('button', { name: 'Acepto y continuar' })
    expect(accept).toBeDisabled()
    await user.click(screen.getByRole('checkbox'))
    await user.click(accept)
    expect(localStorage.getItem(whatsappConsentKey('u1'))).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Generar código' }))
    expect(await screen.findByLabelText('Tu código')).toHaveTextContent('ABCD2345')
    expect(screen.getByRole('timer')).toHaveTextContent(/Vence en \d+:\d\d/)
  })

  it('shows the masked number when linked and unlinks after the confirmation', async () => {
    vi.stubEnv('VITE_WHATSAPP_NUMBER', '5491155556666')
    repo.getWhatsAppStatus.mockResolvedValue({ linked: true, phoneLast4: '1234', linkedAt: null })
    repo.unlinkWhatsApp.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderSheet()
    expect(await screen.findByText('Vinculado ••••1234')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desvincular' }))
    expect(repo.unlinkWhatsApp).not.toHaveBeenCalled()
    const buttons = screen.getAllByRole('button', { name: 'Desvincular' })
    await user.click(buttons.slice(-1)[0] as HTMLElement)
    expect(repo.unlinkWhatsApp).toHaveBeenCalledTimes(1)
  })
})
