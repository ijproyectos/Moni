import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { parseAppVersion } from '@/shared/version/compareVersions'
import { UpdateCheck } from './UpdateCheck'

const installed = parseAppVersion(__APP_VERSION__)

describe('UpdateCheck', () => {
  it('shows a loading state while checking', async () => {
    let release: (v: null) => void = () => undefined
    const fetchRemote = vi.fn(() => new Promise<null>((r) => (release = r)))
    render(<UpdateCheck fetchRemote={fetchRemote} />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar actualización' }))
    expect(screen.getByRole('button', { name: 'Buscando…' })).toBeDisabled()
    release(null)
    await screen.findByText('No pudimos verificar. Revisá tu conexión.')
  })

  it('reports up to date', async () => {
    const fetchRemote = vi.fn().mockResolvedValue(installed)
    render(<UpdateCheck fetchRemote={fetchRemote} />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar actualización' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      `Estás en la última versión (v${installed.version})`,
    )
  })

  it('offers Actualizar when a newer build exists and applies it', async () => {
    const fetchRemote = vi.fn().mockResolvedValue({ version: '99.0.0', commit: 'zzz9999' })
    const apply = vi.fn().mockResolvedValue(undefined)
    render(<UpdateCheck fetchRemote={fetchRemote} apply={apply} />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar actualización' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Hay una versión nueva (v99.0.0+zzz9999).',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1))
  })

  it('reports unknown when the remote cannot be read', async () => {
    render(<UpdateCheck fetchRemote={vi.fn().mockResolvedValue(null)} />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar actualización' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'No pudimos verificar. Revisá tu conexión.',
    )
  })
})
