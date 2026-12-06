import { readFileSync } from 'node:fs'
import { buildVersionPayload, composeAppVersion } from './buildVersion'

describe('build version contract', () => {
  it('composes version+commit, or the bare version without commit', () => {
    expect(composeAppVersion('0.6.0', 'abc1234')).toBe('0.6.0+abc1234')
    expect(composeAppVersion('0.6.0', '')).toBe('0.6.0')
  })
  it('builds the version.json payload', () => {
    const now = new Date('2026-12-05T10:00:00.000Z')
    expect(buildVersionPayload('0.6.0', 'abc1234', now)).toEqual({
      version: '0.6.0',
      commit: 'abc1234',
      builtAt: '2026-12-05T10:00:00.000Z',
    })
  })
  it('vite.config.ts takes both __APP_VERSION__ and version.json from these helpers', () => {
    const config = readFileSync('vite.config.ts', 'utf8')
    expect(config).toContain('composeAppVersion(pkg.version, sha)')
    expect(config).toContain('buildVersionPayload(pkg.version, sha)')
    expect(config).toMatch(/fileName: 'version\.json'/)
  })
})
