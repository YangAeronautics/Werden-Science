import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Real-network acceptance, opt in with: node scripts/smoke-digup-download.mjs --download --source official
async function smoke(source) {
  const { createModelDownloads, modelManifest } = await import('../packages/retrieval/digup/src/download.ts')
  const folder = await mkdtemp(join(tmpdir(), 'werden-digup-download-'))
  const controller = new AbortController()
  const cancel = () => controller.abort()
  process.once('SIGINT', cancel)
  process.once('SIGTERM', cancel)
  try {
    // No cacheFolder: the production downloader fetches both packages into this new directory.
    const downloads = createModelDownloads(folder)
    try {
      const result = await downloads.download({ source }, controller.signal)
      if (result.degraded) throw new Error(result.reason ?? 'Download degraded')
      const verified = await downloads.verify(controller.signal)
      if (verified.length !== 2) throw new Error('Expected both verified model packages')
      return ['text', 'media'].map(id => {
        const file = modelManifest.find(item => item.id === id)
        const status = verified.find(item => item.id === id)
        if (!file || !status || status.state !== 'ready' || status.bytes !== file.bytes) {
          throw new Error(`${id} verification failed: ${status?.reason ?? status?.state ?? 'missing'}`)
        }
        return { id, name: file.name, bytes: status.bytes, sha256: file.sha256 }
      })
    } finally {
      await downloads.dispose()
    }
  } finally {
    process.off('SIGINT', cancel)
    process.off('SIGTERM', cancel)
    await rm(folder, { recursive: true, force: true })
  }
}

const args = process.argv.slice(2)
const source = args[2]
if (args.length !== 3 || args[0] !== '--download' || args[1] !== '--source' || !['official', 'mirror'].includes(source)) {
  console.error('EXTERNAL_REQUIRED: real download requires --download --source official|mirror (864676480 bytes).')
  process.exitCode = 2
} else {
  try {
    const packages = await smoke(source)
    console.log(JSON.stringify({ status: 'PASS', source, packages }))
  } catch (error) {
    console.error(JSON.stringify({ status: 'FAIL', source, reason: error instanceof Error ? error.message : String(error) }))
    process.exitCode = 1
  }
}
