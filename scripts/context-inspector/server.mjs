/**
 * Werden-Science Context & Skill Live Inspector Server
 *
 * Reads all personas, cordis.patch.yml, SpecialistDomains, ContextContributors,
 * and SKILL.md files directly from disk on every request — zero hardcoding.
 * Watches source directories and broadcasts SSE reload events when files change.
 *
 * Usage:
 *   pnpm run inspect:context
 *   node scripts/context-inspector/server.mjs --port 4179
 *   node scripts/context-inspector/server.mjs --export ./context-snapshot.html
 */

import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectWorkspaceContext, readRepoTextFile } from './collector.mjs'

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, '../..')
const HTML_PATH = join(import.meta.dirname, 'index.html')

const WATCH_DIRS = [
  'packages/core/skills/skills',
  'packages/core/contracts/src',
  'packages/core/agents/src',
  'packages/core/workspace/src',
  'packages/bundle/science',
  'packages/literature/core/src',
  'packages/literature/scansci/src',
  'packages/ideation/core/src',
  'packages/experiment/core/src',
  'packages/experiment/figure-studio/src',
  'packages/manuscript/core/src',
  'packages/math/core/src',
  'packages/global/knowledge/src',
]

function jsonResponse(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

export function exportStaticHtml(outPath, repoRoot = DEFAULT_REPO_ROOT) {
  const html = readFileSync(HTML_PATH, 'utf8')
  const data = collectWorkspaceContext(repoRoot)
  const serialized = JSON.stringify(data).replaceAll('<', '\\u003c')
  const injected = html.replace(
    '<!--__STATIC_SNAPSHOT_PLACEHOLDER__-->',
    `<script>window.__STATIC_SNAPSHOT__ = ${serialized};</script>`,
  )
  const absOut = resolve(outPath)
  mkdirSync(dirname(absOut), { recursive: true })
  writeFileSync(absOut, injected, 'utf8')
  return { outPath: absOut, counts: data.counts }
}

export function createContextInspectorServer(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT)
  const enableWatch = options.watch !== false
  const sseClients = new Set()
  const watchers = []
  let debounceTimer = null

  function broadcast(event) {
    const payload = `data: ${JSON.stringify(event)}\n\n`
    for (const client of sseClients) {
      try {
        client.write(payload)
      } catch {
        sseClients.delete(client)
      }
    }
  }

  if (enableWatch) {
    for (const relDir of WATCH_DIRS) {
      const absDir = join(repoRoot, relDir)
      if (!existsSync(absDir)) continue
      try {
        const watcher = watch(absDir, { recursive: true, persistent: false }, (_eventType, filename) => {
          if (debounceTimer) clearTimeout(debounceTimer)
          debounceTimer = setTimeout(() => {
            debounceTimer = null
            broadcast({
              type: 'reload',
              dir: relDir,
              file: filename ? String(filename).replaceAll('\\', '/') : null,
              at: new Date().toISOString(),
            })
          }, 220)
        })
        watcher.on('error', () => {
          // Non-fatal watch error on platform/transient rename; keep server alive.
        })
        watchers.push(watcher)
      } catch {
        // Ignore directories that cannot be recursively watched on restricted FS.
      }
    }
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      try {
        const html = readFileSync(HTML_PATH, 'utf8')
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        })
        res.end(html)
      } catch (err) {
        jsonResponse(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/data') {
      try {
        const data = collectWorkspaceContext(repoRoot)
        jsonResponse(res, 200, data)
      } catch (err) {
        jsonResponse(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/file') {
      const rel = url.searchParams.get('path') ?? ''
      try {
        const fileData = readRepoTextFile(repoRoot, rel)
        jsonResponse(res, 200, fileData)
      } catch (err) {
        jsonResponse(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      })
      res.write(`data: ${JSON.stringify({ type: 'connected', at: new Date().toISOString() })}\n\n`)
      sseClients.add(res)
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n')
        } catch {
          clearInterval(keepAlive)
          sseClients.delete(res)
        }
      }, 25_000)
      req.on('close', () => {
        clearInterval(keepAlive)
        sseClients.delete(res)
      })
      return
    }

    jsonResponse(res, 404, { error: 'Not found' })
  })

  const close = async () => {
    if (debounceTimer) clearTimeout(debounceTimer)
    for (const w of watchers) w.close()
    watchers.length = 0
    for (const client of sseClients) client.end()
    sseClients.clear()
    await new Promise((resolveClose, rejectClose) => {
      server.close(err => (err ? rejectClose(err) : resolveClose()))
    })
  }

  return { server, close }
}

function parseCliArgs(argv) {
  const out = { port: 4179, host: '127.0.0.1', exportPath: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if ((a === '--port' || a === '-p') && argv[i + 1]) out.port = Number(argv[++i])
    else if (a === '--host' && argv[i + 1]) out.host = argv[++i]
    else if (a === '--export' && argv[i + 1]) out.exportPath = argv[++i]
  }
  return out
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2))
  if (args.exportPath) {
    const result = exportStaticHtml(args.exportPath)
    console.log(`Exported static context inspector to ${result.outPath} (${result.counts.presets} presets, ${result.counts.totalSkills} skills).`)
    process.exit(0)
  }

  const { server, close } = createContextInspectorServer()
  server.listen(args.port, args.host, () => {
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : args.port
    console.log(`Werden Context & Skill Inspector running at http://${args.host}:${port}`)
    console.log('Watching source files for live updates. Press Ctrl+C to stop.')
  })

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      void close().finally(() => process.exit(0))
    })
  }
}
