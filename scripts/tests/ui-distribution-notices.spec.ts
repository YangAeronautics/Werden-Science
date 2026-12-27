import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkArchive, checkNotices, collectPackage, mapOwners, renderNotices } from '../ui-distribution-notices.mjs'

const roots: string[] = []
const ui = resolve(import.meta.dirname, '../../packages/client/ui-kit')
const read = (path: string) => readFileSync(join(ui, path), 'utf8')
const inputs = [
  'src/client/index.ts', '../../core/contracts/lib/index.js',
  '../../../node_modules/.pnpm/pdfjs-dist@4.10.38/node_modules/pdfjs-dist/build/pdf.mjs',
  '../../../node_modules/.pnpm/lucide-react@0.511.0_react@19.3.1/node_modules/lucide-react/dist/index.js',
  '../../../node_modules/.pnpm/@radix-ui+react-something_01234/node_modules/@radix-ui/react-something/dist/index.js',
]
const sources = ['../src/client/index.ts', '../../../core/contracts/src/index.ts', 'webpack://pdf.js/src/pdf.js',
  '../../../../node_modules/.pnpm/lucide-react@0.511.0_react@19.3.1/node_modules/shared/src/utils.ts', `../${inputs[4]}`]
const lock = {
  packages: { 'fixture@1.0.0': { resolution: { integrity: 'sha512-Zml4dHVyZQ==' } } },
  snapshots: { 'fixture@1.0.0(react@19.3.1)': {} },
  importers: { 'packages/client/ui-kit': { dependencies: { fixture: { version: '1.0.0(react@19.3.1)' } } } },
}
function fixture(license = 'MIT') {
  const folder = mkdtempSync(join(tmpdir(), 'ui-notices-'))
  roots.push(folder)
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', license }))
  return folder
}
afterEach(() => { for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('ui-kit actual distribution notices', () => {
  it('collects emitted owners, not a synthetic shared package, another PDF.js version or the entire dependency tree', () => {
    expect(mapOwners(inputs, sources).map((r: { name: string }) => r.name)).toEqual(['pdfjs-dist', 'lucide-react', '@radix-ui/react-something'])
  })
  it('rejects missing, unknown, ambiguous or escaping provenance', () => {
    expect(() => mapOwners(inputs, sources.slice(0, -1))).toThrow(/absent from map/)
    expect(() => mapOwners(inputs.slice(3), sources)).toThrow(/PDF.js source/)
    expect(() => mapOwners(inputs, [...sources, 'webpack://unknown/file.js'])).toThrow(/unmatched map/)
    expect(() => mapOwners([...inputs, inputs[3].replace('lucide-react/dist', 'other/dist')], sources)).toThrow(/ambiguous/)
    expect(() => mapOwners([...inputs, inputs[2].replace('build/', '../')], sources)).toThrow(/unclassified/)
  })
  it('requires an exact locked release, with an approved license and actual license text, not a NOTICE alone', () => {
    const dir = fixture()
    writeFileSync(join(dir, 'NOTICE'), 'notice only')
    expect(() => collectPackage(dir, 'fixture', lock)).toThrow(/missing license/)
    writeFileSync(join(dir, 'LICENSE'), '  ')
    expect(() => collectPackage(dir, 'fixture', lock)).toThrow(/invalid legal text/)
    expect(() => collectPackage(dir, 'fixture', { ...lock, snapshots: {} })).toThrow(/frozen lock/)
    const drift = structuredClone(lock)
    drift.importers['packages/client/ui-kit'].dependencies.fixture.version = '1.1.0'
    expect(() => collectPackage(dir, 'fixture', drift)).toThrow(/importer mismatch/)
    expect(() => collectPackage(fixture('UNLICENSED'), 'fixture', lock)).toThrow(/unreviewed/)
    const bsd = fixture('BSD-3-Clause')
    writeFileSync(join(bsd, 'LICENSE'), 'BSD-3-Clause license text')
    expect(collectPackage(bsd, 'fixture', lock).license).toBe('BSD-3-Clause')
    const dual = fixture('(MPL-2.0 OR Apache-2.0)')
    writeFileSync(join(dual, 'LICENSE'), 'Apache-2.0 license text')
    writeFileSync(join(dual, 'LICENSE-MPL'), 'MPL-2.0 license text')
    expect(collectPackage(dual, 'fixture', lock).license).toBe('(MPL-2.0 OR Apache-2.0)')
  })
  it('retains original notices and copyright supplements; rejects altered or dropped text', () => {
    const dir = fixture()
    writeFileSync(join(dir, 'license.md'), 'full license text\r\n')
    writeFileSync(join(dir, 'NOTICE.txt'), 'upstream notice')
    writeFileSync(join(dir, 'CopyrightNotice.txt'), 'additional terms')
    const row = { ...collectPackage(dir, 'fixture', lock), kind: 'JS' }
    const expected = renderNotices([row])
    for (const token of ['full license text', 'upstream notice', 'additional terms', 'fixture@1.0.0']) {
      expect(expected).toContain(token)
      expect(() => checkNotices(expected, expected.replace(token, ''))).toThrow(/stale/)
    }
    expect(() => renderNotices([row, row])).toThrow(/duplicate/)
  })
  it('checks actual manifest, shipped client, map, additional attributions and notice bytes, without trusting the file allowlist', () => {
    const pkg = { name: '@werden-science/dsh-ui-kit', version: '0.1.0' }
    const expected = { pkg, js: 'js', map: 'map', notices: 'license text', derivations: 'sources', assetLicenses: 'asset terms' }
    const files: Record<string, string> = { 'package.json': JSON.stringify(pkg), 'lib/client.js': 'js', 'lib/client.js.map': 'map', 'THIRD-PARTY-NOTICES.txt': 'license text', 'UI-DERIVATIONS.md': 'sources', 'ASSET-LICENSES.md': 'asset terms' }
    expect(() => checkArchive((k: string) => files[k], expected)).not.toThrow()
    for (const changed of Object.keys(files)) {
      expect(() => checkArchive((k: string) => k === changed ? '{}' : files[k], expected)).toThrow()
    }
  })
  it('ships a reviewed, nonempty inventory including hidden PDF.js, stylesheet inputs and tslib copyright', () => {
    const pkg = JSON.parse(read('package.json'))
    expect(pkg.scripts.prepack).toContain('ui-distribution-notices.mjs --check')
    for (const file of ['THIRD-PARTY-NOTICES.txt', 'UI-DERIVATIONS.md', 'ASSET-LICENSES.md']) expect(pkg.files).toContain(file)
    const notices = read('THIRD-PARTY-NOTICES.txt')
    for (const token of ['pdfjs-dist@4.10.38', 'Copyright 2024 Mozilla Foundation', 'CopyrightNotice.txt', 'react-dom@19.3.1', 'Apache License', 'Credit', 'Lucide Contributors', 'tw-animate-css@', 'tailwindcss@', 'katex@', 'highlight.js@11.13.0', 'BSD-3-Clause', 'dompurify@3.5.2', '(MPL-2.0 OR Apache-2.0)']) {
      if (token !== 'Credit') expect(notices).toContain(token)
    }
    expect(notices).not.toContain('pdfjs-dist@5.4.624')
    expect(notices).not.toContain('\nshared@')
    expect(notices).not.toContain('\nvitest@')
    const assetLicenses = read('ASSET-LICENSES.md')
    for (const token of ['Rights-holder confirmation (2026-12-20)', 'Public-visible service marks (confirmed 2026-12-21)', 'Clean-room replacements', 'MIT License', 'Xiaomi', 'zcode', 'teleagent', 'hsla-to-rgba.ts', 'content-disposition.ts']) {
      expect(assetLicenses).toContain(token)
    }
    expect(assetLicenses).not.toContain('All Rights Reserved')
    expect(assetLicenses).not.toContain('mjackson')
    expect(assetLicenses).not.toContain('open-in-browser')
  })
})
