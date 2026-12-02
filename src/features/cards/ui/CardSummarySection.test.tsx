import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CardOverview } from '../domain/overview'
import { CardSummarySection } from './CardSummarySection'

const overview: CardOverview = {
  accountId: 'c1',
  configured: true,
  creditLimitCents: 500_000_00,
  closingDay: 15,
  dueDay: 25,
  billedCents: 10_000_00,
  openCents: 30_000_00,
  futureCents: 50_000_00,
  debtTotalCents: 90_000_00,
  inFavorCents: 0,
  availableCents: 410_000_00,
  scheduledTotalCents: 0,
  scheduledDueTotalCents: 0,
  scheduledDueCount: 0,
  scheduledByStatement: [],
  nextClosingOn: '2026-11-15',
  nextDueOn: '2026-11-25',
  statements: [
    {
      closingOn: '2026-10-15',
      dueOn: '2026-10-25',
      isStatement: true,
      chargedCents: 30_000_00,
      paidCents: 20_000_00,
      remainingCents: 10_000_00,
      status: 'billed',
    },
    {
      closingOn: '2026-11-15',
      dueOn: '2026-11-25',
      isStatement: true,
      chargedCents: 30_000_00,
      paidCents: 0,
      remainingCents: 30_000_00,
      status: 'open',
    },
    {
      closingOn: '2026-12-15',
      dueOn: '2026-12-25',
      isStatement: true,
      chargedCents: 10_000_00,
      paidCents: 0,
      remainingCents: 10_000_00,
      status: 'future',
    },
  ],
}
const state = vi.hoisted(() => ({
  value: {} as { data?: unknown; isLoading?: boolean; isError?: boolean },
}))

vi.mock('../api/useCards', () => ({
  useCardOverview: () => state.value,
  useStatementItems: () => ({ data: [], isLoading: false, isError: false }),
  useUnstatementedItems: () => ({ data: [], isLoading: false, isError: false }),
}))

