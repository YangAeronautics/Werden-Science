import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CLEAN_ROOM_COLOR_REL,
  CLEAN_ROOM_DISPOSITION_REL,
  FORBIDDEN_SHIPPED_MARKERS,
  cleanRoomClientPlugins,
  cleanRoomDispositionFunction,
  transformPdfClientSource,
} from '../ui-clean-room.mjs'

const root = resolve(import.meta.dirname, '../..')
const pdfDir = resolve(root, 'node_modules/.pnpm/pdfjs-dist@4.10.38/node_modules/pdfjs-dist/build')

describe('ui clean-room bundle replacements', () => {
  it('ships the clean-room color module instead of the motion-dom source copy', () => {
    const source = readFileSync(resolve(root, CLEAN_ROOM_COLOR_REL), 'utf8')
    expect(source).toContain('export function hslaToRgba')
    for (const marker of FORBIDDEN_SHIPPED_MARKERS) expect(source).not.toContain(marker)
    const plugins = cleanRoomClientPlugins(root)
    expect(plugins.map(plugin => plugin.name)).toEqual([
      'werden-clean-room-color',
      'werden-clean-room-content-disposition',
    ])
  })

  it('injects the clean-room Content-Disposition parser and replaces the map source content', () => {
    const source = readFileSync(resolve(pdfDir, 'pdf.mjs'), 'utf8')
    const mapText = readFileSync(resolve(pdfDir, 'pdf.mjs.map'), 'utf8')
    const transformed = transformPdfClientSource(source, mapText, root)
    const cleanFn = cleanRoomDispositionFunction(root)
    expect(cleanFn).toContain('function getFilenameFromContentDispositionHeader')
    expect(transformed.source).toContain(cleanFn)
    expect(transformed.source).toContain('sourceMappingURL=data:application/json;base64,')
    for (const marker of FORBIDDEN_SHIPPED_MARKERS) {
      expect(transformed.source).not.toContain(marker)
      expect(JSON.stringify(transformed.map)).not.toContain(marker)
    }
    for (const name of ['toParamRegExp', 'rfc2616unquote', 'rfc5987decode', 'rfc2231getparam', 'rfc2047decode', 'textdecode', 'fixupEncoding']) {
      expect(JSON.stringify(transformed.map)).not.toContain(name)
    }
    const index = transformed.map.sources.findIndex(item => item.endsWith('/content_disposition.js'))
    expect(index).toBeGreaterThanOrEqual(0)
    const content = transformed.map.sourcesContent[index]
    expect(content).toContain('Copyright 2017 Mozilla Foundation')
    expect(content).toContain('Clean-room Werden Science implementation (MIT)')
    expect(content).toContain('function getFilenameFromContentDispositionHeader')
    expect(content).not.toContain('Adapted from')
    expect(content).not.toContain('open-in-browser')
    const dispositionSource = readFileSync(resolve(root, CLEAN_ROOM_DISPOSITION_REL), 'utf8')
    expect(dispositionSource).toContain('export function getFilenameFromContentDispositionHeader')
    for (const marker of FORBIDDEN_SHIPPED_MARKERS) expect(dispositionSource).not.toContain(marker)
  })

  it('fails closed when the pinned PDF.js parser markers are missing', () => {
    expect(() => transformPdfClientSource('export const x = 1\n', '{}', root)).toThrow(/expected PDF.js filename parser/)
  })
})
