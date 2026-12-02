import { firstEmoji, isSingleEmoji } from './emoji'

describe('isSingleEmoji', () => {
  it.each(['🍕', '❤️', '👨‍👩‍👧', '🇦🇷', '👍🏽', '1️⃣'])('accepts %s', (v) => {
    expect(isSingleEmoji(v)).toBe(true)
  })
  it.each(['', 'a', '12', 'Utensils', '🍕🍔', '🍕a', ' 🍕', 'x'.repeat(40)])('rejects %j', (v) => {
    expect(isSingleEmoji(v)).toBe(false)
  })
  it('rejects null and undefined', () => {
    expect(isSingleEmoji(null)).toBe(false)
    expect(isSingleEmoji(undefined)).toBe(false)
  })
})

describe('firstEmoji', () => {
  it('keeps the first emoji of a keyboard input', () => {
    expect(firstEmoji('🍕🍔')).toBe('🍕')
    expect(firstEmoji('abc 🍔')).toBe('🍔')
    expect(firstEmoji('abc')).toBe('')
  })
})
