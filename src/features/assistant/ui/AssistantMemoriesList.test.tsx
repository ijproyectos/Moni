import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AssistantMemory } from '../domain/memory'
import { AssistantMemoriesList } from './AssistantMemoriesList'

const memories: AssistantMemory[] = [
  { id: '1', kind: 'goal', content: 'Quiere juntar para un auto en 2027', createdOn: '2026-12-01' },
  { id: '2', kind: 'preference', content: 'Prefiere que le hablen directo', createdOn: '2026-11-20' },
]
const base = { loading: false, error: null, onRetry: vi.fn(), onDelete: vi.fn(), onDeleteAll: vi.fn() }

describe('AssistantMemoriesList', () => {
  it('lists the notes by kind and deletes one or all', async () => {
    const onDelete = vi.fn()
    const onDeleteAll = vi.fn()
    render(<AssistantMemoriesList {...base} memories={memories} onDelete={onDelete} onDeleteAll={onDeleteAll} />)
    expect(screen.getByText('Objetivo')).toBeInTheDocument()
    expect(screen.getByText('Preferencia')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Borrar: Quiere juntar para un auto en 2027' }))
    expect(onDelete).toHaveBeenCalledWith(memories[0])
    await userEvent.click(screen.getByRole('button', { name: 'Borrar todo' }))
    expect(onDeleteAll).toHaveBeenCalled()
  })

  it('explains itself when empty', () => {
    render(<AssistantMemoriesList {...base} memories={[]} />)
    expect(screen.getByText(/puede anotarlo acá y te avisa/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Borrar todo' })).toBeNull()
  })

  it('shows a retry on error', async () => {
    const onRetry = vi.fn()
    render(<AssistantMemoriesList {...base} memories={[]} error="No se pudo" onRetry={onRetry} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(onRetry).toHaveBeenCalled()
  })
})
