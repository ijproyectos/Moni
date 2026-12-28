// @vitest-environment node
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOLIDAY_SEASON } from './holiday'

const root = resolve(__dirname, '../../..')
const html = readFileSync(resolve(root, 'index.html'), 'utf8')
const script = /<script>\s*\/\/ Holiday icons:[\s\S]*?<\/script>/.exec(html)?.[0]?.replace(/<\/?script>/g, '') ?? ''

type Link = { rel: string; href: string }

/** Runs the inline script against stub links, with "now" fixed, and returns the resulting hrefs. */
function run(now: string): Record<string, string> {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(now))
  const links: Link[] = [
    { rel: 'manifest', href: '/manifest.webmanifest' },
    { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
    { rel: 'icon', href: '/favicon.png' },
  ]
  const doc = {
    querySelector: (sel: string) => {
      const rel = /rel="([^"]+)"/.exec(sel)?.[1]
      const l = links.find((x) => x.rel === rel)
      return l && { getAttribute: () => l.href, setAttribute: (_: string, v: string) => (l.href = v) }
    },
  }
  new Function('document', script)(doc)
  return Object.fromEntries(links.map((l) => [l.rel, l.href]))
}

describe('holiday install icons (inline script in index.html)', () => {
  afterEach(() => vi.useRealTimers())

  it('uses the same season dates as HOLIDAY_SEASON', () => {
    expect(script).not.toBe('')
    const start = /var start = \[(\d+), (\d+)\]/.exec(script)
    const end = /var end = \[(\d+), (\d+)\]/.exec(script)
    expect([Number(start?.[1]), Number(start?.[2])]).toEqual([HOLIDAY_SEASON.start.month, HOLIDAY_SEASON.start.day])
    expect([Number(end?.[1]), Number(end?.[2])]).toEqual([HOLIDAY_SEASON.end.month, HOLIDAY_SEASON.end.day])
  })

  const normal = { manifest: '/manifest.webmanifest', 'apple-touch-icon': '/apple-touch-icon.png', icon: '/favicon.png' }
  const holiday = {
    manifest: '/manifest.holiday.webmanifest',
    'apple-touch-icon': '/apple-touch-icon-holiday.png',
    icon: '/favicon-holiday.png',
  }

  it.each([
    ['2026-11-30T15:00:00-03:00', normal],
    ['2026-12-25T23:59:00-03:00', normal],
    ['2026-12-26T00:00:00-03:00', holiday],
    ['2027-01-06T23:59:00-03:00', holiday],
    ['2027-01-07T00:00:00-03:00', normal],
    ['2026-06-15T12:00:00-03:00', normal],
    // UTC midnight of Dec 26 is still Dec 25 in Argentina (21:00); UTC Jan 7 00:00 is still Jan 6 there.
    ['2026-12-26T00:00:00Z', normal],
    ['2027-01-07T00:00:00Z', holiday],
  ])('%s', (now, expected) => {
    expect(run(now)).toEqual(expected)
  })

  it('never throws when the links are missing', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'))
    expect(() => new Function('document', script)({ querySelector: () => null })).not.toThrow()
  })
})

describe('holiday icon files and manifest', () => {
  it('ships every holiday icon the page and manifests reference', () => {
    for (const f of [
      'apple-touch-icon-holiday.png',
      'favicon-holiday.png',
      'pwa-192x192-holiday.png',
      'pwa-512x512-holiday.png',
      'pwa-maskable-512x512-holiday.png',
    ]) {
      expect(existsSync(resolve(root, 'public', f)), f).toBe(true)
    }
  })

  it('derives the holiday manifest from the normal one, changing only icon names', async () => {
    const { MANIFEST, holidayManifest } = await import('../../../vite.config')
    const h = holidayManifest(MANIFEST)
    expect({ ...h, icons: undefined }).toEqual({ ...MANIFEST, icons: undefined })
    expect(h.icons.map((i) => i.src)).toEqual(MANIFEST.icons.map((i) => i.src.replace('.png', '-holiday.png')))
    expect(h.icons.map((i) => [i.sizes, i.type, 'purpose' in i ? i.purpose : ''])).toEqual(
      MANIFEST.icons.map((i) => [i.sizes, i.type, 'purpose' in i ? i.purpose : '']),
    )
  })
})
