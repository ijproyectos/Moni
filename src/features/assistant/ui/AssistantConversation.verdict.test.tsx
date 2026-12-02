import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { AssistantConversation } from './AssistantConversation'

vi.mock('@/features/accounts/api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: null, isLoading: false }),
  useSetDefaultAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const chatState = vi.hoisted(() => ({ messages: [] as { id: string; role: 'user' | 'assistant'; content: string }[] }))
vi.mock('@/features/plus/api/usePlus', () => ({
  usePlus: () => ({ isLoading: false, isPlus: true, isFree: false, expiresAt: null }),
  useRedeemPromoCode: () => ({ mutateAsync: vi.fn(), isPending: false, data: undefined }),
}))
vi.mock('../api/useAssistantSuggestions', () => ({
  useAssistantSuggestions: (_messages: unknown, fallback: readonly string[]) => fallback,
}))
vi.mock('../api/useAssistantChat', () => ({
  useAssistantChat: () => ({
    messages: chatState.messages,
    isPending: false,
    plusRequired: false,
    error: null,
    send: vi.fn(() => true),
    append: vi.fn(),
    clear: vi.fn(),
    retry: vi.fn(),
  }),
}))
vi.mock('./PurchaseVerdictCard', () => ({ PurchaseVerdictCard: () => <div data-testid="verdict-card" /> }))
vi.mock('@/features/ai/api/useParseMovements', () => ({ useParseMovements: () => ({ isPending: false, mutate: vi.fn() }) }))
vi.mock('@/features/transactions/api/useSaveDrafts', () => ({ useSaveDrafts: () => ({ save: vi.fn(), isPending: false }) }))
vi.mock('@/features/categories/api/useCategories', () => ({ useCategories: () => ({ data: [] }) }))
vi.mock('@/features/accounts/api/useAccounts', () => ({ useAccounts: () => ({ data: [] }) }))

function renderWith(content: string) {
  chatState.messages = [{ id: 'm1', role: 'user', content }]
  render(
    <MemoryRouter>
      <AssistantConversation memoryKey="k" suggestions={[]} greeting="hola" />
    </MemoryRouter>,
  )
}

describe('purchase verdict card in the chat', () => {
  it('does not render for a message that reports expenses already made', () => {
    renderWith('También gasté en Metrogas 59693,39 y en impresora 3d 152,565,46')
    expect(screen.getByText(/Metrogas/)).toBeInTheDocument()
    expect(screen.queryByTestId('verdict-card')).toBeNull()
  })

  it('renders for a real purchase question', () => {
    renderWith('¿Me conviene comprar una campera de $180.000 en 3 cuotas?')
    expect(screen.getByTestId('verdict-card')).toBeInTheDocument()
  })
})
