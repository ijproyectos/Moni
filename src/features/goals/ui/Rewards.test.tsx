import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import type { Rewards } from '../api/rewardsRepository'
import type { AchievementsState } from '../api/useAchievements'
import type { Achievement } from '../domain/achievements'
import { earnedOn } from '../domain/earnedOn'
import { AchievementsPage } from './AchievementsPage'
import { AchievementsRow } from './AchievementsRow'
import { RewardCelebration } from './RewardCelebration'

const state = vi.hoisted(() => ({
  rewards: { isLoading: false, isError: false, data: undefined as unknown },
  achievements: {
    isLoading: false,
    isError: false,
    achievements: [] as unknown[],
  } as unknown as AchievementsState,
  markSeen: vi.fn(),
  refetch: vi.fn(),
}))
vi.mock('../api/useSavings', () => ({
  useRewards: () => ({ ...state.rewards, refetch: state.refetch }),
  useMarkRewardsSeen: () => ({ mutate: state.markSeen, isPending: false }),
}))
vi.mock('../api/useAchievements', () => ({
  useAchievements: () => ({ ...state.achievements, refetch: state.refetch }),
}))

const item = (over: Partial<Achievement> = {}): Achievement => ({
  key: 'primer-gasto',
  name: 'Primer gasto registrado',
  requirement: 'Registrá un gasto de $500 o más.',
  status: 'locked',
  ratio: null,
  progress: null,
  detail: 'Todavía no registraste ningún gasto.',
  ...over,
})
const setAchievements = (list: Achievement[], over: Partial<AchievementsState> = {}) => {
  state.achievements = { isLoading: false, isError: false, achievements: list, refetch: state.refetch, ...over }
}

const achievement = (over = {}) => ({
  id: 'a1',
  goalId: 'g1',
  goalName: 'Computadora',
  targetCents: 3_000_000_00,
  reachedAt: '2027-01-15T15:00:00Z',
  seen: true,
  ...over,
})
const set = (r: Partial<Rewards>) => {
  state.rewards = { isLoading: false, isError: false, data: { badges: [], achievements: [], ...r } }
}

beforeEach(() => {
  state.markSeen.mockReset()
  state.refetch.mockReset()
  set({})
  setAchievements([])
})

function page() {
  render(
    <MemoryRouter>
      <AchievementsPage />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

describe('Mis logros', () => {
  it('shows how many are unlocked out of the total, from the real status of each', () => {
    setAchievements([
      item({ key: 'primer-gasto', status: 'unlocked', ratio: 1 }),
      item({ key: 'racha-de-registro', name: 'Racha de 7 días', status: 'in-progress', ratio: 3 / 7, progress: '3 de 7 días' }),
      item({ key: 'primer-ahorro', name: 'Primer ahorro' }),
    ])
    page()
    expect(screen.getByText(/1 de 3/)).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Primer gasto registrado, conseguido' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Racha de 7 días, en camino' })).toHaveTextContent('3 de 7 días')
    expect(screen.getByRole('article', { name: 'Primer ahorro, bloqueado' })).toBeInTheDocument()
  })

  it('a locked achievement says exactly what is needed and shows the real situation', () => {
    setAchievements([item()])
    page()
    const card = screen.getByRole('article', { name: /bloqueado/ })
    expect(card).toHaveTextContent('Qué necesitás: Registrá un gasto de $500 o más.')
    expect(card).toHaveTextContent('Todavía no registraste ningún gasto.')
    expect(card.querySelector('[role="progressbar"]')).toBeNull()
  })

  it('an in-progress achievement shows a progress bar', () => {
    setAchievements([item({ status: 'in-progress', ratio: 0.5, progress: '1 de 2' })])
    page()
    expect(screen.getByRole('progressbar', { name: /Progreso de Primer gasto registrado/ })).toBeInTheDocument()
  })

  it('shows a loading state and an error with retry', async () => {
    setAchievements([], { isLoading: true })
    const { unmount } = render(
      <MemoryRouter>
        <AchievementsPage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('status', { name: 'Cargando logros' })).toBeInTheDocument()
    unmount()
    setAchievements([], { isError: true })
    render(
      <MemoryRouter>
        <AchievementsPage />
      </MemoryRouter>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(state.refetch).toHaveBeenCalled()
  })

  it('the day is the one lived in Argentina, not UTC', () => {
    expect(earnedOn('2027-01-16T01:30:00Z')).toBe('15 de enero de 2027')
  })
})

describe('the entry from the profile', () => {
  it('links to the achievements with the count', () => {
    setAchievements([item({ status: 'unlocked' }), item({ key: 'primer-ahorro' }), item({ key: 'meta-cumplida', status: 'unlocked' })])
    render(
      <MemoryRouter>
        <AchievementsRow />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: /Mis logros/ })
    expect(link).toHaveAttribute('href', '/logros')
    expect(link).toHaveTextContent('2 de 3')
  })

  it('shows no count while loading', () => {
    setAchievements([], { isLoading: true })
    render(
      <MemoryRouter>
        <AchievementsRow />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /Mis logros/ })).not.toHaveTextContent(/\d de \d/)
  })
})

describe('the celebration', () => {
  function celebrate() {
    render(
      <MemoryRouter initialEntries={['/metas']}>
        <Routes>
          <Route path="/metas" element={<RewardCelebration />} />
          <Route path="/logros" element={<p>pantalla de logros</p>} />
        </Routes>
      </MemoryRouter>,
    )
    return userEvent.setup()
  }

  it('shows nothing when everything was already seen', () => {
    set({ achievements: [achievement()] })
    celebrate()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('celebrates a goal that was really reached', () => {
    set({ achievements: [achievement({ seen: false })] })
    celebrate()
    expect(screen.getByRole('dialog', { name: '¡Meta cumplida!' })).toHaveTextContent(
      'Llegaste al 100% de tu meta Computadora',
    )
  })

  it('does not celebrate legacy database badges any more', () => {
    set({
      badges: [{ key: 'primera-meta', goalName: null, targetCents: null, earnedAt: '2027-01-15T15:00:00Z', seen: false }],
    })
    celebrate()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('can be closed at any moment and then it is marked as seen (it will not come back)', async () => {
    set({ achievements: [achievement({ seen: false })] })
    const user = celebrate()
    await user.click(screen.getByRole('button', { name: 'Seguir' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.markSeen).toHaveBeenCalledTimes(1)
  })

  it('closing with Escape also marks it as seen', async () => {
    set({ achievements: [achievement({ seen: false })] })
    const user = celebrate()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.markSeen).toHaveBeenCalled()
  })

  it('the last slide offers to open the achievements', async () => {
    set({ achievements: [achievement({ seen: false })] })
    const user = celebrate()
    await user.click(screen.getByRole('button', { name: 'Ver mis logros' }))
    expect(await screen.findByText('pantalla de logros')).toBeInTheDocument()
    expect(state.markSeen).toHaveBeenCalledTimes(1)
  })

  it('nothing appears while the rewards are loading or unavailable', () => {
    state.rewards = { isLoading: true, isError: false, data: undefined }
    celebrate()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
