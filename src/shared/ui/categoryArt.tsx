import type { LucideIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import { isSingleEmoji } from '@/shared/lib/emoji'

/**
 * Category icons, "option A": the colored drawings of the system's emoji font, shown over the category's soft colored circle.
 * The stored icon names never change; each name just maps to its drawing here. An unknown name falls back to the generic tag.
 */
const EMOJI: Record<string, string> = {
  Utensils: '🍔',
  ShoppingCart: '🛒',
  BusFront: '🚌',
  Car: '🚗',
  Fuel: '⛽',
  Martini: '🍸',
  Coffee: '☕',
  RefreshCw: '🔄',
  Heart: '❤️',
  Pill: '💊',
  Tv: '📺',
  Gamepad2: '🎮',
  Music: '🎵',
  House: '🏠',
  Wrench: '🔧',
  Send: '💸',
  Plane: '✈️',
  PawPrint: '🐾',
  Sparkles: '✨',
  Shirt: '👕',
  Baby: '🍼',
  Dumbbell: '🏋️',
  GraduationCap: '🎓',
  Phone: '📱',
  Zap: '💡',
  Wallet: '👛',
  Banknote: '💵',
  Briefcase: '💼',
  Laptop: '💻',
  TrendingUp: '📈',
  PiggyBank: '🐷',
  Gift: '🎁',
  Tag: '🏷️',
}

export const CATEGORY_ART_NAMES: readonly string[] = Object.keys(EMOJI)

const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'

function makeIcon(emoji: string): LucideIcon {
  function CategoryEmoji({ className, style }: { className?: string; style?: CSSProperties }) {
    const css: CSSProperties = {
      fontFamily: EMOJI_FONT,
      fontSize: '21px',
      lineHeight: 1,
      fontStyle: 'normal',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      ...style,
    }
    return (
      <span aria-hidden="true" className={className} style={css}>
        {emoji}
      </span>
    )
  }
  return CategoryEmoji as unknown as LucideIcon
}

const BY_NAME: Record<string, LucideIcon> = Object.fromEntries(Object.entries(EMOJI).map(([n, e]) => [n, makeIcon(e)]))

const BY_EMOJI = new Map<string, LucideIcon>()

/** The drawing of a stored category icon: a known name, or a single custom emoji picked from the keyboard. */
export function categoryArt(name: string | null | undefined): LucideIcon | undefined {
  if (!name) return undefined
  const named = BY_NAME[name]
  if (named) return named
  if (!isSingleEmoji(name)) return undefined
  let custom = BY_EMOJI.get(name)
  if (!custom) {
    custom = makeIcon(name)
    BY_EMOJI.set(name, custom)
  }
  return custom
}
