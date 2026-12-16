import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { usePushOpenedNotice } from './usePushOpenedNotice'

const SUB = '22222222-2222-4222-8222-222222222222'
const KEY = `subinc:${SUB}:33333333-3333-4333-8333-333333333333:44444444-4444-4444-8444-444444444444`
const find = vi.hoisted(() => vi.fn())
const auth = vi.hoisted(() => ({ user: { id: 'u1' } as { id: string } | null }))
vi.mock('@/features/subscriptions/api/increaseNoticesRepository', () => ({ findIncreaseNoticeSubscription: find }))
vi.mock('../api/centerRepository', () => ({ openNoticeFromPush: vi.fn(), markCenterRead: vi.fn() }))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => auth }))

function Probe() {
  usePushOpenedNotice()
  const l = useLocation()
  return <p data-testid="loc">{l.pathname + l.search}</p>
}

function setup(url: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('tap on a subscription reminder push', () => {
  beforeEach(() => {
    find.mockReset()
    auth.user = { id: 'u1' }
  })

  it('opens the subscription the reminder is about', async () => {
    find.mockResolvedValue(SUB)
    setup(`/?aviso=${KEY}&push=1`)
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent(`/recurrentes?suscripcion=${SUB}`))
    expect(find).toHaveBeenCalledWith(KEY)
  })

  it('an event that no longer exists (or belongs to another account) lands on the generic center, with nothing about it', async () => {
    find.mockResolvedValue(null)
    setup(`/?aviso=${KEY}&push=1`)
    await waitFor(() => expect(find).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/'))
    expect(screen.getByTestId('loc').textContent).not.toContain('subinc')
  })

  it('a failed lookup also lands on the generic center', async () => {
    find.mockRejectedValue(new Error('network'))
    setup(`/?aviso=${KEY}&push=1`)
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/'))
  })

  it('signed out: nothing is looked up and no record is opened', () => {
    auth.user = null
    setup(`/?aviso=${KEY}&push=1`)
    expect(find).not.toHaveBeenCalled()
    expect(screen.getByTestId('loc').textContent).not.toContain('recurrentes')
  })

  it('an in-app visit with the same key (no push marker) does nothing', () => {
    setup(`/?aviso=${KEY}`)
    expect(find).not.toHaveBeenCalled()
  })

  it('rejects a key that is not the reminder shape', () => {
    setup('/?aviso=subinc:../../x&push=1')
    expect(find).not.toHaveBeenCalled()
  })
})
