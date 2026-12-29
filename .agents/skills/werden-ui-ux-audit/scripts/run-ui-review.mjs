#!/usr/bin/env node
/**
 * 一键编排：静态预检 → 真机严格 UI/UX 审查 → 全界面遍历（默认按序串行）。
 * 不修改源码；用于 skill 快速执行仓库内的 scripts/ui-*.mjs。
 *
 * 用法（仓库根目录或任意目录均可，脚本会自动寻找仓库根）：
 *   node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs --profile werden-dev --mode all
 *   node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs --mode static
 *   node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs --mode audit --strict
 *   node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs --mode tour
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

function findRepoRoot(start) {
  let dir = path.resolve(start)
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'scripts', 'ui-aesthetic-audit.mjs')) && fs.existsSync(path.join(dir, 'scripts', 'ui-coverage-tour.mjs'))) {
      return dir
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error('未找到 Werden-Science 仓库根（缺少 scripts/ui-aesthetic-audit.mjs）')
}

function argValue(name, fallback = undefined) {
  const idx = process.argv.indexOf(name)
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) return process.argv[idx + 1]
  return fallback
}

function hasFlag(name) {
  return process.argv.includes(name)
}

const help = `用法: node .agents/skills/werden-ui-ux-audit/scripts/run-ui-review.mjs [选项]

选项:
  --mode <static|audit|tour|all>  运行模式（默认 all：static → audit → tour）
  --profile <name>                werden-dev 等 profile（默认 werden-dev）；从该 profile 的 web.out.log 取 URL
  --dsh-home <dir>                DSH home（默认 $DSH_HOME 或 ~/.dsh；透传给 audit / tour）
  --url <url>                     显式传入带 token 的实例 URL（仅 audit / tour）
  --out-audit <dir>               审查输出目录（默认 .tmp/ui-audit）
  --out-tour <dir>                遍历输出目录（默认 .tmp/ui-tour）
  --out-static <dir>              静态预检输出目录（默认 .tmp/ui-audit-static）
  --strict                        审查模式强制严格退出（all/audit 默认开启）
  --sheet-tiles <n>               每板屏数（默认 6）
  --sheet-cols <n>                每板列数（默认 2）
  --sheet-width <px>              每屏缩略宽度（默认 640）
  --sheet-max-dim <px>            单板最长边上限（默认 1568）
  -h, --help                      显示帮助
`

const mode = argValue('--mode', 'all')
if (hasFlag('-h') || hasFlag('--help') || !['static', 'audit', 'tour', 'all'].includes(mode)) {
  console.log(help)
  process.exit(hasFlag('-h') || hasFlag('--help') ? 0 : 1)
}

const root = findRepoRoot(HERE)
const profile = argValue('--profile', 'werden-dev')
const dshHome = argValue('--dsh-home', process.env.DSH_HOME || '')
const url = argValue('--url')
const outStatic = argValue('--out-static', path.join(root, '.tmp', 'ui-audit-static'))
const outAudit = argValue('--out-audit', path.join(root, '.tmp', 'ui-audit'))
const outTour = argValue('--out-tour', path.join(root, '.tmp', 'ui-tour'))
const sheetOpts = [
  '--sheet-cols', argValue('--sheet-cols', '2'),
  '--sheet-width', argValue('--sheet-width', '640'),
  '--sheet-tiles', argValue('--sheet-tiles', '6'),
  '--sheet-max-dim', argValue('--sheet-max-dim', '1568'),
]

const steps = []
if (mode === 'static' || mode === 'all') {
  steps.push({
    name: '静态预检',
    args: ['scripts/ui-aesthetic-audit.mjs', '--static-only', '--out', outStatic],
  })
}
if (mode === 'audit' || mode === 'all') {
  const args = ['scripts/ui-aesthetic-audit.mjs', '--out', outAudit, ...sheetOpts]
  if (url) args.push('--url', url)
  else args.push('--profile', profile)
  if (!url && dshHome) args.push('--dsh-home', dshHome)
  if (hasFlag('--strict') || mode === 'all') args.push('--strict')
  steps.push({ name: '真机 UI/UX 严格审查', args })
}
if (mode === 'tour' || mode === 'all') {
  const args = ['scripts/ui-coverage-tour.mjs', '--out', outTour, ...sheetOpts]
  if (url) args.push('--url', url)
  else args.push('--profile', profile)
  if (!url && dshHome) args.push('--dsh-home', dshHome)
  steps.push({ name: '全界面只读遍历', args })
}

const started = Date.now()
for (const step of steps) {
  console.log(`\n=== [${step.name}] node ${step.args.join(' ')} ===`)
  const res = spawnSync(process.execPath, step.args, { cwd: root, stdio: 'inherit', env: process.env })
  if (res.status !== 0) {
    console.error(`\n[FAIL] ${step.name} 退出码 ${res.status ?? 'null'}（耗时 ${Math.round((Date.now() - started) / 1000)}s）`)
    process.exit(res.status ?? 1)
  }
}

console.log(`\n=== 全部步骤完成（${Math.round((Date.now() - started) / 1000)}s）===`)
if (mode === 'static' || mode === 'all') console.log(`静态预检：${path.join(outStatic, 'summary.md')}`)
if (mode === 'audit' || mode === 'all') console.log(`审美审查：${path.join(outAudit, 'summary.md')} / 分册索引 ${path.join(outAudit, 'contact-sheet-index.md')}`)
if (mode === 'tour' || mode === 'all') console.log(`全界面遍历：${path.join(outTour, 'summary.md')} / 分册索引 ${path.join(outTour, 'contact-sheet-index.md')}`)
