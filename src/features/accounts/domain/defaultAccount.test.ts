import { describe, expect, it } from 'vitest'
import { makeAccount } from './testing'
import { parseDefaultAccountId, pickDefaultAccountId } from './defaultAccount'

const old = makeAccount({ id: 'old' })
const card = makeAccount({ id: 'card', kind: 'credit_card' })
const gone = makeAccount({ id: 'gone', archivedAt: '2026-01-01T00:00:00Z' })

describe('pickDefaultAccountId', () => {
  it('prefers the explicit value over everything', () => {
    expect(
      pickDefaultAccountId({ explicit: 'x', draft: 'card', defaultAccountId: 'card', accounts: [old, card] }),
    ).toBe('x')
  })

  it('prefers the draft over the profile default', () => {
    expect(pickDefaultAccountId({ draft: 'old', defaultAccountId: 'card', accounts: [old, card] })).toBe('old')
  })

  it('uses the profile default when it is in the list', () => {
    expect(pickDefaultAccountId({ defaultAccountId: 'card', accounts: [old, card] })).toBe('card')
  })

  it('ignores an archived default and falls back to the oldest non-archived account', () => {
    expect(pickDefaultAccountId({ defaultAccountId: 'gone', accounts: [gone, old, card] })).toBe('old')
  })

  it('ignores a default that is missing from the list', () => {
    expect(pickDefaultAccountId({ defaultAccountId: 'nope', accounts: [old, card] })).toBe('old')
  })

  it('treats empty explicit, draft and default as absent', () => {
    expect(pickDefaultAccountId({ explicit: '', draft: null, defaultAccountId: '', accounts: [old] })).toBe('old')
  })

  it('returns an empty string without accounts', () => {
    expect(pickDefaultAccountId({ defaultAccountId: 'card', accounts: [] })).toBe('')
  })

  it('single fallback only picks when there is exactly one account', () => {
    expect(pickDefaultAccountId({ accounts: [old], fallback: 'single' })).toBe('old')
    expect(pickDefaultAccountId({ accounts: [old, card], fallback: 'single' })).toBe('')
    expect(pickDefaultAccountId({ defaultAccountId: 'card', accounts: [old, card], fallback: 'single' })).toBe('card')
  })

  it('none fallback returns empty', () => {
    expect(pickDefaultAccountId({ accounts: [old, card], fallback: 'none' })).toBe('')
  })
})

describe('parseDefaultAccountId', () => {
  it('keeps a string id and maps everything else to null', () => {
    expect(parseDefaultAccountId('abc')).toBe('abc')
    expect(parseDefaultAccountId(null)).toBeNull()
    expect(parseDefaultAccountId(undefined)).toBeNull()
    expect(parseDefaultAccountId('')).toBeNull()
    expect(parseDefaultAccountId(42)).toBeNull()
  })
})
