// Builds public/Moni-Apple-Pay.shortcut: the iOS Shortcut that sends Apple Pay payments to Moni (see
// src/features/walletImport/domain/shortcutWorkflow.ts). Needs macOS: Shortcuts only imports signed files and only
// `shortcuts sign` can sign them. Run `node scripts/build-wallet-shortcut.mjs` after changing the workflow and commit the result.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SHORTCUT_FILE, buildWalletWorkflow } from '../src/features/walletImport/domain/shortcutWorkflow.ts'

if (process.platform !== 'darwin') {
  console.error('Signing a shortcut needs macOS (`shortcuts sign`).')
  process.exit(1)
}

const out = resolve(import.meta.dirname, '..', 'public', SHORTCUT_FILE)
const dir = mkdtempSync(join(tmpdir(), 'moni-shortcut-'))
try {
  const json = join(dir, 'workflow.json')
  const unsigned = join(dir, 'workflow.shortcut')
  writeFileSync(json, JSON.stringify(buildWalletWorkflow()))
  execFileSync('plutil', ['-convert', 'binary1', '-o', unsigned, json])
  // "anyone": the file is downloaded from the public site, not shared with contacts.
  execFileSync('shortcuts', ['sign', '--mode', 'anyone', '--input', unsigned, '--output', out], { stdio: 'inherit' })
  console.log(`Wrote ${out}`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
