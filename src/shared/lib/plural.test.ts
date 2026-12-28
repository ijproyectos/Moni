import { countOf } from './plural'

describe('countOf', () => {
  it('uses the singular only for exactly one', () => {
    expect(countOf(1, 'persona', 'personas')).toBe('1 persona')
    expect(countOf(0, 'persona', 'personas')).toBe('0 personas')
    expect(countOf(2, 'persona', 'personas')).toBe('2 personas')
    expect(countOf(1_000, 'mes', 'meses')).toBe('1000 meses')
  })
})
