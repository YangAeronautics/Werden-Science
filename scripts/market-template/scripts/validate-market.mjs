#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PACKS_DIR = join(ROOT, 'packs')
const RAW_MICRODATA_EXTS = new Set(['.dta', '.sav', '.sas7bdat', '.xpt', '.zsav'])
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9]{20,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
]
const PERSONAL_PATH_RE = /(?:[A-Za-z]:\\Users\\[^\\\s"'`]+|\/Users\/[^/\s"'`]+|\/home\/[^/\s"'`]+)/

function walkFiles(dir, prefix = '') {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === '__pycache__' || entry.name.endsWith('.pyc')) continue
    const full = join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const st = lstatSync(full)
    if (st.isSymbolicLink()) throw new Error(`禁止包含符号链接: ${rel}`)
    if (st.isDirectory()) out.push(...walkFiles(full, rel))
    else if (st.isFile()) out.push({ rel, full, size: st.size })
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel))
}

export function validateMarketRepo(rootDir = ROOT) {
  const packsDir = join(rootDir, 'packs')
  if (!existsSync(packsDir)) return { valid: true, packCount: 0, packs: [] }
  const summaries = []
  for (const entry of readdirSync(packsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const packDir = join(packsDir, entry.name)
    const packJsonPath = join(packDir, 'pack.json')
    if (!existsSync(packJsonPath)) throw new Error(`${entry.name}: 缺少 pack.json`)
    const meta = JSON.parse(readFileSync(packJsonPath, 'utf8'))
    if (meta.id !== entry.name) throw new Error(`${entry.name}: pack.json id (${meta.id}) 与目录名不一致`)
    if (!meta.license || typeof meta.license !== 'string') throw new Error(`${entry.name}: 缺少 SPDX license`)

    const files = walkFiles(packDir)
    const hashes = []
    for (const f of files) {
      const ext = extname(f.rel).toLowerCase()
      if (RAW_MICRODATA_EXTS.has(ext)) {
        throw new Error(`${entry.name}: 检出受限原始微数据文件 ${f.rel}，严禁入库`)
      }
      if (f.size > 2 * 1024 * 1024) {
        throw new Error(`${entry.name}: 单文件超过 2 MiB 上限 (${f.rel})`)
      }
      const bytes = readFileSync(f.full)
      const text = bytes.toString('utf8')
      for (const re of SECRET_PATTERNS) {
        if (re.test(text)) throw new Error(`${entry.name}: 在 ${f.rel} 中检出疑似密钥凭据`)
      }
      if (PERSONAL_PATH_RE.test(text)) {
        throw new Error(`${entry.name}: 在 ${f.rel} 中检出本机个人绝对路径`)
      }
      hashes.push({ path: f.rel, sha256: createHash('sha256').update(bytes).digest('hex') })
    }

    // Verify paired read-only auditor if agents/ contains explorer/experimenter
    const agentsDir = join(packDir, 'agents')
    if (existsSync(agentsDir)) {
      const mdFiles = readdirSync(agentsDir).filter(n => n.endsWith('.md'))
      let hasExplorer = false
      let hasReadOnlyAuditor = false
      for (const mdName of mdFiles) {
        const md = readFileSync(join(agentsDir, mdName), 'utf8')
        if (/baseBuiltinId:\s*werden-(?:experiment|ideation)\b/.test(md) && /mode:\s*subagent\b/.test(md)) {
          hasExplorer = true
        }
        if (/id:\s*[a-z0-9-]+-(?:auditor|referee)\b/.test(md) && /default:\s*restrict\b/.test(md)) {
          hasReadOnlyAuditor = true
        }
      }
      if (hasExplorer && !hasReadOnlyAuditor) {
        throw new Error(`${entry.name}: 含实验/探索子智能体的团队必须配对 default: restrict 的只读 -auditor 子智能体`)
      }
    }

    const manifestSha256 = createHash('sha256').update(JSON.stringify(hashes)).digest('hex')
    summaries.push({ packId: meta.id, name: meta.name, manifestSha256, fileCount: files.length })
  }
  return { valid: true, packCount: summaries.length, packs: summaries }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = validateMarketRepo(ROOT)
  console.log(JSON.stringify(report, null, 2))
}
