import { readdirSync, readFileSync, statSync } from 'node:fs'
import { BANK_CATALOG, brandForAccountName } from './bankCatalog'

const DIR = `${process.cwd()}/src/assets/brands`
const FILES = readdirSync(DIR).filter((f) => /\.(svg|png)$/.test(f))
const ATTRIBUTION = readFileSync(`${DIR}/ATTRIBUTION.md`, 'utf8')
const stem = (file: string) => file.replace(/\.(svg|png)$/, '')

const PNG_MAGIC = '89504e470d0a1a0a'
const MAX_BYTES = 40_000

describe('brand logo files', () => {
  it('has a file for every catalog entry that declares a logo', () => {
    for (const brand of BANK_CATALOG) {
      if (brand.logo) expect(FILES.map(stem), `missing file for ${brand.id}`).toContain(brand.logo)
    }
  })

  it('references every logo file in ATTRIBUTION.md', () => {
    for (const file of FILES) {
      const name = stem(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      expect(ATTRIBUTION, `${file} is not credited`).toMatch(
        new RegExp(`(^|[^a-z0-9])${name}([^a-z0-9]|$)`, 'im'),
      )
    }
  })

  it('credits every adopted bank logo with its source, date and tier', () => {
    for (const brand of BANK_CATALOG) {
      const file = FILES.find((f) => stem(f) === brand.logo)
      if (!file || !/uala|cuentadni|brubank|lemon|naranjax|bbva|icbc|galicia|santander/.test(file))
        continue
      const row = ATTRIBUTION.split('\n').find((line) => line.includes(`\`${file}\``))
      expect(row, `no attribution row for ${file}`).toBeTruthy()
      expect(row).toMatch(/https:\/\//)
      expect(row).toMatch(/\d{4}-\d{2}-\d{2}/)
      expect(row).toMatch(/nivel [123]/i)
    }
  })

  it('keeps every file small and every PNG a real PNG', () => {
    for (const file of FILES) {
      expect(statSync(`${DIR}/${file}`).size, `${file} is too big`).toBeLessThan(MAX_BYTES)
      if (file.endsWith('.png')) {
        expect(readFileSync(`${DIR}/${file}`).subarray(0, 8).toString('hex'), file).toBe(PNG_MAGIC)
      }
    }
  })

  it('has no script, foreignObject, event handler or remote reference in any SVG', () => {
    for (const file of FILES.filter((f) => f.endsWith('.svg'))) {
      const svg = readFileSync(`${DIR}/${file}`, 'utf8')
      expect(svg, file).not.toMatch(/<script/i)
      expect(svg, file).not.toMatch(/<foreignObject/i)
      expect(svg, file).not.toMatch(/\son[a-z]+\s*=/i)
      expect(svg, file).not.toMatch(/<image/i)
      expect(svg, file).not.toMatch(/javascript:|data:/i)
      expect(svg, file).not.toMatch(/@import/i)
      expect(svg, file).not.toMatch(/url\(\s*["']?(?!#)/i)
      expect(svg, file).not.toMatch(/(?:xlink:)?href\s*=\s*["'](?!#)/i)
      // The only absolute URLs allowed are XML namespace declarations (xmlns / xmlns:prefix).
      // Comments and editor metadata (Inkscape RDF) are inert text: they are never fetched.
      const withoutNamespaces = svg
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<metadata[\s\S]*?<\/metadata>/g, '')
        .replace(/xmlns(:[\w-]+)?\s*=\s*("[^"]*"|'[^']*')/g, '')
      expect(withoutNamespaces, `${file} has a remote URL`).not.toMatch(/https?:\/\//i)
    }
  })
})

describe('brand lookup with logos in place', () => {
  it('still returns the right brand for every catalog name', () => {
    for (const brand of BANK_CATALOG) expect(brandForAccountName(brand.name)?.id).toBe(brand.id)
    expect(brandForAccountName('  UALA ')?.id).toBe('uala')
    expect(brandForAccountName('cuenta dni')?.id).toBe('cuenta-dni')
    expect(brandForAccountName('Mercado Pago')?.logo).toBe('mercadopago')
  })
})
