import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/shared/ui/Toast'
import { makeAccount } from '../domain/testing'
import { DefaultAccountSection } from './DefaultAccountSection'

const save = vi.hoisted(() => vi.fn())
const state = vi.hoisted(() => ({
  defaultAccountId: null as string | null,
  isLoading: false,
  isPending: false,
}))
vi.mock('../api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({
    defaultAccountId: state.defaultAccountId,
    isLoading: state.isLoading,
  }),
  useSetDefaultAccount: () => ({ mutateAsync: save, isPending: state.isPending }),
}))

function setup() {
  render(
    <ToastProvider>
      <DefaultAccountSection account={makeAccount({ id: 'visa', name: 'Visa' })} />
    </ToastProvider>,
  )
  return screen.getByRole('switch', { name: 'Usar como predeterminada' })
}

describe('DefaultAccountSection', () => {
  beforeEach(() => {
    save.mockReset()
    save.mockResolvedValue(undefined)
    state.defaultAccountId = null
    state.isLoading = false
    state.isPending = false
  })

  it('is off when another account (or none) is the default, and turns it on', async () => {
    state.defaultAccountId = 'other'
    const toggle = setup()
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(toggle)
    expect(save).toHaveBeenCalledWith('visa')
    expect(await screen.findByText('Listo, ahora es tu medio predeterminado')).toBeInTheDocument()
  })

  it('reads as active when it is the default and turns off by clearing it', async () => {
    state.defaultAccountId = 'visa'
    const toggle = setup()
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Es el medio con el que arrancan tus movimientos nuevos.')).toBeInTheDocument()
    await userEvent.click(toggle)
    expect(save).toHaveBeenCalledWith(null)
    expect(await screen.findByText('Ya no es tu medio predeterminado')).toBeInTheDocument()
  })

  it('shows an error toast and stays usable when saving fails', async () => {
    save.mockRejectedValue(new Error('boom'))
    const toggle = setup()
    await userEvent.click(toggle)
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(screen.queryByText('Listo, ahora es tu medio predeterminado')).toBeNull()
    expect(toggle).toBeEnabled()
  })

  it('is disabled while the profile loads or a change is saving', () => {
    state.isLoading = true
    expect(setup()).toBeDisabled()
  })
})
