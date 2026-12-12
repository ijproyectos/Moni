/**
 * Lays out an assistant reply for the chat bubble (which already keeps line breaks with `whitespace-pre-wrap`).
 * The model sometimes squeezes a list into one line ("Gastos: - Super $10 - Nafta $20" or "• a • b"): this puts every
 * item on its own line, writes list markers as "•" and keeps real paragraphs, with at most one blank line between.
 */
const INLINE_DASH_ITEM = /\s-\s(?=\S)/g

export function formatReply(text: string): string {
  let out = text.replace(/\r\n?/g, '\n').trim()
  // Bullets are never prose: each one starts a line.
  out = out.replace(/[ \t]*•[ \t]*/g, '\n• ')
  // A dash list squeezed into a line: after a colon, or three or more " - " (one or two can be a plain dash in a sentence).
  const dashes = out.match(INLINE_DASH_ITEM)?.length ?? 0
  out = out.replace(/:[ \t]+-[ \t]+(?=\S)/g, ':\n- ')
  if (dashes >= 3) out = out.replace(INLINE_DASH_ITEM, '\n- ')
  // One marker for every list line, and a tidy layout.
  out = out.replace(/^[ \t]*[-*][ \t]+/gm, '• ')
  out = out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
  return out.replace(/^\n+/, '')
}
