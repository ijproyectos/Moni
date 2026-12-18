/**
 * Well-known apps and merchants whose logo replaces the category icon of a movement. Only brands that have a logo
 * file in `src/assets/brands` are listed (see ATTRIBUTION.md); the rest keep the category icon.
 *
 * Order matters: the first brand with a matching alias wins, so the more specific brands go first
 * ("GOOGLE *YouTube Premium" is YouTube, not Google; "Amazon Prime Video" is Prime Video).
 *
 * Left out (no logo file, see ATTRIBUTION.md): Amazon (the store), Rapipago, Hoyts, Farma 24, Havanna and Freddo (no verifiable source for the logo).
 *
 * Common words ("dia", "disco", "personal", "claro") only match in their multi-word forms ("supermercados dia",
 * "disco supermercado", "personal flow", "claro argentina"), because matching is by whole words, not by brand.
 */
const MERCHANT_BRANDS = [
  // Rides and delivery
  { id: 'uber', label: 'Uber', logo: 'uber', aliases: ['uber', 'uber eats', 'ubereats', 'uber trip'] },
  { id: 'rappi', label: 'Rappi', logo: 'rappi', aliases: ['rappi', 'rappi pay', 'rappipay'] },
  { id: 'cabify', label: 'Cabify', logo: 'cabify', aliases: ['cabify'] },
  { id: 'didi', label: 'DiDi', logo: 'didi', aliases: ['didi', 'didi food', 'didi argentina'] },
  { id: 'pedidosya', label: 'PedidosYa', logo: 'pedidosya', aliases: ['pedidosya', 'pedidos ya'] },
  // Shopping. Only the explicit forms: bare "Mercado" is a common word and "Mercado Pago" is the wallet.
  {
    id: 'mercadolibre',
    label: 'Mercado Libre',
    logo: 'mercadolibre',
    aliases: ['mercado libre', 'mercadolibre', 'meli'],
  },
  // Streaming and music
  { id: 'netflix', label: 'Netflix', logo: 'netflix', aliases: ['netflix', 'netflix com'] },
  { id: 'spotify', label: 'Spotify', logo: 'spotify', aliases: ['spotify'] },
  { id: 'disneyplus', label: 'Disney+', logo: 'disneyplus', aliases: ['disney', 'disney plus', 'disneyplus'] },
  // Bare "Max" is too common a word or name to match on; only the explicit forms count.
  { id: 'hbomax', label: 'HBO Max', logo: 'hbomax', aliases: ['hbo max', 'hbomax', 'max com'] },
  {
    id: 'primevideo',
    label: 'Prime Video',
    logo: 'primevideo',
    aliases: ['prime video', 'primevideo', 'amazon prime', 'amazon prime video'],
  },
  { id: 'youtube', label: 'YouTube', logo: 'youtube', aliases: ['youtube', 'youtube premium', 'youtube music'] },
  // Tech and games
  { id: 'apple', label: 'Apple', logo: 'apple', aliases: ['apple', 'apple com', 'itunes'] },
  { id: 'google', label: 'Google', logo: 'google', aliases: ['google', 'google play'] },
  { id: 'steam', label: 'Steam', logo: 'steam', aliases: ['steam', 'steampowered', 'steam games'] },
  { id: 'playstation', label: 'PlayStation', logo: 'playstation', aliases: ['playstation', 'psn', 'playstation network'] },
  { id: 'xbox', label: 'Xbox', logo: 'xbox', aliases: ['xbox', 'xbox game pass'] },
  // Fuel
  { id: 'shell', label: 'Shell', logo: 'shell', aliases: ['shell'] },
  { id: 'ypf', label: 'YPF', logo: 'ypf', aliases: ['ypf', 'ypf full', 'ypf serviclub'] },
  { id: 'axion', label: 'Axion', logo: 'axion', aliases: ['axion', 'axion energy'] },
  // Food
  { id: 'starbucks', label: 'Starbucks', logo: 'starbucks', aliases: ['starbucks'] },
  { id: 'mcdonalds', label: "McDonald's", logo: 'mcdonalds', aliases: ["mcdonald's", 'mcdonalds', 'mc donalds', 'mcdonald'] },
  { id: 'burgerking', label: 'Burger King', logo: 'burgerking', aliases: ['burger king', 'burgerking'] },
  // Travel
  { id: 'airbnb', label: 'Airbnb', logo: 'airbnb', aliases: ['airbnb'] },
  { id: 'booking', label: 'Booking.com', logo: 'bookingdotcom', aliases: ['booking', 'booking com'] },
  { id: 'despegar', label: 'Despegar', logo: 'despegar', aliases: ['despegar', 'despegar com'] },
  { id: 'flybondi', label: 'Flybondi', logo: 'flybondi', aliases: ['flybondi', 'fly bondi'] },
  // "aerolineasar" is how the airline shows up in card descriptors ("Merpago*aerolineasar").
  {
    id: 'aerolineas',
    label: 'Aerolíneas Argentinas',
    logo: 'aerolineas',
    aliases: ['aerolineas argentinas', 'aerolineasar', 'aerolineas ar'],
  },
  // Supermarkets and pharmacies. "dia", "disco" and "coto" are common words, so only strict forms count.
  {
    id: 'coto',
    label: 'Coto',
    logo: 'coto',
    aliases: ['coto cicsa', 'coto digital', 'cotodigital', 'merpago coto', 'mercadopago coto'],
  },
  { id: 'carrefour', label: 'Carrefour', logo: 'carrefour', aliases: ['carrefour'] },
  { id: 'jumbo', label: 'Jumbo', logo: 'jumbo', aliases: ['jumbo'] },
  {
    id: 'disco',
    label: 'Disco',
    logo: 'disco',
    aliases: ['disco supermercado', 'disco supermercados', 'supermercados disco', 'disco cencosud'],
  },
  {
    id: 'dia',
    label: 'Supermercados Día',
    logo: 'dia',
    aliases: ['supermercados dia', 'supermercado dia', 'dia argentina', 'dia sa'],
  },
  { id: 'farmacity', label: 'Farmacity', logo: 'farmacity', aliases: ['farmacity'] },
  // Utilities
  { id: 'metrogas', label: 'Metrogas', logo: 'metrogas', aliases: ['metrogas'] },
  { id: 'naturgy', label: 'Naturgy', logo: 'naturgy', aliases: ['naturgy', 'naturgy ban', 'gas natural ban'] },
  { id: 'edenor', label: 'Edenor', logo: 'edenor', aliases: ['edenor'] },
  { id: 'edesur', label: 'Edesur', logo: 'edesur', aliases: ['edesur'] },
  { id: 'aysa', label: 'AySA', logo: 'aysa', aliases: ['aysa'] },
  // Internet and phone. "Personal" and "Claro" are everyday words, so only the explicit forms count.
  { id: 'telecentro', label: 'Telecentro', logo: 'telecentro', aliases: ['telecentro'] },
  {
    id: 'personal',
    label: 'Personal',
    logo: 'personal',
    aliases: ['personal flow', 'telecom personal', 'personal telecom', 'personal internet', 'personal fibra', 'personal wifi'],
  },
  // "Flow" alone is an everyday word, so only the multi-word forms count. It goes before Telecom ("Flow Telecom" is Flow).
  {
    id: 'flow',
    label: 'Flow',
    logo: 'flow',
    aliases: ['flow telecom', 'telecom flow', 'cablevision flow', 'flow cablevision', 'flow tv', 'flow hogar', 'flow internet'],
  },
  // After Personal, so "Telecom Personal" stays Personal.
  { id: 'telecom', label: 'Telecom', logo: 'telecom', aliases: ['telecom', 'telecom argentina'] },
  { id: 'claro', label: 'Claro', logo: 'claro', aliases: ['claro argentina', 'claro movil', 'claro internet', 'claro hogar', 'claro tv', 'claro fibra', 'claro wifi'] },
  { id: 'movistar', label: 'Movistar', logo: 'movistar', aliases: ['movistar'] },
  { id: 'fibertel', label: 'Fibertel', logo: 'fibertel', aliases: ['fibertel', 'cablevision fibertel', 'fibertel internet', 'fibertel wifi'] },
  // Food and leisure
  { id: 'mostaza', label: 'Mostaza', logo: 'mostaza', aliases: ['mostaza'] },
  { id: 'cinemark', label: 'Cinemark', logo: 'cinemark', aliases: ['cinemark', 'cinemark hoyts'] },
  // Bill payment. "Pago fácil" is also an ordinary phrase, so it is only matched as the brand's own name.
  { id: 'pagofacil', label: 'Pago Fácil', logo: 'pagofacil', aliases: ['pagofacil', 'pago facil'] },
] as const

