import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeAccount } from '@/features/accounts/domain/testing'
import { argentinaTodayIso } from '@/shared/lib/month'
import { ToastProvider } from '@/shared/ui/Toast'
import { findService } from '../domain/catalog'
import type { ReferencePriceRow } from '../domain/referencePriceTable'
import type { Subscription } from '../domain/subscription'
import { SubscriptionFormSheet } from './SubscriptionFormSheet'

const rateState = vi.hoisted(() => ({
  value: { data: undefined, isError: false, fetchStatus: 'idle' } as {
    data: { sell: number; updatedAt: string } | undefined
    isError: boolean
    fetchStatus: string
  },
}))
vi.mock('../api/useDollarCardRate', () => ({ useDollarCardRate: () => rateState.value }))
const pricesState = vi.hoisted(() => ({
  value: { data: undefined } as { data: ReferencePriceRow[] | undefined },
}))
vi.mock('../api/useReferencePrices', () => ({ useReferencePrices: () => pricesState.value }))
const create = vi.hoisted(() => vi.fn().mockResolvedValue('new-id'))
const update = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const CAT_SUBS = '33333333-3333-4333-8333-333333333333'
const CAT_FOOD = '44444444-4444-4444-8444-444444444444'

const defaultState = vi.hoisted(() => ({ id: null as string | null }))
vi.mock('@/features/accounts/api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: defaultState.id, isLoading: false }),
  useSetDefaultAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    data: [
      makeAccount({ id: 'galicia', name: 'Galicia', kind: 'bank' }),
      makeAccount({ id: 'visa', name: 'Visa', kind: 'credit_card' }),
    ],
  }),
}))
vi.mock('@/features/categories/api/useCategories', () => ({
  useCategories: () => ({
    data: [
      {
        id: CAT_FOOD,
        kind: 'expense',
        name: 'Comida',
        icon: 'Utensils',
        color: '#E5533D',
        archivedAt: null,
      },
      {
        id: CAT_SUBS,
        kind: 'expense',
        name: 'Suscripciones',
        icon: 'Repeat',
        color: '#6B4FB8',
        archivedAt: null,
      },
    ],
  }),
}))
vi.mock('../api/useSubscriptions', () => ({
  useCreateSubscription: () => ({ mutateAsync: create, isPending: false }),
  useUpdateSubscription: () => ({ mutateAsync: update, isPending: false }),
}))

function renderSheet(target: Parameters<typeof SubscriptionFormSheet>[0]['target']) {
  const onClose = vi.fn()
  render(
    <ToastProvider>
      <SubscriptionFormSheet target={target} onClose={onClose} />
    </ToastProvider>,
  )
  return { onClose, user: userEvent.setup() }
}

