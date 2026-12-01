import { groupMemoriesByKind, memoryNote, parseAssistantMemories, parseMemoryChanges } from './memory'

describe('assistant memory domain', () => {
  it('parses rows, skips unknown kinds and uses the Argentina day', () => {
    const rows = [
      { id: 'a', kind: 'goal', content: 'Quiere un auto', created_at: '2026-12-02T01:30:00Z' },
      { id: 'b', kind: 'mystery', content: 'x', created_at: '2026-12-02T01:30:00Z' },
      { id: 'c', kind: 'context', content: 'y', created_at: 'nope' },
    ]
    expect(parseAssistantMemories(rows)).toEqual([
      { id: 'a', kind: 'goal', content: 'Quiere un auto', createdOn: '2026-12-01' },
    ])
    expect(parseAssistantMemories(null)).toEqual([])
  })

  it('tolerates a missing or odd memory field in the reply', () => {
    expect(parseMemoryChanges(undefined)).toBeUndefined()
    expect(parseMemoryChanges({ saved: 'x' })).toBeUndefined()
    expect(parseMemoryChanges({ saved: 0, forgotten: 0 })).toBeUndefined()
    expect(parseMemoryChanges({ saved: 1, forgotten: 0 })).toEqual({ saved: 1, forgotten: 0 })
  })

  it('words the note and groups by kind in a fixed order', () => {
    expect(memoryNote({ saved: 1, forgotten: 0 })).toBe('Moni va a recordar esto')
    expect(memoryNote({ saved: 0, forgotten: 1 })).toBe('Moni se olvidó de eso')
    const groups = groupMemoriesByKind([
      { id: '1', kind: 'context', content: 'a', createdOn: '2026-12-01' },
      { id: '2', kind: 'goal', content: 'b', createdOn: '2026-12-01' },
    ])
    expect(groups.map((g) => g.kind)).toEqual(['goal', 'context'])
  })
})
