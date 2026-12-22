#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateMarketRepo } from './validate-market.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function walkRegularFiles(dir, prefix = '') {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === '__pycache__' || entry.name.endsWith('.pyc')) continue
    const full = join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const st = lstatSync(full)
    if (st.isDirectory()) out.push(...walkRegularFiles(full, rel))
    else if (st.isFile()) out.push(rel)
  }
  return out.sort()
}

function buildDeterministicZip(packDir) {
  const files = walkRegularFiles(packDir)
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const rel of files) {
    const raw = readFileSync(join(packDir, rel))
    const comp = deflateRawSync(raw, { level: 9 })
    const nameBytes = Buffer.from(rel, 'utf8')
    const crc = crc32(raw)
    const lh = Buffer.alloc(30 + nameBytes.length)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(comp.length, 18)
    lh.writeUInt32LE(raw.length, 22)
    lh.writeUInt16LE(nameBytes.length, 26)
    nameBytes.copy(lh, 30)
    localParts.push(lh, comp)

    const ch = Buffer.alloc(46 + nameBytes.length)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(8, 10)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(comp.length, 20)
    ch.writeUInt32LE(raw.length, 24)
    ch.writeUInt16LE(nameBytes.length, 28)
    ch.writeUInt32LE(offset, 42)
    nameBytes.copy(ch, 46)
    centralParts.push(ch)
    offset += lh.length + comp.length
  }
  const centralSize = centralParts.reduce((n, b) => n + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, ...centralParts, eocd])
}

export function buildMarketCatalog(rootDir = ROOT, repo = 'YangAeronautics/werden-science-agents', options = {}) {
  const emitZip = options.emitZip !== false
  validateMarketRepo(rootDir)
  const packsDir = join(rootDir, 'packs')
  const distDir = join(rootDir, 'dist')
  if (emitZip) mkdirSync(distDir, { recursive: true })

  const packs = []
  if (existsSync(packsDir)) {
    for (const entry of readdirSync(packsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const packDir = join(packsDir, entry.name)
      const meta = JSON.parse(readFileSync(join(packDir, 'pack.json'), 'utf8'))
      const files = walkRegularFiles(packDir)
      const hashes = files.map(rel => ({
        path: rel,
        sha256: createHash('sha256').update(readFileSync(join(packDir, rel))).digest('hex'),
      }))
      const manifestSha256 = createHash('sha256').update(JSON.stringify(hashes)).digest('hex')

      const datasets = []
      const dsRoot = join(packDir, 'datasets')
      if (existsSync(dsRoot)) {
        for (const dsEntry of readdirSync(dsRoot, { withFileTypes: true })) {
          if (!dsEntry.isDirectory() || dsEntry.name.startsWith('.')) continue
          const dsDir = join(dsRoot, dsEntry.name)
          const dsMeta = JSON.parse(readFileSync(join(dsDir, 'dataset.json'), 'utf8'))
          const dsFiles = walkRegularFiles(dsDir)
          datasets.push({
            id: dsEntry.name,
            name: dsMeta.name,
            category: dsMeta.category || meta.category,
            sizeLabel: dsMeta.sizeLabel || '见 README.md',
            license: dsMeta.license || meta.license,
            containsHumanOrPrivateData: Boolean(dsMeta.containsHumanOrPrivateData),
            summary: dsMeta.summary,
            fileCount: dsFiles.length,
            cliCount: dsFiles.filter(f => f.startsWith('cli/')).length,
          })
        }
      }

      const agents = []
      const agRoot = join(packDir, 'agents')
      if (existsSync(agRoot)) {
        for (const agFile of readdirSync(agRoot).filter(n => n.endsWith('.md')).sort()) {
          const text = readFileSync(join(agRoot, agFile), 'utf8')
          const getField = key => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim()?.replace(/^["']|["']$/g, '') ?? ''
          const id = getField('id')
          const parent = getField('parentAgentId')
          agents.push({
            id,
            name: getField('name') || id,
            role: getField('role') || '科研分身',
            depthHint: parent && parent !== 'werden-supervisor' ? 'L2' : 'L1',
            readOnlyAuditor: /-(?:auditor|referee)$/.test(id),
          })
        }
      }

      const skills = []
      const skRoot = join(packDir, 'skills')
      if (existsSync(skRoot)) {
        for (const skEntry of readdirSync(skRoot, { withFileTypes: true })) {
          if (!skEntry.isDirectory() || skEntry.name.startsWith('.')) continue
          const skText = readFileSync(join(skRoot, skEntry.name, 'SKILL.md'), 'utf8')
          const name = /^name:\s*(.+)$/m.exec(skText)?.[1]?.trim() || skEntry.name
          const description = /^description:\s*(.+)$/m.exec(skText)?.[1]?.trim() || ''
          skills.push({ id: skEntry.name, name, description })
        }
      }

      let zipRelPath
      if (emitZip) {
        const zipBytes = buildDeterministicZip(packDir)
        zipRelPath = `dist/${meta.id}.zip`
        writeFileSync(join(rootDir, zipRelPath), zipBytes)
      }

      packs.push({
        packId: meta.id,
        name: meta.name,
        version: meta.version,
        author: meta.author,
        license: meta.license,
        category: meta.category,
        summary: meta.summary,
        tags: Array.isArray(meta.tags) ? meta.tags : [],
        manifestSha256,
        ...(zipRelPath ? { zipRelPath } : {}),
        datasets,
        agents,
        skills,
      })
    }
  }

  const catalog = {
    schemaVersion: 1,
    repo,
    generatedAt: new Date().toISOString(),
    packs,
  }
  writeFileSync(join(rootDir, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n', 'utf8')
  return catalog
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const emitZip = !process.argv.includes('--no-zip')
  const catalog = buildMarketCatalog(ROOT, 'YangAeronautics/werden-science-agents', { emitZip })
  console.log(`Built catalog.json with ${catalog.packs.length} packs (emitZip=${emitZip}).`)
}
