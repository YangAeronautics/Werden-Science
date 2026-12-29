import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { TopicRecord } from './index.ts'
import type { ObjectStore } from './objects.ts'

export type TopicExportLayout = 'flat' | 'medical-01-08'
export interface TopicExportOptions {
  readonly layout?: TopicExportLayout
}

const RESTRICTED_MICRODATA_RE = /\.(?:dta|sav|sas7bdat|xpt|zsav)$/i
const INTERNAL_WORKING_FILE_RE = /(?:^|[/\\])(?:working|scratch|_internal|\.werden)[/\\]|(?:\.working\.log$)/i

const MEDICAL_SUBMISSION_FOLDERS = [
  '01-研究方案',
  '02-变量字典与纳排记录',
  '03-统计分析代码',
  '04-审计与质量核查报告',
  '05-论文图表',
  '06-三线表',
  '07-论文正文与补充材料',
  '08-投稿材料',
] as const

function checkDirectory(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) {
    throw new HarnessError('交付包目录不可写入', 'INVALID_EXPORT_DIRECTORY')
  }
}

function classifyMedicalFolder(kind: string, filename: string): typeof MEDICAL_SUBMISSION_FOLDERS[number] {
  const lower = filename.toLowerCase()
  if (lower.includes('strobe') || lower.includes('tripod') || lower.includes('checklist') || lower.includes('cover')) {
    return '08-投稿材料'
  }
  if (lower.includes('audit') || lower.includes('审计') || kind === 'review') {
    return '04-审计与质量核查报告'
  }
  switch (kind) {
    case 'survey':
    case 'idea':
      return '01-研究方案'
    case 'dataset':
      return '02-变量字典与纳排记录'
    case 'experiment':
      return lower.endsWith('.py') || lower.endsWith('.r') || lower.endsWith('.sh') || lower.includes('protocol') || lower.includes('experiment')
        ? '03-统计分析代码'
        : '04-审计与质量核查报告'
    case 'figure':
      return '05-论文图表'
    case 'table':
      return '06-三线表'
    case 'manuscript':
      return '07-论文正文与补充材料'
    default:
      return '08-投稿材料'
  }
}