describe('CardSummarySection', () => {
  beforeEach(() => {
    state.value = { data: overview }
  })

  it('tells billed debt, to-be-billed, future installments, total and available apart', () => {
    render(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
    const figure = (label: string) => screen.getByText(label).closest('div') as HTMLElement
    expect(figure('Deuda facturada')).toHaveTextContent('$10.000')
    expect(figure('Por facturar')).toHaveTextContent('$30.000')
    expect(figure('Cuotas futuras')).toHaveTextContent('$50.000')
    expect(figure('Deuda total')).toHaveTextContent('$90.000')
    expect(figure('Disponible')).toHaveTextContent('$410.000')
  })

  it('shows no scheduled rows and the old available hint when nothing is waiting', () => {
    render(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
    expect(screen.queryByText('Cuotas por confirmar')).toBeNull()
    expect(screen.getByText(/menos toda la deuda/)).toBeInTheDocument()
  })

  it('tells installments to confirm apart from the confirmed debt, and says they reduce what is available', () => {
    state.value = {
      data: {
        ...overview,
        availableCents: 330_000_00,
        scheduledTotalCents: 80_000_00,
        scheduledDueTotalCents: 20_000_00,
        scheduledDueCount: 2,
        scheduledByStatement: [
          { closingOn: '2026-11-15', amountCents: 20_000_00, count: 2, due: true },
          { closingOn: '2026-12-15', amountCents: 60_000_00, count: 6, due: false },
        ],
      },
    }
    render(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
    const figure = (label: string) => screen.getByText(label).closest('div') as HTMLElement
    expect(figure('Deuda total')).toHaveTextContent('$90.000')
    expect(figure('Deuda total')).toHaveTextContent('Solo lo confirmado')
    expect(figure('Cuotas por confirmar')).toHaveTextContent('$20.000')
    expect(figure('Cuotas por confirmar')).toHaveTextContent('2 cuotas con el resumen cerrado')
    expect(figure('Cuotas programadas')).toHaveTextContent('$60.000')
    expect(figure('Disponible')).toHaveTextContent('$330.000')
    expect(figure('Disponible')).toHaveTextContent('menos la deuda y las cuotas por confirmar')
    const list = screen.getByRole('list', { name: 'Cuotas por confirmar por resumen' })
    expect(list).toHaveTextContent('2 cuotas por confirmar · ya se pueden confirmar')
    expect(list).toHaveTextContent('6 cuotas por confirmar · programadas')
    expect(screen.getByText(/todavía no son parte de tu deuda ni de tu gasto/)).toBeInTheDocument()
  })

  it('lists the statements with partial payments', () => {
    render(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
    const list = screen.getByRole('list', { name: 'Resúmenes' })
    expect(list).toHaveTextContent('Pagaste $20.000 · falta $10.000')
    expect(list).toHaveTextContent('Facturado')
    expect(list).toHaveTextContent('En curso')
    expect(list).toHaveTextContent('Cuotas futuras')
  })

  it('offers to pay what is billed, prefilled', async () => {
    const onPay = vi.fn()
    render(<CardSummarySection accountId="c1" onPay={onPay} />)
    await userEvent.setup().click(screen.getByRole('button', { name: /Pagar lo facturado/ }))
    expect(onPay).toHaveBeenCalledWith(10_000_00)
  })

  it('shows a negative available in red when over the limit and "—" without limit', () => {
    state.value = { data: { ...overview, availableCents: -5_000_00 } }
    const { rerender } = render(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
    expect(screen.getByText('-$5.000')).toHaveClass('text-expense')
    state.value = { data: { ...overview, creditLimitCents: null, availableCents: null } }
    rerender(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
    expect(screen.getByText('Cargá un límite para verlo')).toBeInTheDocument()
  })

  it('degrades quietly when the summary cannot be loaded', () => {
    state.value = { isError: true }
    render(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos cargar el resumen')
  })

  describe('card without closing day', () => {
    const loose: CardOverview = {
      ...overview,
      configured: false,
      closingDay: null,
      dueDay: null,
      nextClosingOn: null,
      nextDueOn: null,
      billedCents: 0,
      openCents: 0,
      futureCents: 0,
      debtTotalCents: 35_000_00,
      statements: [
        ['2026-11-03', 20_000_00],
        ['2026-11-08', 15_000_00],
      ].map(([closingOn, chargedCents]) => ({
        closingOn: closingOn as string,
        dueOn: null,
        isStatement: false,
        chargedCents: chargedCents as number,
        paidCents: 0,
        remainingCents: chargedCents as number,
        status: 'open' as const,
      })),
    }

    it('never titles a day as a statement and groups the purchases under one honest row', () => {
      state.value = { data: loose }
      render(<CardSummarySection accountId="c1" onPay={vi.fn()} onEditCard={vi.fn()} />)
      expect(screen.queryByText(/Resumen del/)).toBeNull()
      expect(screen.queryByRole('list', { name: 'Resúmenes' })).toBeNull()
      const group = screen.getByRole('button', { name: /Consumos sin resumen/ })
      expect(group).toHaveTextContent('$35.000')
      expect(group).toHaveTextContent('De 2 días')
    })

    it('puts the closing-day hint on top with the action to load it', async () => {
      state.value = { data: loose }
      const onEditCard = vi.fn()
      render(<CardSummarySection accountId="c1" onPay={vi.fn()} onEditCard={onEditCard} />)
      expect(screen.getByText(/Cargá el día de cierre y de vencimiento/)).toBeInTheDocument()
      await userEvent.setup().click(screen.getByRole('button', { name: 'Cargarlo ahora' }))
      expect(onEditCard).toHaveBeenCalled()
    })

    it('keeps the debt figures as recorded', () => {
      state.value = { data: loose }
      render(<CardSummarySection accountId="c1" onPay={vi.fn()} />)
      expect(screen.getByText('Deuda total').closest('div')).toHaveTextContent('$35.000')
    })
  })

  it('with a closing day it shows statements and no loose group or hint', () => {
    render(<CardSummarySection accountId="c1" onPay={vi.fn()} onEditCard={vi.fn()} />)
    expect(screen.getAllByText(/^Resumen del /)).toHaveLength(3)
    expect(screen.queryByText('Consumos sin resumen')).toBeNull()
    expect(screen.queryByText(/Cargá el día de cierre/)).toBeNull()
  })
})
