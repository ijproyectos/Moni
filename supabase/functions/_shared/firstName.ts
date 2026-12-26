// The person's first name from profiles.display_name, shared by every server-side text that addresses the person by name
// (push personalization, the assistant prompt, standing-task notifications). Pure, web-standard only.

export const FIRST_NAME_MAX_CHARS = 20

const NOT_NAMES = new Set(['usuario', 'user', 'admin', 'moni', 'anonimo', 'anónimo', 'invitado', 'guest'])

/**
 * First name from profiles.display_name, or null when it does not look like one: first whitespace-separated token,
 * letters (plus ' ’ -) only, 2 to `maxChars` characters, not a placeholder. "JONATAN" / "jonatan" become "Jonatan".
 */
export function firstNameFrom(displayName: string | null | undefined, maxChars: number = FIRST_NAME_MAX_CHARS): string | null {
  if (typeof displayName !== 'string') return null
  const token = displayName.trim().split(/\s+/)[0] ?? ''
  if (!/^\p{L}[\p{L}'’-]*$/u.test(token)) return null
  const chars = Array.from(token)
  if (chars.length < 2 || chars.length > maxChars) return null
  if (NOT_NAMES.has(token.toLowerCase())) return null
  const isMixed = token !== token.toLowerCase() && token !== token.toUpperCase()
  return isMixed ? token : `${(chars[0] ?? '').toUpperCase()}${chars.slice(1).join('').toLowerCase()}`
}
