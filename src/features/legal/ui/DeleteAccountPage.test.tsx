import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { router } from '@/app/router'
import { DeleteAccountPage, NO_CONTACT_YET } from './DeleteAccountPage'
import { PrivacyPage } from './PrivacyPage'
import { TermsPage } from './TermsPage'
import { AboutPage } from './AboutPage'

function renderAt(element: React.ReactElement) {
  const memory = createMemoryRouter([{ path: '/legal/eliminar-cuenta', element }], {
    initialEntries: ['/legal/eliminar-cuenta'],
  })
  render(<RouterProvider router={memory} />)
}

afterEach(() => vi.unstubAllEnvs())

describe('DeleteAccountPage', () => {
  it('is registered as a public route, outside the auth guard', () => {
    const top = router.routes.find((r) => r.path === '/legal/eliminar-cuenta')
    expect(top).toBeDefined()
    expect(top?.children).toBeUndefined()
  })

  it('renders the heading and the sections', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', '')
    renderAt(<DeleteAccountPage />)
    expect(
      screen.getByRole('heading', { name: 'Eliminar tu cuenta y tus datos' }),
    ).toBeInTheDocument()
    for (const name of [
      'Cómo eliminar tu cuenta desde la app',
      'Qué se elimina',
      'Qué puede quedar',
      'Si no podés entrar a la app',
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument()
    }
    expect(screen.getByText(/«Eliminar cuenta»/)).toBeInTheDocument()
  })

  it('shows the fallback line and no mailto link while no support email is configured', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', '')
    renderAt(<DeleteAccountPage />)
    expect(screen.getByText(NO_CONTACT_YET)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /@/ })).not.toBeInTheDocument()
  })

  it('shows the configured email as a mailto link and hides the fallback', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'ayuda@example.test')
    renderAt(<DeleteAccountPage />)
    const link = screen.getByRole('link', { name: 'ayuda@example.test' })
    expect(link).toHaveAttribute('href', 'mailto:ayuda@example.test')
    expect(screen.queryByText(NO_CONTACT_YET)).not.toBeInTheDocument()
  })
})

describe('links to the deletion page', () => {
  function hrefs(page: React.ReactElement) {
    const memory = createMemoryRouter([{ path: '/', element: page }])
    const { container } = render(<RouterProvider router={memory} />)
    return within(container)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
  }

  it.each([
    ['privacy', <PrivacyPage key="p" />],
    ['terms', <TermsPage key="t" />],
    ['about (legal index)', <AboutPage key="a" />],
  ])('%s links to /legal/eliminar-cuenta', (_name, page) => {
    expect(hrefs(page)).toContain('/legal/eliminar-cuenta')
  })
})
