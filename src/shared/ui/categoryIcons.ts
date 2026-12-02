import {
  Baby,
  Banknote,
  BusFront,
  Car,
  Coffee,
  Dumbbell,
  Fuel,
  Gamepad2,
  GraduationCap,
  Gift,
  Heart,
  House,
  Laptop,
  Martini,
  Music,
  PawPrint,
  Phone,
  Pill,
  PiggyBank,
  Plane,
  RefreshCw,
  Send,
  Shirt,
  ShoppingCart,
  Sparkles,
  Tag,
  Tv,
  TrendingUp,
  Utensils,
  Wallet,
  Wrench,
  Zap,
  Briefcase,
  type LucideIcon,
} from 'lucide-react'
import { categoryArt } from './categoryArt'

/** Curated icon set for categories. Names are stored in the database as-is. */
const ICONS: Record<string, LucideIcon> = {
  Utensils,
  ShoppingCart,
  BusFront,
  Car,
  Fuel,
  Martini,
  Coffee,
  RefreshCw,
  Heart,
  Pill,
  Tv,
  Gamepad2,
  Music,
  House,
  Wrench,
  Send,
  Plane,
  PawPrint,
  Sparkles,
  Shirt,
  Baby,
  Dumbbell,
  GraduationCap,
  Phone,
  Zap,
  Wallet,
  Banknote,
  Briefcase,
  Laptop,
  TrendingUp,
  PiggyBank,
  Gift,
  Tag,
}

export const CATEGORY_ICON_NAMES: readonly string[] = Object.keys(ICONS)

/** Falls back to a generic tag for unknown names so a bad row never breaks a list. */
export function getCategoryIcon(name: string | null | undefined): LucideIcon {
  return categoryArt(name) ?? (name ? ICONS[name] : undefined) ?? categoryArt('Tag') ?? Tag
}

/** Brand category palette (see docs/SPRINT_2.md). */
export const CATEGORY_COLORS: readonly string[] = [
  '#E5533D',
  '#F0AA2A',
  '#6DBE3A',
  '#064735',
  '#2F9E8F',
  '#1F9FC4',
  '#4F86D9',
  '#8A6BD1',
  '#D96BA8',
  '#E0627A',
  '#B8864B',
  '#E8743B',
  '#0E8A6D',
  '#3E7CB1',
  '#7A6AD8',
  // Extended set: mid-tones that keep contrast on both the white and the dark surfaces.
  '#C0392B',
  '#D35400',
  '#B7950B',
  '#7D8F1F',
  '#27AE60',
  '#16A085',
  '#138D9B',
  '#2980B9',
  '#3F51B5',
  '#9B59B6',
  '#C2185B',
  '#795548',
  '#607D8B',
  '#546E7A',
]

/** True for a "#RRGGBB" color (what the database accepts). */
export function isHexColor(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value)
}

export const DEFAULT_CATEGORY_COLOR = '#2F9E8F'

const BRAND_FOREST = '#064735'

/**
 * Display value for a stored category color. The brand forest has no contrast on dark surfaces, so it maps
 * to a theme token (identical in the light theme, a lighter green in the dark one); the rest pass through.
 */
export function themedColor(color: string): string {
  if (color.toLowerCase() === BRAND_FOREST) return 'var(--color-category-groceries)'
  if (!/^#[0-9A-Fa-f]{6}$/.test(color)) return color
  // The chosen color stays the person's: only a color that would vanish on the surface of the theme is nudged
  // (--cat-lift lightens dark ones in the dark theme, --cat-sink darkens pale ones in the light theme).
  const lum = luminanceOf(color)
  if (lum < 0.22) return `color-mix(in srgb, ${color} calc(100% - var(--cat-lift)), white)`
  if (lum > 0.78) return `color-mix(in srgb, ${color} calc(100% - var(--cat-sink)), #051f20)`
  return color
}

function luminanceOf(color: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ]
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

/** Light tint of a category color for icon circles ("#E5533D" -> 15% alpha). */
export function tint(color: string): string {
  if (color.toLowerCase() === BRAND_FOREST) {
    return 'color-mix(in srgb, var(--color-category-groceries) 15%, transparent)'
  }
  return /^#[0-9A-Fa-f]{6}$/.test(color) ? `${color}26` : 'transparent'
}

/** Picks forest or white text for legibility on a category color. */
export function readableOn(color: string): string {
  if (!/^#[0-9A-Fa-f]{6}$/.test(color)) return '#064735'
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ]
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.6 ? '#064735' : '#ffffff'
}
