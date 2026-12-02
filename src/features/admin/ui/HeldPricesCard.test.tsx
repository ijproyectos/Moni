import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  confirmReferencePriceHold: vi.fn(),
  rejectReferencePriceHold: vi.fn(),
}))
vi.mock('../api/adminRepository', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/adminRepository')>()),
  adminApi: api,
}))

import { AdminApiError } from '../api/adminRepository'
import type { ReferencePriceRow } from '../domain/types'
import { HeldPricesCard } from './HeldPricesCard'

const row = (over: Partial<ReferencePriceRow> = {}): ReferencePriceRow => ({
  service_id: 'netflix',
  plan: 'Premium',
  currency: 'ARS',
  monthly_amount: 19999,
  yearly_amount: null,
  source_url: 'https://help.netflix.com/es/node/24926/ar',
  checked_on: '2026-12-01',
  updated_at: '2026-12-01T12:00:00Z',
  updated_by: null,
  tax_included: false,
  origin: 'auto',
  last_checked_at: '2026-12-16T07:00:00Z',
  last_check_status: 'held',
  proposed_monthly_amount: 40000,
  proposed_yearly_amount: null,
  proposed_at: '2026-12-16T07:00:00Z',
  proposed_change_pct: 100.01,
  ...over,
})

function renderCard(rows: ReferencePriceRow[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <HeldPricesCard rows={rows} />
    </QueryClientProvider>,
  )
}

describe('HeldPricesCard', () => {
  beforeEach(() => {
    api.confirmReferencePriceHold.mockReset().mockResolvedValue({ confirmed: true })
    api.rejectReferencePriceHold.mockReset().mockResolvedValue({ rejected: true })
  })

  it('renders nothing when no change is held', () => {
    const { container } = renderCard([row({ proposed_at: null, proposed_monthly_amount: null })])
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the held change with the old and new price', () => {
    renderCard([row()])
    expect(screen.getByText('Netflix Premium: de $19.999 a $40.000 (+100,01%)')).toBeInTheDocument()
  })

  it('confirms and discards by service and plan', async () => {
    renderCard([row()])
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    await waitFor(() => expect(api.confirmReferencePriceHold).toHaveBeenCalled())
    expect(api.confirmReferencePriceHold.mock.calls[0]?.[0]).toEqual({ serviceId: 'netflix', plan: 'Premium' })
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(api.rejectReferencePriceHold).toHaveBeenCalled())
    expect(api.rejectReferencePriceHold.mock.calls[0]?.[0]).toEqual({ serviceId: 'netflix', plan: 'Premium' })
  })

  it('tells the admin when the change no longer exists', async () => {
    api.confirmReferencePriceHold.mockRejectedValue(new AdminApiError(404, 'not_found'))
    renderCard([row()])
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Ese precio ya no existe.')
  })
})
