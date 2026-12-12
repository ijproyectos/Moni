import { formatReply } from './formatReply'

describe('formatReply', () => {
  it('keeps line breaks and paragraphs, at most one blank line', () => {
    expect(formatReply('Hola\r\nChau\n\n\n\nFin')).toBe('Hola\nChau\n\nFin')
  })

  it('writes dash and bullet list lines with one bullet marker', () => {
    expect(formatReply('Tenés:\n- Super $10\n- Nafta $20\n* Luz $5')).toBe('Tenés:\n• Super $10\n• Nafta $20\n• Luz $5')
  })

  it('splits a list squeezed into one line', () => {
    expect(formatReply('Gastaste: - Super $10 - Nafta $20 - Luz $5')).toBe('Gastaste:\n• Super $10\n• Nafta $20\n• Luz $5')
    expect(formatReply('Mirá: • Super • Nafta')).toBe('Mirá:\n• Super\n• Nafta')
  })

  it('leaves a plain dash in a sentence and negative amounts alone', () => {
    expect(formatReply('Te quedan $5.000 - alcanza justo. Saldo -$200')).toBe('Te quedan $5.000 - alcanza justo. Saldo -$200')
  })
})