describe('SubscriptionFormSheet', () => {
  beforeEach(() => {
    create.mockClear()
    update.mockClear()
    defaultState.id = null
    rateState.value = { data: undefined, isError: false, fetchStatus: 'idle' }
    pricesState.value = { data: undefined }
  })

  it('adds a catalog subscription in pesos with plan, frequency, date, account and category', async () => {
    const service = findService('netflix')
    if (!service) throw new Error('catalog')
    const { user, onClose } = renderSheet({ kind: 'catalog', service })
    expect(screen.getByText('Netflix')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Estándar' }))
    await user.type(screen.getByLabelText('Monto en pesos'), '18000')
    await user.selectOptions(screen.getByLabelText('Cuenta o tarjeta'), 'Visa · Tarjeta')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    const { input, requestKey } = create.mock.calls[0]?.[0] ?? {}
    expect(input).toMatchObject({
      serviceId: 'netflix',
      name: 'Netflix',
      plan: 'Estándar',
      amountCents: 18_000_00,
      currency: 'ARS',
      usdAmountCents: null,
      period: 'monthly',
      nextChargeOn: argentinaTodayIso(),
      accountId: 'visa',
      // Preselected from the kind of service: streaming → Suscripciones.
      categoryId: CAT_SUBS,
      remind: true,
    })
    expect(requestKey).toMatch(/^[0-9a-f-]{36}$/)
    expect(onClose).toHaveBeenCalled()
  })

  it('offers a weekly frequency: the price is per week and the weekday comes from the first charge date', async () => {
    const { user } = renderSheet({ kind: 'custom', name: 'Pilates' })
    await user.type(screen.getByLabelText('Monto en pesos'), '12000')
    await user.click(screen.getByRole('button', { name: 'Semanal' }))
    expect(screen.getByText('por semana')).toBeInTheDocument()
    const date = screen.getByLabelText(/Próximo cobro/)
    await user.clear(date)
    await user.type(date, '2099-03-03') // a Tuesday
    expect(screen.getByText('Todos los martes, desde esta fecha.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(create.mock.calls[0]?.[0].input).toMatchObject({ period: 'weekly', nextChargeOn: '2099-03-03', amountCents: 12_000_00 })
  })

  it('says everything is in ARS: no conversions and no taxes', () => {
    renderSheet({ kind: 'custom', name: 'Mi club' })
    expect(screen.getByText(/Moni no calcula impuestos/)).toBeInTheDocument()
  })

  it('a custom subscription asks for a name and cannot be saved without amount', async () => {
    const { user } = renderSheet({ kind: 'custom', name: '' })
    const save = screen.getByRole('button', { name: 'Guardar' })
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('Nombre de la suscripción'), 'Club de lectura')
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('Monto en pesos'), '3500')
    expect(save).toBeEnabled()
    await user.click(save)
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(create.mock.calls[0]?.[0].input).toMatchObject({
      serviceId: 'custom',
      name: 'Club de lectura',
    })
  })

  it('does not accept a charge date in the past', async () => {
    const { user } = renderSheet({ kind: 'custom', name: 'X' })
    await user.type(screen.getByLabelText('Monto en pesos'), '100')
    const date = screen.getByLabelText('Próximo cobro')
    await user.clear(date)
    await user.type(date, '2020-01-01')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  it('a double tap saves once', async () => {
    const service = findService('spotify')
    if (!service) throw new Error('catalog')
    const { user } = renderSheet({ kind: 'catalog', service })
    await user.type(screen.getByLabelText('Monto en pesos'), '6500')
    const save = screen.getByRole('button', { name: 'Guardar' })
    await user.dblClick(save)
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('editing starts from the saved values and says the changes only apply to the next charges', async () => {
    const subscription: Subscription = {
      id: 's1',
      serviceId: 'netflix',
      name: 'Netflix',
      plan: 'Premium',
      amountCents: 18_000_00,
      currency: 'ARS',
      usdAmountCents: null,
      period: 'monthly',
      nextChargeOn: '2999-01-18',
      accountId: 'galicia',
      accountName: 'Galicia',
      accountKind: 'bank',
      categoryId: CAT_SUBS,
      remind: false,
      status: 'active',
    }
    const { user } = renderSheet({ kind: 'edit', subscription })
    expect(screen.getByLabelText('Monto en pesos')).toHaveValue('18.000')
    expect(screen.getByLabelText('Próximo cobro')).toHaveValue('2999-01-18')
    expect(screen.getByText(/valen para los próximos cobros/)).toBeInTheDocument()
    const amount = screen.getByLabelText('Monto en pesos')
    await user.clear(amount)
    await user.type(amount, '20000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      id: 's1',
      input: { amountCents: 20_000_00, plan: 'Premium', remind: false, accountId: 'galicia' },
    })
  })

  describe('USD reference price', () => {
    const rate = { sell: 2000, updatedAt: '2026-10-29T18:00:00.000Z' }
    const open = (id: string) => {
      const service = findService(id)
      if (!service) throw new Error('catalog')
      return renderSheet({ kind: 'catalog', service })
    }

    it('prefills the amount with price x rate and explains it', async () => {
      rateState.value = { data: rate, isError: false, fetchStatus: 'idle' }
      const { user } = open('claude')
      await user.click(screen.getByRole('button', { name: 'Pro' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('40.000')
      expect(
        screen.getByText(/Precio de referencia, puede variar: USD 20 × \$2\.000/),
      ).toBeInTheDocument()
      expect(screen.getByText(/dólar tarjeta, 29\/10/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Anual' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('400.000')
    })

    it('stops following the plan once the person edits the amount', async () => {
      rateState.value = { data: rate, isError: false, fetchStatus: 'idle' }
      const { user } = open('github-copilot')
      await user.click(screen.getByRole('button', { name: 'Pro' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('20.000')
      const amount = screen.getByLabelText('Monto en pesos')
      await user.clear(amount)
      await user.type(amount, '25000')
      await user.click(screen.getByRole('button', { name: 'Pro+' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('25.000')
    })

    it('labels a stale cached rate', async () => {
      rateState.value = { data: rate, isError: true, fetchStatus: 'idle' }
      const { user } = open('claude')
      await user.click(screen.getByRole('button', { name: 'Pro' }))
      expect(
        screen.getByText(/Cotización del 29\/10 \(no pudimos actualizarla\)/),
      ).toBeInTheDocument()
    })

    it('suggests nothing without a rate', async () => {
      const { user } = open('claude')
      await user.click(screen.getByRole('button', { name: 'Pro' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('')
      expect(screen.queryByText(/Precio de referencia/)).not.toBeInTheDocument()
    })

    it('leaves peso-billed services and unpriced plans as they were', async () => {
      rateState.value = { data: rate, isError: false, fetchStatus: 'idle' }
      const { user } = open('netflix')
      await user.click(screen.getByRole('button', { name: 'Premium' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('')
      expect(screen.queryByText(/Precio de referencia/)).not.toBeInTheDocument()
    })
  })
  describe('owner-maintained reference prices', () => {
    const rate = { sell: 2000, updatedAt: '2026-10-29T18:00:00.000Z' }
    const row = (over: Partial<ReferencePriceRow>): ReferencePriceRow => ({
      serviceId: 'netflix',
      plan: 'Premium',
      currency: 'ARS',
      monthlyAmount: 17_999.5,
      yearlyAmount: null,
      sourceUrl: 'https://www.netflix.com/ar/',
      checkedOn: '2026-11-12',
      taxIncluded: null,
      ...over,
    })
    const open = (id: string) => {
      const service = findService(id)
      if (!service) throw new Error('catalog')
      return renderSheet({ kind: 'catalog', service })
    }

    it('prefills an ARS price as is and shows the date it was checked', async () => {
      pricesState.value = { data: [row({})] }
      const { user } = open('netflix')
      await user.click(screen.getByRole('button', { name: 'Premium' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('17.999,50')
      expect(
        screen.getByText('Precio de referencia al 12/11/2026. Podés cambiarlo.'),
      ).toBeInTheDocument()
    })

    it('shows the tax status when it is known', async () => {
      pricesState.value = {
        data: [
          row({ plan: 'Estándar', checkedOn: '2026-12-01', taxIncluded: false }),
          row({ plan: 'Premium', checkedOn: '2026-12-01', taxIncluded: true }),
        ],
      }
      const { user } = open('netflix')
      await user.click(screen.getByRole('button', { name: 'Estándar' }))
      expect(
        screen.getByText('Precio de referencia al 01/12/2026, sin impuestos. Podés cambiarlo.'),
      ).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Premium' }))
      expect(
        screen.getByText('Precio de referencia al 01/12/2026, con impuestos. Podés cambiarlo.'),
      ).toBeInTheDocument()
    })

    it('prefills a USD price from the table times the dollar rate', async () => {
      rateState.value = { data: rate, isError: false, fetchStatus: 'idle' }
      pricesState.value = {
        data: [row({ serviceId: 'claude', plan: 'Pro', currency: 'USD', monthlyAmount: 25 })],
      }
      const { user } = open('claude')
      await user.click(screen.getByRole('button', { name: 'Pro' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('50.000')
      expect(screen.getByText(/USD 25 ×/)).toBeInTheDocument()
    })

    it('falls back to the bundled price when the table has no row for the plan', async () => {
      rateState.value = { data: rate, isError: false, fetchStatus: 'idle' }
      pricesState.value = { data: [row({})] }
      const { user } = open('claude')
      await user.click(screen.getByRole('button', { name: 'Pro' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('40.000')
    })

    it('leaves a yearly amount empty when the row has no yearly price', async () => {
      pricesState.value = { data: [row({})] }
      const { user } = open('netflix')
      await user.click(screen.getByRole('button', { name: 'Premium' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('17.999,50')
      await user.click(screen.getByRole('button', { name: 'Anual' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('')
    })

    it('never overwrites what the person typed, but follows the plan before typing', async () => {
      pricesState.value = {
        data: [row({}), row({ plan: 'Estándar', monthlyAmount: 12_000, checkedOn: '2026-11-12' })],
      }
      const { user } = open('netflix')
      await user.click(screen.getByRole('button', { name: 'Estándar' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('12.000')
      await user.click(screen.getByRole('button', { name: 'Premium' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('17.999,50')
      const amount = screen.getByLabelText('Monto en pesos')
      await user.clear(amount)
      await user.type(amount, '20000')
      await user.click(screen.getByRole('button', { name: 'Estándar' }))
      expect(screen.getByLabelText('Monto en pesos')).toHaveValue('20.000')
    })
  })

  describe('dollar subscriptions', () => {
    const usdRate = { sell: 1350, updatedAt: '2026-12-01T18:00:00.000Z' }
    const usdRow = (): ReferencePriceRow => ({
      serviceId: 'claude',
      plan: 'Pro',
      currency: 'USD',
      monthlyAmount: 20,
      yearlyAmount: null,
      sourceUrl: 'https://claude.ai/pricing',
      checkedOn: '2026-12-01',
      taxIncluded: false,
    })

    it('offers pesos and dollars; dollars show the input in US$ and the peso equivalent', async () => {
      rateState.value = { data: usdRate, isError: false, fetchStatus: 'idle' }
      const { user } = renderSheet({ kind: 'custom', name: 'ChatGPT' })
      expect(screen.getByRole('button', { name: 'Pesos' })).toHaveAttribute('aria-pressed', 'true')
      await user.click(screen.getByRole('button', { name: 'Dólares' }))
      expect(screen.queryByLabelText('Monto en pesos')).not.toBeInTheDocument()
      await user.type(screen.getByLabelText('Monto en US$'), '20')
      expect(screen.getByText(/Equivale a ≈ \$27\.000 hoy \(dólar tarjeta \$1\.350/)).toBeInTheDocument()
      expect(screen.getByText(/Sin impuestos: ajustalo a lo que te cobra tu banco/)).toBeInTheDocument()
      expect(screen.queryByText(/queda fijo en pesos/)).not.toBeInTheDocument()
    })

    it('sends the currency, the US$ amount and the peso estimate', async () => {
      rateState.value = { data: usdRate, isError: false, fetchStatus: 'idle' }
      const { user } = renderSheet({ kind: 'custom', name: 'ChatGPT' })
      await user.click(screen.getByRole('button', { name: 'Dólares' }))
      await user.type(screen.getByLabelText('Monto en US$'), '20,50')
      await user.click(screen.getByRole('button', { name: 'Guardar' }))
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
      expect(create.mock.calls[0]?.[0].input).toMatchObject({
        currency: 'USD',
        usdAmountCents: 20_50,
        amountCents: 27_675_00,
      })
    })

    it('can be saved without a rate (the server converts), but says so', async () => {
      const { user } = renderSheet({ kind: 'custom', name: 'ChatGPT' })
      await user.click(screen.getByRole('button', { name: 'Dólares' }))
      await user.type(screen.getByLabelText('Monto en US$'), '20')
      expect(screen.getByText(/No pudimos traer la cotización de hoy/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled()
    })

    it('loads a USD reference price directly in dollars, without converting', async () => {
      rateState.value = { data: usdRate, isError: false, fetchStatus: 'idle' }
      pricesState.value = { data: [usdRow()] }
      const service = findService('claude')
      if (!service) throw new Error('catalog')
      const { user } = renderSheet({ kind: 'catalog', service })
      await user.click(screen.getByRole('button', { name: 'Pro' }))
      await user.click(screen.getByRole('button', { name: 'Dólares' }))
      expect(screen.getByLabelText('Monto en US$')).toHaveValue('20')
      expect(screen.getByText(/Precio de referencia, puede variar: US\$ 20 al 01\/12\/2026/)).toBeInTheDocument()
    })

    it('editing a dollar subscription starts in dollars and can switch to pesos for future charges', async () => {
      rateState.value = { data: usdRate, isError: false, fetchStatus: 'idle' }
      const subscription: Subscription = {
        id: 's9',
        serviceId: 'custom',
        name: 'ChatGPT',
        plan: null,
        amountCents: 27_000_00,
        currency: 'USD',
        usdAmountCents: 20_00,
        period: 'monthly',
        nextChargeOn: '2999-01-18',
        accountId: 'galicia',
        accountName: 'Galicia',
        accountKind: 'bank',
        categoryId: CAT_SUBS,
        remind: true,
        status: 'active',
      }
      const { user } = renderSheet({ kind: 'edit', subscription })
      expect(screen.getByLabelText('Monto en US$')).toHaveValue('20')
      expect(screen.getByText(/valen para los próximos cobros/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Pesos' }))
      await user.click(screen.getByRole('button', { name: 'Guardar' }))
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
      expect(update.mock.calls[0]?.[0].input).toMatchObject({
        currency: 'ARS',
        usdAmountCents: null,
        amountCents: 27_000_00,
      })
    })

    it('keeps the peso copy honest: pesos stay fixed', () => {
      renderSheet({ kind: 'custom', name: 'Mi club' })
      expect(screen.getByLabelText('Monto en pesos')).toBeInTheDocument()
    })
  })

  describe('default account', () => {
    it('a new subscription starts on the profile default when the form offers it', () => {
      defaultState.id = 'visa'
      renderSheet({ kind: 'custom', name: 'Mi club' })
      expect(screen.getByLabelText('Cuenta o tarjeta')).toHaveValue('visa')
    })

    it('ignores a default that is archived or not offered, keeping the first account', () => {
      defaultState.id = 'archived-account'
      renderSheet({ kind: 'custom', name: 'Mi club' })
      expect(screen.getByLabelText('Cuenta o tarjeta')).toHaveValue('galicia')
    })

    it('editing keeps the saved account whatever the default is', () => {
      defaultState.id = 'visa'
      const subscription: Subscription = {
        id: 's1',
        serviceId: 'netflix',
        name: 'Netflix',
        plan: 'Premium',
        amountCents: 18_000_00,
        currency: 'ARS',
        usdAmountCents: null,
        period: 'monthly',
        nextChargeOn: '2999-01-18',
        accountId: 'galicia',
        accountName: 'Galicia',
        accountKind: 'bank',
        categoryId: CAT_SUBS,
        remind: false,
        status: 'active',
      }
      renderSheet({ kind: 'edit', subscription })
      expect(screen.getByLabelText('Cuenta o tarjeta')).toHaveValue('galicia')
    })
  })
})
