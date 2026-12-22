import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { HiddenAmountsProvider } from '@/shared/ui/HiddenAmountsProvider'
import { GroupBalanceHero } from './GroupDetailBlocks'

function setup(props: Partial<Parameters<typeof GroupBalanceHero>[0]> & { myNetCents: number }) {
  const handlers = { onSettle: vi.fn(), onAddExpense: vi.fn(), onRemind: vi.fn() }
  render(
    <MemoryRouter>
      <HiddenAmountsProvider>
        <GroupBalanceHero headline={{ label: 'Le debés a Peto', otherName: 'Peto', debtorNames: [] }} {...handlers} {...props} />
      </HiddenAmountsProvider>
    </MemoryRouter>,
  )
  return handlers
}

describe('GroupBalanceHero actions', () => {
  it('when you owe: Saldar settles and Agregar gasto adds; no reminder', async () => {
    const h = setup({ myNetCents: -2_352_50 })
    await userEvent.click(screen.getByRole('button', { name: 'Saldar' }))
    await userEvent.click(screen.getByRole('button', { name: 'Agregar gasto' }))
    expect(h.onSettle).toHaveBeenCalledTimes(1)
    expect(h.onAddExpense).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Recordarle' })).toBeNull()
  })

  it('when you are owed: Recordarle reminds, Registrar pago stays reachable, no Saldar', async () => {
    const h = setup({ myNetCents: 5_000_00 })
    await userEvent.click(screen.getByRole('button', { name: 'Recordarle' }))
    await userEvent.click(screen.getByRole('button', { name: 'Registrar pago' }))
    expect(h.onRemind).toHaveBeenCalledTimes(1)
    expect(h.onSettle).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Saldar' })).toBeNull()
  })

  it('when you are owed and there is no way to remind: Saldar replaces it', () => {
    setup({ myNetCents: 5_000_00, onRemind: undefined })
    expect(screen.getByRole('button', { name: 'Saldar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Registrar pago' })).toBeNull()
  })

  it('settled: only Agregar gasto, plus the summary link when the group has one', () => {
    setup({ myNetCents: 0, summaryTo: '/grupos/g1/resumen' })
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Agregar gasto'])
    expect(screen.getByRole('link', { name: 'Resumen' })).toHaveAttribute('href', '/grupos/g1/resumen')
  })

  it('homes keep Saldar even when settled', () => {
    setup({ myNetCents: 0, canSettleAtZero: true })
    expect(screen.getByRole('button', { name: 'Saldar' })).toBeInTheDocument()
  })
})
