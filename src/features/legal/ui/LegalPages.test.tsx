import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { PrivacyPage } from './PrivacyPage'
import { TermsPage } from './TermsPage'

function renderPage(page: React.ReactElement) {
  render(<MemoryRouter>{page}</MemoryRouter>)
}

describe('legal pages: subscriptions', () => {
  it('privacy names Google Play Billing, RevenueCat and Mercado Pago for Plus', () => {
    renderPage(<PrivacyPage />)
    expect(screen.getByRole('heading', { name: 'Suscripción a Moni Plus' })).toBeInTheDocument()
    expect(screen.getByText(/Google Play Billing/)).toBeInTheDocument()
    expect(screen.getByText(/RevenueCat/)).toBeInTheDocument()
  })

  it('terms explain renewal, cancellation from Google Play and access until the end of the period', () => {
    renderPage(<TermsPage />)
    expect(screen.getByRole('heading', { name: 'Suscripción a Moni Plus' })).toBeInTheDocument()
    expect(screen.getByText(/se renueva\s+automáticamente/)).toBeInTheDocument()
    expect(screen.getByText(/Google Play\s+> Suscripciones/)).toBeInTheDocument()
    expect(screen.getByText(/hasta el fin del período que ya pagaste/)).toBeInTheDocument()
  })
})

describe('legal pages: disclosures', () => {
  it('privacy carries the December 2026 update date', () => {
    renderPage(<PrivacyPage />)
    expect(screen.getByText('Última actualización: 18 de diciembre de 2026')).toBeInTheDocument()
  })

  it('terms carry the December 2026 update date', () => {
    renderPage(<TermsPage />)
    expect(screen.getByText('Última actualización: 18 de diciembre de 2026')).toBeInTheDocument()
  })

  it('privacy names the AI, voice and WhatsApp disclosures', () => {
    renderPage(<PrivacyPage />)
    expect(screen.getByRole('heading', { name: 'WhatsApp' })).toBeInTheDocument()
    expect(screen.getByText(/Anthropic/)).toBeInTheDocument()
    expect(screen.getByText(/OpenAI/)).toBeInTheDocument()
  })
})
