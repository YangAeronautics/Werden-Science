/**
 * Clean-room replacements for two third-party code fragments that previously
 * entered the ui-kit client bundle:
 * - motion-dom hsla-to-rgba (an adapted function from an unlicensed gist)
 * - pdfjs-dist content_disposition (an adaptation from an MPL-2.0 project)
 *
 * The committed implementations live in packages/client/ui-kit/src/client/clean-room/.
 * The build resolves/injects them at bundle time so no third-party source copy or
 * attribution marker is emitted into lib/client.js or lib/client.js.map.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transformSync } from 'esbuild'

export const CLEAN_ROOM_COLOR_REL = 'packages/client/ui-kit/src/client/clean-room/hsla-to-rgba.ts'
export const CLEAN_ROOM_DISPOSITION_REL = 'packages/client/ui-kit/src/client/clean-room/content-disposition.ts'

export const FORBIDDEN_SHIPPED_MARKERS = [
  'mjackson/5311256',
  'gist.github.com/mjackson',
  'open-in-browser',
  'Rob--W',
]

const PDF_FUNCTION_NAME = 'function getFilenameFromContentDispositionHeader'
const PDF_NEXT_MODULE_MARKER = ';// ./src/display/network_utils.js'
const OLD_PDF_PARSER_NAMES = new Set([
  'toParamRegExp',
  'rfc2616unquote',
  'rfc5987decode',
  'rfc2231getparam',
  'rfc2047decode',
  'textdecode',
  'fixupEncoding',
  'encodingend',
  'langvalue',
  'quotindex',
  'needsEncodingFixup',
  'attributePattern',
  'extvalue',
  'contentDispositionStr',
])

function toPosix(path) {
  return path.replaceAll('\\', '/')
}

function extractFunctionDeclaration(transformed, name, label) {
  const start = transformed.indexOf(name)
  if (start === -1) throw new Error(`ui clean room: missing ${label} function declaration`)
  const exportAt = transformed.indexOf('\nexport {', start)
  const limit = exportAt === -1 ? transformed.length : exportAt
  const end = transformed.lastIndexOf('}', limit)
  if (end <= start) throw new Error(`ui clean room: could not find the end of ${label}`)
  return transformed.slice(start, end + 1)
}

/** The standalone clean-room function used by the PDF.js bundle and map. */
export function cleanRoomDispositionFunction(rootDir) {
  const source = readFileSync(resolve(rootDir, CLEAN_ROOM_DISPOSITION_REL), 'utf8')
  const transformed = transformSync(source, {
    loader: 'ts',
    format: 'esm',
    target: 'es2022',
    legalComments: 'none',
  }).code
  return extractFunctionDeclaration(transformed, PDF_FUNCTION_NAME, 'clean-room content-disposition parser')
}

function extractPdfLicenseHeader(source) {
  const match = /^\/\*[\s\S]*?\*\//.exec(source)
  if (!match) throw new Error('ui clean room: PDF.js content_disposition source has no license header')
  return match[0]
}

/** Replace the adapted filename parser in pdf.mjs and its map source content. */
export function transformPdfClientSource(source, sourceMapText, rootDir) {
  const start = source.indexOf(PDF_FUNCTION_NAME)
  const nextModule = source.indexOf(PDF_NEXT_MODULE_MARKER, start)
  if (start === -1 || nextModule === -1) {
    throw new Error('ui clean room: expected PDF.js filename parser and next-module marker; review the pinned pdfjs-dist version')
  }
  const functionEnd = source.lastIndexOf('}', nextModule)
  if (functionEnd <= start) throw new Error('ui clean room: could not locate the end of the PDF.js filename parser')

  const cleanFunction = cleanRoomDispositionFunction(rootDir)
  let patchedSource = `${source.slice(0, start)}${cleanFunction}${source.slice(functionEnd + 1)}`

  const map = JSON.parse(sourceMapText)
  if (!Array.isArray(map.sources) || !Array.isArray(map.sourcesContent)) {
    throw new Error('ui clean room: PDF.js source map has no sourcesContent')
  }
  const index = map.sources.findIndex(item => typeof item === 'string' && item.endsWith('/content_disposition.js'))
  if (index === -1) throw new Error('ui clean room: PDF.js source map lacks content_disposition.js')
  const licenseHeader = extractPdfLicenseHeader(map.sourcesContent[index])
  map.sourcesContent[index] = `${licenseHeader}\n\n// Clean-room Werden Science implementation (MIT).\n\n${cleanFunction}\nexport { getFilenameFromContentDispositionHeader };\n`
  if (Array.isArray(map.names)) {
    map.names = map.names.map(name => (typeof name === 'string' && OLD_PDF_PARSER_NAMES.has(name) ? 'local' : name))
  }
  const mapJson = JSON.stringify(map)
  if (FORBIDDEN_SHIPPED_MARKERS.some(marker => mapJson.includes(marker))) {
    throw new Error('ui clean room: an unresolved third-party attribution marker remains in the PDF.js source map')
  }

  patchedSource = patchedSource.replace(
    /^\/\/# sourceMappingURL=.*$/m,
    `//# sourceMappingURL=data:application/json;base64,${Buffer.from(mapJson, 'utf8').toString('base64')}`,
  )
  return { source: patchedSource, map }
}

/**
 * Esbuild plugins shared by scripts/build-client-bundles.mjs and the
 * ui-distribution-notices.mjs replay, so audited bytes equal shipped bytes.
 */
export function cleanRoomClientPlugins(rootDir) {
  const colorPath = resolve(rootDir, CLEAN_ROOM_COLOR_REL)
  return [
    {
      name: 'werden-clean-room-color',
      setup(build) {
        build.onResolve({ filter: /(?:^|[\\/])hsla-to-rgba\.mjs$/ }, args => {
          const resolveDir = toPosix(args.resolveDir)
          if (!/\/node_modules\/motion-dom\/(?:dist\/es|src)\//.test(resolveDir)) return undefined
          return { path: colorPath }
        })
      },
    },
    {
      name: 'werden-clean-room-content-disposition',
      setup(build) {
        build.onLoad({ filter: /[\\/]pdfjs-dist[\\/]build[\\/]pdf\.mjs$/ }, args => {
          const path = toPosix(args.path)
          if (!/\/node_modules\/pdfjs-dist\/build\/pdf\.mjs$/.test(path)) return undefined
          const source = readFileSync(args.path, 'utf8')
          const mapPath = `${args.path}.map`
          const mapText = readFileSync(mapPath, 'utf8')
          const transformed = transformPdfClientSource(source, mapText, rootDir)
          return { contents: transformed.source, loader: 'js' }
        })
      },
    },
  ]
}
