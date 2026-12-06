import { compareVersions } from './compareVersions'

describe('compareVersions', () => {
  it('is up to date when version and commit match', () => {
    expect(compareVersions('0.6.0+abc1234', { version: '0.6.0', commit: 'abc1234' })).toBe(
      'up-to-date',
    )
  })
  it('flags an update when only the commit differs', () => {
    expect(compareVersions('0.6.0+abc1234', { version: '0.6.0', commit: 'def5678' })).toBe(
      'update-available',
    )
  })
  it('flags an update when the version differs', () => {
    expect(compareVersions('0.6.0+abc1234', { version: '0.7.0', commit: 'abc1234' })).toBe(
      'update-available',
    )
  })
  it('is unknown when the remote is missing or invalid', () => {
    expect(compareVersions('0.6.0+abc1234', null)).toBe('unknown')
    expect(compareVersions('0.6.0+abc1234', undefined)).toBe('unknown')
    expect(compareVersions('0.6.0+abc1234', { version: '', commit: 'x' })).toBe('unknown')
    expect(compareVersions('0.6.0+abc1234', { version: 5 as unknown as string, commit: 'x' })).toBe(
      'unknown',
    )
  })
  it('compares only the version for a dev build without commit', () => {
    expect(compareVersions('0.6.0', { version: '0.6.0', commit: 'abc1234' })).toBe('up-to-date')
    expect(compareVersions('0.6.0', { version: '0.7.0', commit: 'abc1234' })).toBe(
      'update-available',
    )
  })
  it('treats equal strings without commit as up to date', () => {
    expect(compareVersions('0.6.0', { version: '0.6.0', commit: '' })).toBe('up-to-date')
  })
})