export type BrandId = (typeof MERCHANT_BRANDS)[number]['id']

export interface MerchantBrand {
  id: BrandId
  /** Name read by screen readers ("Uber, pagado con Mercado Pago"). */
  label: string
  /** File name in src/assets/brands, without extension. */
  logo: string
}

/** Lowercase, no accents, and every run of non-letters/digits as one space, padded so aliases match whole words. */
function normalize(text: string): string {
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  return words ? ` ${words} ` : ''
}

const NORMALIZED = MERCHANT_BRANDS.map((brand) => ({
  id: brand.id,
  aliases: brand.aliases.map(normalize).filter(Boolean),
}))

/**
 * The well-known brand a movement name (or the merchant text Mercado Pago gave it) refers to, or null.
 * Case and accent insensitive, whole words only: "UBER *TRIP" and "Uber Eats" are Uber, "Uberlandia" is not.
 */
export function matchMerchantBrand(text: string | null | undefined): BrandId | null {
  if (!text) return null
  const haystack = normalize(text)
  if (!haystack) return null
  return NORMALIZED.find((brand) => brand.aliases.some((alias) => haystack.includes(alias)))?.id ?? null
}

/** Label and logo file of a brand. */
export function merchantBrand(id: BrandId): MerchantBrand {
  const brand = MERCHANT_BRANDS.find((b) => b.id === id)
  if (!brand) throw new Error(`Unknown brand ${id}`)
  return { id: brand.id, label: brand.label, logo: brand.logo }
}

/** Every brand id, for tests that check each one has a logo file. */
export const MERCHANT_BRAND_IDS: readonly BrandId[] = MERCHANT_BRANDS.map((b) => b.id)
