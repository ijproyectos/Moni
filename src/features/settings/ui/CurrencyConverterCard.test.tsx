import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/react'
import { CurrencyConverter } from './CurrencyConverterCard'
import { CurrencyConverterEntry } from './CurrencyConverterEntry'

const hooks = vi.hoisted(() => ({ calls: 0 }))
const state = vi.hoisted(() => ({
  reference: undefined as unknown,
  card: undefined as unknown,
  referenceError: false,
  loading: false,
}))
vi.mock('@/shared/lib/useExchangeRates', () => ({
  useExchangeRates: () => (hooks.calls++, { data: state.reference, isLoading: state.loading, isError: state.referenceError }),
}))
vi.mock('@/features/subscriptions/api/useDollarCardRate', () => ({
  useDollarCardRate: () => (hooks.calls++, { data: state.card, isLoading: state.loading, isError: false }),
}))

const REFERENCE = {
  rates: { ARS: 1, USD: 0.001, BRL: 0.005, GBP: 0.0008, EUR: 0.0009, CHF: 0.0011 },
  updatedAt: '2026-12-23T00:00:00.000Z',
}
const CARD = { sell: 1500, updatedAt: '2026-12-23T14:30:00-03:00' }

beforeEach(() => {
  state.reference = REFERENCE
  state.card = CARD
  state.referenceError = false
  state.loading = false
  hooks.calls = 0
})

describe('CurrencyConverter', () => {
  it('updates the result as the amount is typed (USD to pesos at the dólar tarjeta)', async () => {
    render(<CurrencyConverter />)
    await userEvent.type(screen.getByLabelText('Monto en USD'), '100')
    expect(screen.getByText('$150.000')).toBeInTheDocument()
    expect(screen.getByText(/US\$1 USD = \$1\.500,00 ARS/)).toBeInTheDocument()
    expect(screen.getByText(/Dólar tarjeta \$1\.500 · actualizado/)).toHaveTextContent('Es una estimación')
  })

  it('converts other currencies through USD (BRL)', async () => {
    render(<CurrencyConverter />)
    await userEvent.click(screen.getByRole('radio', { name: 'BRL' }))
    await userEvent.type(screen.getByLabelText('Monto en BRL'), '50')
    expect(screen.getByText('$15.000')).toBeInTheDocument()
    expect(screen.getByText(/R\$1 BRL = \$300,00 ARS/)).toBeInTheDocument()
  })

  it('swaps direction: pesos to the currency', async () => {
    render(<CurrencyConverter />)
    await userEvent.click(screen.getByRole('button', { name: /Invertir/ }))
    await userEvent.type(screen.getByLabelText('Monto en pesos'), '150000')
    expect(screen.getByText('US$100')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'USD' })).toBeInTheDocument()
    expect(screen.getByText('ARS')).toBeInTheDocument()
  })

  it('falls back to the reference rate with a visible note when there is no dólar tarjeta', async () => {
    state.card = undefined
    render(<CurrencyConverter />)
    await userEvent.type(screen.getByLabelText('Monto en USD'), '100')
    expect(screen.getByText('$100.000')).toBeInTheDocument()
    expect(screen.getByText(/Sin dólar tarjeta: usamos la cotización de referencia/)).toBeInTheDocument()
  })

  it('shows a clear message and no number when nothing is available', async () => {
    state.reference = undefined
    state.card = undefined
    render(<CurrencyConverter />)
    await userEvent.type(screen.getByLabelText('Monto en USD'), '100')
    expect(screen.getByText(/No pudimos traer la cotización/)).toBeInTheDocument()
    expect(screen.queryByText(/\$\d/)).toBeNull()
  })

  it('warns when the rates come from a failed refresh', async () => {
    state.referenceError = true
    render(<CurrencyConverter />)
    expect(screen.getByText(/Sin conexión: usamos la última cotización guardada/)).toBeInTheDocument()
  })

  it('asks for a valid amount and keeps the result region live', async () => {
    render(<CurrencyConverter />)
    expect(screen.getByText('Escribí un monto para ver cuánto es.').closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
  })

  it('the currency selector opens the full list and picks a currency', async () => {
    render(<CurrencyConverter />)
    await userEvent.click(screen.getByRole('button', { name: 'USD' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('radio', { name: /CHF/ }))
    expect(screen.getByLabelText('Monto en CHF')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'CHF' })).toBeInTheDocument()
  })
})

describe('CurrencyConverterEntry', () => {
  it('mounts nothing (no input, no rate hooks) until the card is tapped', () => {
    render(<CurrencyConverterEntry />)
    expect(screen.getByRole('button', { name: /Conversor de divisas/ })).toBeInTheDocument()
    expect(screen.queryByLabelText('Monto en USD')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(hooks.calls).toBe(0)
  })

  it('opens the converter as a screen, converts, and closes', async () => {
    render(<CurrencyConverterEntry />)
    await userEvent.click(screen.getByRole('button', { name: /Conversor de divisas/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Conversor de divisas' })
    await userEvent.type(within(dialog).getByLabelText('Monto en USD'), '10')
    expect(within(dialog).getByText('$15.000')).toBeInTheDocument()
    expect(hooks.calls).toBeGreaterThan(0)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByLabelText('Monto en USD')).toBeNull()
  })
})
