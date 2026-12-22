/**
 * Real-runtime E2E smoke test for `@werden-science/dsh-figure-studio` + local Tavotto sidecar.
 *
 * Verifies:
 *   1. Local `tavotto` detection via `tavotto doctor --json`
 *   2. Real `tavotto --desktop-sidecar --figures <dir>` launch + handshake
 *   3. Loopback iframe reverse proxy serving `/` and `/api/version`
 *   4. Nonce bootstrap (`POST /api/session/bootstrap`) with `Set-Cookie` SameSite=None; Secure rewrite
 *   5. Authenticated `/api/session/ping` using the rewritten session cookie
 *   6. Graceful stdin-EOF shutdown with zero orphan process on `dispose()`
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  probeTavotto,
  renderStandaloneTemplateScript,
  TavottoSidecarManager,
} from '../packages/experiment/figure-studio/lib/index.js'

const tempDir = mkdtempSync(join(tmpdir(), 'werden-tavotto-smoke-'))
const sidecar = new TavottoSidecarManager({ startupTimeoutMs: 30_000 })

try {
  const probe = await probeTavotto()
  console.log('[smoke:tavotto] probe:', JSON.stringify({
    installed: probe.installed,
    version: probe.version,
    source: probe.source,
    command: probe.command,
    degraded: probe.degraded,
  }))
  if (!probe.installed || probe.degraded) {
    console.log(JSON.stringify({ status: 'EXTERNAL_REQUIRED', reason: probe.reason }))
    process.exitCode = 2
  } else await checkSidecar()
} finally {
  await sidecar.dispose()
  rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}

async function checkSidecar() {

  // Seed one standalone Tavotto-ready Matplotlib script from our template library.
  const rendered = renderStandaloneTemplateScript({ templateId: 'multipanel_ab', journal: 'nature' })
  writeFileSync(join(tempDir, 'fig1_demo.py'), rendered.script, 'utf8')

  const started = await sidecar.start({ figuresDir: tempDir })
  console.log('[smoke:tavotto] started:', JSON.stringify({
    state: started.state,
    port: started.port,
    proxyPort: started.proxyPort,
    pid: started.pid,
    figuresDir: started.figuresDir,
  }))
  assert.equal(started.state, 'running')
  assert.ok(started.embedUrl && started.embedUrl.includes('#dnonce='), 'embedUrl must carry bootstrap nonce')
  assert.ok(started.proxyPort && started.port, 'both proxyPort and upstream port must be bound')

  const [baseUrl, hashPart] = started.embedUrl.split('#')
  const nonce = new URLSearchParams(hashPart ?? '').get('dnonce')
  assert.ok(nonce && nonce.length >= 20, 'valid bootstrap nonce required')

  // 1. Verify root HTML loads via loopback proxy
  const htmlRes = await fetch(baseUrl)
  assert.equal(htmlRes.status, 200, `GET ${baseUrl} must return 200`)
  const html = await htmlRes.text()
  assert.ok(/tavotto|<!doctype html>/i.test(html), 'root response must be Tavotto HTML shell')

  // 2. Verify /api/version via loopback proxy
  const verRes = await fetch(`${baseUrl}api/version`)
  assert.equal(verRes.status, 200, 'GET /api/version must return 200')
  const verJson = await verRes.json()
  console.log('[smoke:tavotto] /api/version:', JSON.stringify(verJson))

  // 3. Verify nonce bootstrap and SameSite=None; Secure cookie rewrite for iframe embedding
  const bootRes = await fetch(`${baseUrl}api/session/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nonce }),
  })
  assert.equal(bootRes.status, 200, 'POST /api/session/bootstrap must succeed')
  const setCookie = bootRes.headers.get('set-cookie') ?? ''
  assert.match(setCookie, /tavotto_session=/i, 'must issue tavotto_session cookie')
  assert.match(setCookie, /HttpOnly/i, 'must preserve HttpOnly')
  assert.match(setCookie, /SameSite=None/i, 'must rewrite SameSite for iframe compatibility')
  assert.match(setCookie, /Secure/i, 'must include Secure alongside SameSite=None on 127.0.0.1')

  // 4. Verify authenticated /api/session/ping works with the cookie
  const cookiePair = setCookie.split(';')[0]
  const pingRes = await fetch(`${baseUrl}api/session/ping`, {
    headers: { Cookie: cookiePair },
  })
  assert.equal(pingRes.status, 200, 'GET /api/session/ping must return 200 with session cookie')
  const pingJson = await pingRes.json()
  assert.equal(pingJson.ok, true)

  assert.equal(sidecar.snapshot().sessionEstablished, true, 'sidecar must mark sessionEstablished after bootstrap')

  // 5. Verify graceful shutdown
  const pid = started.pid
  await sidecar.dispose()
  assert.equal(sidecar.snapshot().state === 'running', false, 'sidecar must not stay running after dispose')
  if (pid) {
    let alive = true
    try {
      process.kill(pid, 0)
    } catch {
      alive = false
    }
    assert.equal(alive, false, `Tavotto PID ${pid} should exit after dispose()`)
  }

  console.log('[smoke:tavotto] ALL E2E CHECKS PASSED')
}
