import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { HIDDEN_AMOUNTS_STORAGE_KEY, HiddenAmountsProvider } from '@/shared/ui/HiddenAmountsProvider'
import { GroupDebtBanner } from './GroupDebtBanner'

function setup(debts: Parameters<typeof GroupDebtBanner>[0]['debts']) {
  localStorage.clear()
  return render(
    <MemoryRouter>
      <HiddenAmountsProvider>
        <GroupDebtBanner debts={debts} />
      </HiddenAmountsProvider>
    </MemoryRouter>,
  )
}

describe('GroupDebtBanner', () => {
  it('shows nothing when you owe nothing', () => {
    const { container } = setup([{ groupId: 'g1', groupName: 'Hogar', cents: 0 }])
    expect(container).toBeEmptyDOMElement()
  })

  it('one group: names it and opens its detail', () => {
    setup([{ groupId: 'g1', groupName: 'Hogar', cents: 2_352_50 }])
    const link = screen.getByRole('link')
    expect(link).toHaveAttribute('href', '/grupos/g1')
    expect(link).toHaveTextContent('Debés $2.352,50 en Hogar')
    expect(link).toHaveTextContent('Ver reparto')
  })

  it('several groups: the total and the count, opening Grupos', () => {
    setup([
      { groupId: 'g1', groupName: 'Hogar', cents: 2_000_00 },
      { groupId: 'g2', groupName: 'Viaje', cents: 500_00 },
    ])
    const link = screen.getByRole('link')
    expect(link).toHaveAttribute('href', '/grupos')
    expect(link).toHaveTextContent('Debés $2.500 en 2 grupos')
  })

  it('masks the amount when amounts are hidden', () => {
    localStorage.setItem(HIDDEN_AMOUNTS_STORAGE_KEY, '1')
    render(
      <MemoryRouter>
        <HiddenAmountsProvider>
          <GroupDebtBanner debts={[{ groupId: 'g1', groupName: 'Hogar', cents: 2_352_50 }]} />
        </HiddenAmountsProvider>
      </MemoryRouter>,
    )
    expect(screen.getByRole('link')).not.toHaveTextContent('2.352')
    expect(screen.getByRole('link')).toHaveTextContent('Debés •••• en Hogar')
    localStorage.clear()
  })
})
