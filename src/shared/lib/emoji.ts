const MAX_EMOJI_LENGTH = 16
const PICTOGRAPHIC = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u

function graphemeCount(value: string): number {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    return [...segmenter.segment(value)].length
  }
  // Fallback without Segmenter: a single emoji sequence is joined by ZWJ / variation selectors / skin tones.
  const joined = /^(?:\p{Regional_Indicator}{2}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|[\u{1F3FB}-\u{1F3FF}])?(?:‍\p{Extended_Pictographic}(?:️|[\u{1F3FB}-\u{1F3FF}])?)*)$/u
  return joined.test(value) ? 1 : 2
}

/** True when the value is exactly one emoji grapheme (flags, ZWJ sequences and keycaps included). */
export function isSingleEmoji(value: string | null | undefined): value is string {
  if (!value || value.length > MAX_EMOJI_LENGTH) return false
  if (!PICTOGRAPHIC.test(value)) return false
  return graphemeCount(value) === 1
}

/** Keeps the first emoji grapheme of what the keyboard typed, or '' when there is none. */
export function firstEmoji(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { segment } of segmenter.segment(trimmed)) {
      if (isSingleEmoji(segment)) return segment
    }
    return ''
  }
  return isSingleEmoji(trimmed) ? trimmed : ''
}
