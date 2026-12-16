import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { ShellBottomBar } from '@/app/AppShell'
import { BottomNav } from './BottomNav'

vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/features/plus/api/usePlus', () => ({ usePlus: () => ({ isPlus: false }) }))

function renderNav(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <BottomNav />
    </MemoryRouter>,
  )
}

describe('BottomNav', () => {
  it('has Inicio, Grupos, Cuentas, Explorar and the profile avatar', () => {
    renderNav()
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' })
    const links = Array.from(nav.querySelectorAll('a'))
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['Inicio', 'Grupos', 'Cuentas', 'Explorar', 'Perfil'])
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/', '/grupos', '/cuentas', '/mas', '/perfil'])
  })

  it('every tab shows its name; only the current one is marked and emphasized', () => {
    renderNav('/grupos')
    for (const name of ['Inicio', 'Grupos', 'Cuentas', 'Explorar']) {
      expect(screen.getByRole('link', { name })).toHaveTextContent(name)
    }
    expect(screen.getByRole('link', { name: 'Grupos' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('Grupos')).toHaveClass('font-extrabold')
    expect(screen.getByRole('link', { name: 'Inicio' })).not.toHaveAttribute('aria-current')
    expect(screen.getByText('Inicio')).not.toHaveClass('font-extrabold')
  })

  it('labels never truncate or wrap, so they fit a 360px phone', () => {
    renderNav()
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' })
    for (const name of ['Inicio', 'Grupos', 'Cuentas', 'Explorar']) {
      const label = screen.getByText(name, { selector: 'span' })
      expect(label).toHaveClass('whitespace-nowrap', 'text-[11px]')
      expect(label).not.toHaveClass('truncate')
      expect(label.className).not.toMatch(/overflow|text-ellipsis/)
    }
    // Four equal tabs, none of them grows past its share.
    const tabs = Array.from(nav.querySelectorAll('a')).slice(0, 4)
    for (const tab of tabs) expect(tab).toHaveClass('flex-1', 'min-w-0')
  })

  it('Inicio is only active on the exact root', () => {
    renderNav('/grupos')
    expect(screen.getByRole('link', { name: 'Inicio' })).not.toHaveAttribute('aria-current')
  })

  it('Cuentas is active anywhere in Medios de pago', () => {
    renderNav('/cuentas')
    expect(screen.getByRole('link', { name: 'Cuentas' })).toHaveAttribute('aria-current', 'page')
  })

  it('Actividad has no tab: Inicio stays marked while you are in it', () => {
    renderNav('/actividad')
    expect(screen.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Cuentas' })).not.toHaveAttribute('aria-current')
  })

  it('has no add button: adding lives in Inicio', () => {
    renderNav()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('BottomNav: Moni Plus pill', () => {
  function renderPlus(isPlus: boolean, onCrownClick = vi.fn()) {
    render(
      <MemoryRouter>
        <BottomNav isPlus={isPlus} onCrownClick={onCrownClick} />
      </MemoryRouter>,
    )
    return onCrownClick
  }

  it('with Plus the Plus pill sits centered on the profile avatar, outside the link, and opens the benefits', async () => {
    const onClick = renderPlus(true)
    const pill = screen.getByRole('button', { name: /Moni Plus activo/ })
    expect(pill).toHaveAttribute('data-plus-pill')
    expect(pill).toHaveTextContent('PLUS')
    expect(pill.querySelector('img')).toBeNull()
    expect(pill).toHaveClass('left-1/2', '-translate-x-1/2')
    expect(pill.closest('a')).toBeNull()
    expect(pill.parentElement).toContainElement(screen.getByRole('link', { name: 'Perfil' }))
    await userEvent.click(pill)
    expect(onClick).toHaveBeenCalled()
  })

  it('Plus: light avatar and the new pill (6.5px, dark fill, light border and text), description says Moni Plus', () => {
    renderPlus(true)
    const profile = screen.getByRole('link', { name: 'Perfil' })
    expect(profile).toHaveClass('bg-plus-avatar', 'text-plus-avatar-ink')
    expect(profile).toHaveAccessibleDescription('Moni Plus')
    const pill = screen.getByText('PLUS')
    expect(pill).toHaveClass('bg-forest', 'border-plus-avatar', 'text-plus-avatar', 'text-[6.5px]', 'font-extrabold', 'whitespace-nowrap')
    expect(pill.closest('button')).toHaveClass('-bottom-[2px]')
  })

  it('free plan: the current avatar, no description and no pill', () => {
    renderPlus(false)
    const profile = screen.getByRole('link', { name: 'Perfil' })
    expect(profile).toHaveClass('bg-[#1B3A2E]')
    expect(profile).not.toHaveClass('bg-plus-avatar')
    expect(profile).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText('PLUS')).toBeNull()
  })

  it('on the free plan the avatar has no Plus pill', () => {
    renderPlus(false)
    expect(document.querySelector('[data-plus-pill]')).toBeNull()
  })
})

describe('ShellBottomBar', () => {
  function renderBar(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <input aria-label="Monto" />
        <ShellBottomBar />
      </MemoryRouter>,
    )
  }

  it('lives on the tab routes and declares itself as a bottom action', () => {
    for (const path of ['/', '/actividad', '/grupos', '/cuentas', '/mas', '/perfil']) {
      const { container, unmount } = renderBar(path)
      expect(container.querySelector('[data-bottom-action]')).not.toBeNull()
      unmount()
    }
  })

  it('is not shown on inner screens', () => {
    for (const path of ['/metas', '/grupos/nuevo']) {
      const { container, unmount } = renderBar(path)
      expect(container.querySelector('[data-bottom-action]')).toBeNull()
      unmount()
    }
  })

  it('hides while a text field has focus (keyboard open) and returns after', async () => {
    const user = userEvent.setup()
    const { container } = renderBar('/')
    expect(container.querySelector('[data-bottom-action]')).not.toBeNull()
    await user.click(screen.getByLabelText('Monto'))
    expect(container.querySelector('[data-bottom-action]')).toBeNull()
    await user.tab()
    expect(container.querySelector('[data-bottom-action]')).not.toBeNull()
  })
})
