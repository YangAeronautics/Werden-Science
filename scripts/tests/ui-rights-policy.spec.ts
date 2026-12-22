import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyUiRightsReview, UI_RIGHTS_REVIEWED_PATHS } from '../ui-rights-policy.mjs'

const uiRegistry = resolve(import.meta.dirname, '../../packages/client/ui-kit/src/client/registry')

const avatarSource = [
  'export const RESEARCH_AGENT_AVATAR_VERSION = "1.0.1"',
  'export const RESEARCH_AGENT_AVATAR_LICENSE =',
  '  "自有原创设计资产（All Rights Reserved，授权内部及关联项目使用）"',
  '',
].join('\n')

const marksSource = [
  '/**',
  ' * - zcode 与 teleagent 只有位图，按 64×64 透明 PNG 内嵌为 data URI。',
  ' * 完整归属说明见 docs/brand-icons-notice.md。调用方仍可用 AgentMark 的 logoSrc 覆盖，',
  ' */',
  'const otherMark = "<svg></svg>"',
  '',
  'const xiaomimimoMark = "<svg></svg>"',
  '',
  'const zcodeMark = "data:image/png;base64,AAAA"',
  '',
  'const teleagentMark = "data:image/png;base64,BBBB"',
  '',
  'export const AGENT_BRAND_MARKS: Record<string, string> = {',
  '  "other": otherMark,',
  '  "mimo-code": xiaomimimoMark,',
  '  "zcode": zcodeMark,',
  '  "teleagent": teleagentMark,',
  '}',
  'export const AGENT_BRAND_MARK_META = {',
  '  "other": { ink: "mono", tile: false },',
  '  "mimo-code": { ink: "mono", tile: false },',
  '  "zcode": { ink: "color", tile: true },',
  '  "teleagent": { ink: "color", tile: true },',
  '}',
  '',
].join('\n')

const providerSource = [
  '/**',
  ' * Path data is copied, not redrawn:',
  ' *   - @lobehub/icons-static-svg 1.107.0 (https://github.com/lobehub/lobe-icons),',
  ' *     MIT License, Copyright (c) 2023 LobeHub. MagPie vendors this same set.',
  ' *   - Simple Icons (https://simple-icons.org) CC0 1.0, used only for the',
  ' *     Xiaomi mi symbol. The MiMo wordmark does not survive a 16px rail.',
  ' */',
  'export const MODEL_PROVIDER_MARKS = {',
  '  other: { label: "Other", viewBox: "0 0 24 24", body: `<path d="M0"></path>` },',
  '  xiaomi: {',
  '    label: "Xiaomi",',
  '    viewBox: "0 0 24 24",',
  '    body: `<path d="M12 0C8.016 0"></path>`,',
  '  },',
  '  after: { label: "After", viewBox: "0 0 24 24", body: `<path d="M1"></path>` },',
  '}',
  '',
].join('\n')

const visualSource = [
  'const provider = {',
  '  source: "LobeHub Icons；小米图形来自 Simple Icons",',
  '  license: "LobeHub MIT / Simple Icons CC0；商标归各所有者",',
  '}',
  'const client = {',
  '  description: AGENT_BRAND_MARK_META[brand.id]?.ink === "mono"',
  '    ? "客户端官方单墨标记；未知 ID 不回填到本资源目录。"',
  '    : "客户端官方彩色或内嵌位图标记；单色模式为显式灰阶预览。",',
  '  source: "LobeHub Icons；zcode 与 teleagent 为内嵌透明 PNG",',
  '  license: "LobeHub MIT；商标归各所有者",',
  '}',
  '',
].join('\n')

const logoSource = ' * - 智能体客户端 Logo：AgentMark + 36 个客户端品牌标记\n'

