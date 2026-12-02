import { render, screen } from '@testing-library/react'
import { CATEGORY_COLORS, getCategoryIcon, isHexColor } from './categoryIcons'

describe('getCategoryIcon', () => {
  it('renders a custom emoji through the shared icon', () => {
    const Icon = getCategoryIcon('🥑')
    render(<Icon data-testid="x" />)
    expect(screen.getByText('🥑')).toBeInTheDocument()
  })
  it('keeps named icons and returns the same component for the same emoji', () => {
    expect(getCategoryIcon('Utensils')).toBe(getCategoryIcon('Utensils'))
    expect(getCategoryIcon('🥑')).toBe(getCategoryIcon('🥑'))
  })
  it('falls back to the tag for broken values', () => {
    expect(getCategoryIcon('nope-🥑🥑')).toBe(getCategoryIcon('Tag'))
    expect(getCategoryIcon(null)).toBe(getCategoryIcon('Tag'))
  })
})

describe('isHexColor and palette', () => {
  it('validates #RRGGBB', () => {
    expect(isHexColor('#1a2B3c')).toBe(true)
    expect(isHexColor('#fff')).toBe(false)
    expect(isHexColor('red')).toBe(false)
  })
  it('has only valid unique swatches', () => {
    expect(CATEGORY_COLORS.every(isHexColor)).toBe(true)
    expect(new Set(CATEGORY_COLORS.map((c) => c.toLowerCase())).size).toBe(CATEGORY_COLORS.length)
  })
})