/** Export a readable preview and publication binary assets (figures/PDFs/PNGs) of each mounted object. Preserve unrelated files in existing topic directories. */
export async function exportTopicDeliverables(
  directory: string,
  topic: TopicRecord,
  objects: ObjectStore,
  titles: ReadonlyMap<string, string>,
  options: TopicExportOptions = {},
) {
  const layout: TopicExportLayout = options.layout === 'medical-01-08' ? 'medical-01-08' : 'flat'
  const rows = await objects.list(topic.id)
  const exports = await Promise.all(
    rows.map(async row => ({
      row,
      ...(await objects.readDeliverable(row.id, undefined, true)),
      binaryAssets: typeof objects.readBinaryAssets === 'function' ? await objects.readBinaryAssets(row.id) : [],
    })),
  )
  const contents = new Map<string, string | Buffer>()
  const overview = [`# ${topic.title}`, topic.summary ?? '', '## 课题对象']
  const filteredOut: string[] = []

  if (layout === 'medical-01-08') {
    const folderCounts = new Map<string, number>(MEDICAL_SUBMISSION_FOLDERS.map(f => [f, 0]))
    for (const [index, item] of exports.entries()) {
      const title = (titles.get(item.row.id) || item.row.id).replace(/[\r\n]/g, ' ')
      const safeTitle = [...title.replace(/[^\p{L}\p{N}_-]+/gu, '-')].slice(0, 48).join('').replace(/^-+|-+$/g, '') || item.row.id
      const prefix = `${String(index + 1).padStart(2, '0')}-${safeTitle}`
      const exportedNames: string[] = []

      for (const [i, file] of item.files.entries()) {
        if (RESTRICTED_MICRODATA_RE.test(file.name) || INTERNAL_WORKING_FILE_RE.test(file.name)) {
          filteredOut.push(file.name)
          continue
        }
        const folder = classifyMedicalFolder(item.kind, file.name)
        const rel = `${folder}/${prefix}-${i + 1}-${basename(file.name)}`
        contents.set(rel, file.text)
        folderCounts.set(folder, (folderCounts.get(folder) ?? 0) + 1)
        exportedNames.push(rel)
      }
      for (const [i, asset] of item.binaryAssets.entries()) {
        if (RESTRICTED_MICRODATA_RE.test(asset.name) || INTERNAL_WORKING_FILE_RE.test(asset.name)) {
          filteredOut.push(asset.name)
          continue
        }
        const folder = classifyMedicalFolder(item.kind, asset.name)
        const rel = `${folder}/${prefix}-asset-${i + 1}-${basename(asset.name)}`
        contents.set(rel, asset.bytes)
        folderCounts.set(folder, (folderCounts.get(folder) ?? 0) + 1)
        exportedNames.push(rel)
      }
      overview.push(`- ${title} (${item.kind}) · ${exportedNames.length ? exportedNames.join('、') : '暂无可导出内容'}`)
    }
    for (const folder of MEDICAL_SUBMISSION_FOLDERS) {
      if ((folderCounts.get(folder) ?? 0) === 0) {
        contents.set(`${folder}/README.md`, `# ${folder}\n\n当前课题在此分册尚无已冻结或草稿产物。\n`)
      }
    }
    contents.set(
      '08-投稿材料/00-交付物合规与脱敏清单.md',
      [
        `# ${topic.title} — 01–08 投稿交付包清单`,
        '- 原始受限个体微数据（`.dta / .sav / .sas7bdat / .xpt`）：**已物理排除（0 个个体级微数据文件进入交付包）**',
        '- 内部试错工作日志（`working/`）：**已过滤隔离**',
        ...(filteredOut.length > 0 ? [`- 本次自动拦截排除条目数：${filteredOut.length}`] : []),
        '',
      ].join('\n'),
    )
  } else {
    for (const [index, item] of exports.entries()) {
      const title = (titles.get(item.row.id) || item.row.id).replace(/[\r\n]/g, ' ')
      const safeTitle = [...title.replace(/[^\p{L}\p{N}_-]+/gu, '-')].slice(0, 48).join('').replace(/^-+|-+$/g, '') || item.row.id
      const prefix = `${String(index + 1).padStart(2, '0')}-${safeTitle}`
      const textNames = item.files
        .filter(file => !RESTRICTED_MICRODATA_RE.test(file.name))
        .map((file, i) => {
          const name = `${prefix}-${i + 1}-${basename(file.name)}`
          contents.set(name, file.text)
          return name
        })
      const assetNames = item.binaryAssets
        .filter(asset => !RESTRICTED_MICRODATA_RE.test(asset.name))
        .map((asset, i) => {
          const name = `${prefix}-asset-${i + 1}-${basename(asset.name)}`
          contents.set(name, asset.bytes)
          return name
        })
      const names = [...textNames, ...assetNames]
      overview.push(`- ${title} (${item.kind}) · ${names.length ? names.join('、') : '暂无可导出内容'}`)
    }
  }

  contents.set('00-课题总览.md', overview.filter(Boolean).join('\n\n') + '\n')
  checkDirectory(dirname(directory))
  checkDirectory(directory)
  mkdirSync(directory, { recursive: true })
  for (const [name, content] of contents) {
    const target = join(directory, name)
    checkDirectory(dirname(target))
    mkdirSync(dirname(target), { recursive: true })
    const temp = join(dirname(target), `.export-${randomUUID()}`)
    try {
      if (typeof content === 'string') {
        writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx' })
      } else {
        writeFileSync(temp, content, { flag: 'wx' })
      }
      renameSync(temp, target)
    } finally {
      rmSync(temp, { force: true })
    }
  }
  return { directory, layout, files: [...contents.keys()].sort(), ...(filteredOut.length ? { filteredOut } : {}) }
}