describe('ui rights review policy', () => {
  it('replaces the avatar license with the rights-holder MIT statement', () => {
    const out = applyUiRightsReview(avatarSource, 'registry/lib/research-agent-avatars.ts')
    expect(out).toContain('MIT License；Copyright (c) 2026 Werden Science Contributors')
    expect(out).not.toContain('All Rights Reserved')
    expect(out).not.toContain('授权内部及关联项目')
    expect(applyUiRightsReview(out, 'registry/lib/research-agent-avatars.ts')).toBe(out)
  })

  it('removes unauthorized embedded PNG and Xiaomi marks while keeping other marks', () => {
    const marks = applyUiRightsReview(marksSource, 'registry/lib/agent-brand-marks.ts')
    expect(marks).not.toContain('data:image/png;base64')
    expect(marks).not.toContain('xiaomimimoMark')
    expect(marks).not.toContain('zcodeMark')
    expect(marks).not.toContain('teleagentMark')
    expect(marks).not.toMatch(/^  "(?:mimo-code|zcode|teleagent)":/m)
    expect(marks).toContain('"other": otherMark,')
    expect(marks).toContain('B 类公开可见服务标识')
    expect(marks).toContain('2026-12-21')
    expect(applyUiRightsReview(marks, 'registry/lib/agent-brand-marks.ts')).toBe(marks)

    const providers = applyUiRightsReview(providerSource, 'registry/ui/model-providers.ts')
    expect(providers).not.toContain('M12 0C8.016')
    expect(providers).toContain('<text x="12"')
    expect(providers).toContain('>X</text>')
    expect(providers).toContain('label: "Xiaomi"')
    expect(providers).toContain('label: "Other"')
    expect(providers).toContain('公开可见服务标识')
    expect(applyUiRightsReview(providers, 'registry/ui/model-providers.ts')).toBe(providers)

    const visual = applyUiRightsReview(visualSource, 'registry/ui/visual-assets.ts')
    expect(visual).not.toContain('小米图形来自 Simple Icons')
    expect(visual).not.toContain('内嵌透明 PNG')
    expect(visual).toContain('自绘通用单字兜底')
    expect(visual).toContain('2026-12-21')
    expect(applyUiRightsReview(visual, 'registry/ui/visual-assets.ts')).toBe(visual)

    const logo = applyUiRightsReview(logoSource, 'registry/ui/logo-kit.ts')
    expect(logo).toContain('33 个官方标记与 3 个自绘单字回退')
  })

  it('fails closed when an unexpected base64 PNG or changed upstream text appears', () => {
    expect(() => applyUiRightsReview('export const RESEARCH_AGENT_AVATAR_LICENSE =\n  "changed"', 'registry/lib/research-agent-avatars.ts')).toThrow(/review the upstream change/)
    expect(() => applyUiRightsReview(`${marksSource}\nconst extra = "data:image/png;base64,CCCC"\n`, 'registry/lib/agent-brand-marks.ts')).toThrow(/base64 PNG/)
    expect(() => applyUiRightsReview('const xiaomi = 1\n', 'registry/ui/model-providers.ts')).toThrow(/review the upstream change/)
    expect(() => applyUiRightsReview('const x = 1\n', 'registry/ui/visual-assets.ts')).toThrow(/review the upstream change/)
  })

  it('leaves the current synced files already consistent with the reviewed output', () => {
    for (const relPath of UI_RIGHTS_REVIEWED_PATHS) {
      const current = readFileSync(join(uiRegistry, relPath.slice('registry/'.length)), 'utf8')
      expect(applyUiRightsReview(current, relPath), relPath).toBe(current)
    }
    const marks = readFileSync(join(uiRegistry, 'lib/agent-brand-marks.ts'), 'utf8')
    expect(marks).not.toContain('data:image/png;base64')
    const avatars = readFileSync(join(uiRegistry, 'lib/research-agent-avatars.ts'), 'utf8')
    expect(avatars).toContain('MIT License')
    expect(avatars).not.toContain('All Rights Reserved')
  })
})
