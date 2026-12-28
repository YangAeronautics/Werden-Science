import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  analyzeCopySamples,
  classifyNegativeLists,
  computePrincipleScores,
  parseChroma,
  parseLightness,
  scanClientStaticSources,
  scanClientVisibleCopy,
  stripCommentsKeepLines,
} from '../ui-aesthetic-audit.mjs'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-ui-audit-test-'))
  tempDirs.push(dir)
  return dir
}

function writeFixture(root: string, rel: string, content: string): void {
  const abs = join(root, ...rel.split('/'))
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, content, 'utf8')
}

describe('ui-aesthetic-audit pure helpers', () => {
  it('stripCommentsKeepLines removes comments while preserving line numbers and URLs', () => {
    const input = [
      'const url = "https://example.com/a" // trailing',
      '/* block',
      '   color: #fff;',
      '*/',
      'const ok = 1',
    ].join('\n')
    const out = stripCommentsKeepLines(input)
    expect(out.split('\n')).toHaveLength(5)
    expect(out).toContain('https://example.com/a')
    expect(out).not.toContain('trailing')
    expect(out).not.toContain('#fff')
    expect(out).toContain('const ok = 1')
  })

  it('analyzeCopySamples detects raw jargon, raw metric keys and unit issues but skips empty/allowlisted copy', () => {
    const findings = analyzeCopySamples([
      { page: '空页', text: '   ' },
      {
        page: '能力市场',
        text: '状态 degraded，校验 SHA-256: abc，平均 3 分，大小 12 KiB，nodecount 未映射，错误 COMMUNITY_TIMEOUT',
        screenshot: 'market.jpg',
      },
      {
        page: '技术详情折叠区',
        text: '正常正文内容，不含内部黑话',
      },
      {
        page: '未登录页',
        text: 'OIDC 统一登录入口',
      },
    ])

    const byRuleAndPage = new Map(findings.map(f => [`${f.page}:${f.title}`, f]))
    expect(findings.every(f => f.ruleId === 'P7')).toBe(true)
    expect(byRuleAndPage.get('能力市场:文案黑话/内部实现直出：raw-degraded')?.severity).toBe('P1')
    expect(byRuleAndPage.get('能力市场:文案黑话/内部实现直出：raw-sha256')?.screenshot).toBe('market.jpg')
    expect(byRuleAndPage.get('能力市场:文案黑话/内部实现直出：raw-error-code')).toBeTruthy()
    expect(byRuleAndPage.get('能力市场:文案黑话/内部实现直出：raw-metric-key')).toBeTruthy()
    expect(byRuleAndPage.get('能力市场:文案黑话/内部实现直出：unit-kib')).toBeTruthy()
    expect(byRuleAndPage.get('能力市场:文案黑话/内部实现直出：unit-minute-abbr')).toBeTruthy()
    expect(findings.some(f => f.page === '空页')).toBe(false)
    expect(findings.some(f => f.page === '技术详情折叠区')).toBe(false)
    expect(byRuleAndPage.get('未登录页:文案黑话/内部实现直出：raw-oidc')?.severity).toBe('P2')
  })

  it('analyzeCopySamples deduplicates repeated identical snippets within one sample', () => {
    const findings = analyzeCopySamples([
      { page: '重复页', text: 'degraded degraded degraded' },
    ])
    const degraded = findings.find(f => f.title.endsWith('raw-degraded'))
    expect(degraded).toBeTruthy()
    expect(degraded!.measured).toHaveLength(1)
  })

  it('parseLightness and parseChroma parse oklch and fallback rgb inputs safely', () => {
    expect(parseLightness('oklch(0.956 0.004 264)')).toBeCloseTo(0.956, 4)
    expect(parseChroma('oklch(0.956 0.004 264)')).toBeCloseTo(0.004, 4)
    expect(parseLightness('rgb(255, 255, 255)')).toBeCloseTo(1, 2)
    expect(parseLightness('rgb(0, 0, 0)')).toBeCloseTo(0, 2)
    expect(parseLightness('transparent')).toBeNull()
    expect(parseLightness(null)).toBeNull()
    expect(parseChroma('rgb(255, 255, 255)')).toBeNull()
  })

  it('computePrincipleScores weights P0/P1/P2 and always reports all 8 principles', () => {
    const scores = computePrincipleScores([
      { ruleId: 'P2', severity: 'P1' },
      { ruleId: 'P2', severity: 'P2' },
      { ruleId: 'P6', severity: 'P0' },
      { ruleId: 'P6', severity: 'P0' },
      { ruleId: 'P6', severity: 'P0' },
      { ruleId: 'P6', severity: 'P0' },
    ])
    expect(Object.keys(scores)).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'])
    expect(scores.P1.score).toBe(100)
    expect(scores.P2.score).toBe(84)
    expect(scores.P2.counts).toEqual({ p0: 0, p1: 1, p2: 1, total: 2 })
    expect(scores.P6.score).toBe(0)
  })

  it('scanClientStaticSources detects !important, raw colors, bare :root, and unscoped compiled CSS', () => {
    const root = makeTempRoot()
    writeFixture(
      root,
      'packages/client/demo/src/bad.css',
      [
        ':root { --x: 1; }',
        '.a { color: #123456; animation: spin !important; }',
        '/* comment with #abcdef and !important are ignored */',
      ].join('\n'),
    )
    writeFixture(
      root,
      'packages/client/demo/src/clean.tsx',
      'export const x = "ok" // color: #fff\n',
    )
    writeFixture(
      root,
      'packages/client/demo/lib/werden.css',
      '.leaked-selector { color: red; }\n',
    )

    const result = scanClientStaticSources(root)
    expect(result.scannedFiles).toBe(2)
    expect(result.compiledCssFiles).toBe(1)
    const titles = result.findings.map(f => `${f.page}:${f.title}`)
    expect(titles).toContain('源码静态检查:源码中出现 !important 覆盖')
    expect(result.findings.some(f => f.location === 'packages/client/demo/src/bad.css' && f.ruleId === 'P2')).toBe(true)
    expect(result.findings.some(f => f.location === 'packages/client/demo/src/clean.tsx')).toBe(false)
    expect(titles.some(t => t.includes('编译后客户端 CSS 作用域泄漏'))).toBe(true)
    expect(result.hasReducedMotion).toBe(false)
    expect(titles).toContain('源码静态检查:未声明 prefers-reduced-motion 动效降级规则')
  })

  it('scanClientStaticSources recognizes prefers-reduced-motion rules without false warnings', () => {
    const root = makeTempRoot()
    writeFixture(
      root,
      'packages/client/demo/src/motion.css',
      '@media (prefers-reduced-motion: reduce) { .x { transition: none; } }\n',
    )
    const result = scanClientStaticSources(root)
    expect(result.hasReducedMotion).toBe(true)
    expect(result.findings.some(f => f.title.includes('prefers-reduced-motion'))).toBe(false)
  })

  it('scanClientVisibleCopy flags raw jargon in Chinese copy outside <details> but ignores code, template interpolations and details blocks', () => {
    const root = makeTempRoot()
    writeFixture(
      root,
      'packages/client/demo/src/panel.tsx',
      [
        'export function Panel({ degraded }: { degraded: number }) {',
        '  const msg = `降级 ${degraded} 次`',
        '  return (',
        '    <div>',
        '      <p>本地 workshop/ 目录暂无草稿包</p>',
        '      <p>脱敏打包结果（SHA-256: {"{sha}"}）</p>',
        '      <details><summary>技术详情</summary><p>SHA-256: abc</p></details>',
        '      <span title={`包校验摘要 1234…（完整 SHA-256 见导入预览）`}>ok</span>',
        '      <span>{msg}</span>',
        '      {(() => { const t = q(`[data-turn="${id.replace(/["\\\\]/g, "\\\\$&")}"]`)',
        '        if (data.degraded) return <p role="alert">正常文案</p>',
        '        return null })()}',
        '      <p>来源：{src} · 许可证：{license} · SHA-256：{hash}</p>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
    )
    writeFixture(
      root,
      'packages/client/demo/src/clean.tsx',
      [
        'export const clean = (degraded: boolean) => degraded ? "已降级" : "正常"',
        'export const Widget = () => <div><details><summary>技术详情</summary><p>SHA-256: 123</p></details></div>',
      ].join('\n'),
    )

    const result = scanClientVisibleCopy(root)
    expect(result.scannedFiles).toBe(2)
    const locs = result.findings.map(f => `${f.location}:${f.title}`)
    expect(locs).toContain('packages/client/demo/src/panel.tsx:5:源码可见文案黑话/内部实现直出：raw-workshop-path')
    expect(locs).toContain('packages/client/demo/src/panel.tsx:6:源码可见文案黑话/内部实现直出：raw-sha256')
    expect(locs).toContain('packages/client/demo/src/panel.tsx:8:源码可见文案黑话/内部实现直出：raw-sha256')
    expect(locs).toContain('packages/client/demo/src/panel.tsx:13:源码可见文案黑话/内部实现直出：raw-sha256')
    expect(result.findings.some(f => f.location.startsWith('packages/client/demo/src/panel.tsx:2'))).toBe(false)
    expect(result.findings.some(f => f.location.startsWith('packages/client/demo/src/panel.tsx:7'))).toBe(false)
    expect(result.findings.some(f => f.location.startsWith('packages/client/demo/src/panel.tsx:10'))).toBe(false)
    expect(result.findings.some(f => f.location.startsWith('packages/client/demo/src/clean.tsx'))).toBe(false)
  })

  it('classifyNegativeLists routes findings into the four negative-list buckets', () => {
    const buckets = classifyNegativeLists([
      { ruleId: 'P1', title: '正文重复印顶栏同名大标题', expected: '' },
      { ruleId: 'P6', title: '存在无说明的置灰按钮', expected: '' },
      { ruleId: 'P6', title: '能力目录卡片上存在未绑定持久化的假开关', expected: '' },
      { ruleId: 'P6', title: '弹窗内存在两个同名可交互按钮', expected: '' },
      { ruleId: 'P7', title: '表格表头直出未翻译英文指标键名', expected: '' },
      { ruleId: 'P7', title: '文案黑话/内部实现直出：raw-sha256', expected: '' },
    ])
    expect(buckets.redundantCopy).toHaveLength(1)
    expect(buckets.ineffectiveControls).toHaveLength(2)
    expect(buckets.extraControls).toHaveLength(1)
    expect(buckets.unclearNotes).toHaveLength(2)
  })
})
