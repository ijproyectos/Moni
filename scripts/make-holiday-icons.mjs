#!/usr/bin/env node
/**
 * Regenerates the holiday (New Year party hat) icon variants in public/. Run by hand, NOT at build:
 *   node scripts/make-holiday-icons.mjs        (needs `rsvg-convert`: brew install librsvg)
 *
 * Source artwork: src/assets/brand/icono_app_redondeado.svg (the app icon). The hat is the original drawing from
 * src/shared/ui/PartyHat.tsx (viewBox 120x96), composited over the cat's head in the 200x200 icon space.
 * Output is deterministic; the normal icons are never touched.
 *
 *   apple-touch-icon-holiday.png   180x180   full-bleed square (iOS rounds it)
 *   favicon-holiday.png            256x256
 *   pwa-192x192-holiday.png        192x192   purpose "any"
 *   pwa-512x512-holiday.png        512x512   purpose "any"
 *   pwa-maskable-512x512-holiday.png 512x512 maskable: artwork scaled to ~78.6% (as the normal maskable icon), so the
 *                                            hat stays well inside the central 80% safe zone.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const src = readFileSync(join(root, 'src/assets/brand/icono_app_redondeado.svg'), 'utf8')

// Hat placement in the 200x200 icon space: brim sits on the top of the head between the ears, gold pompom on the cone's tip.
const HAT = { x: 66, y: 24, width: 66 } // height = width * 96/120
const k = HAT.width / 120
const hat = `<g transform="translate(${HAT.x} ${HAT.y}) scale(${k})">
<path d="M14 76 C28 54 48 28 82 8 C86 30 94 56 106 76 Z" fill="#6C4BD6" stroke="#1D4A3A" stroke-width="5" stroke-linejoin="round"/>
<path d="M40 54 L96 62 L98 68 L34 62 Z" fill="#F4C430"/>
<path d="M58 32 L90 44 L92 50 L52 40 Z" fill="#F4C430"/>
<rect x="8" y="68" width="106" height="20" rx="10" fill="#F4C430" stroke="#1D4A3A" stroke-width="5"/>
<circle cx="82" cy="8" r="10" fill="#FFE08A" stroke="#1D4A3A" stroke-width="5"/>
</g>`

// Square full-bleed background (the platforms apply their own mask), same colour as the artwork.
const square = src.replace(/ rx="46"/, '')
const inner = square.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${body}</svg>`

const standard = svg(inner + hat)
const maskable = svg(
  `<rect width="200" height="200" fill="#B8EC7C"/><g transform="translate(100 100) scale(0.786) translate(-100 -100)">${inner}${hat}</g>`,
)

const dir = mkdtempSync(join(tmpdir(), 'moni-holiday-'))
function render(name, markup, size) {
  const file = join(dir, `${name}.svg`)
  writeFileSync(file, markup)
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', join(root, 'public', name), file])
  console.log(`public/${name} (${size}x${size})`)
}

render('apple-touch-icon-holiday.png', standard, 180)
render('favicon-holiday.png', standard, 256)
render('pwa-192x192-holiday.png', standard, 192)
render('pwa-512x512-holiday.png', standard, 512)
render('pwa-maskable-512x512-holiday.png', maskable, 512)
