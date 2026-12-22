/**
 * Werden-Science rights review applied after every Agent-UI registry sync.
 *
 * The rights holder confirmed on 2026-12-20 that scope A (research agent
 * avatars), C (social sign-in colour logos) and D (Agent-UI synchronized
 * component code) are their own works and may be publicly distributed under
 * the project's MIT license.
 *
 * The rights holder/lead confirmed on 2026-12-21 that scope B service marks
 * (Xiaomi, zcode, teleagent and mimo-code) are publicly visible service
 * identifiers usable to identify the corresponding services, with no
 * endorsement or partnership implied. They are not a distribution blocker.
 * The self-drawn fallbacks introduced by the 2026-12-20 review are retained;
 * existing mark shapes were not altered.
 *
 * Applying the review here instead of hand-editing synced files keeps
 * `pnpm run ui:sync -- --check` meaningful: `ui-sync.lock.json` records both
 * the upstream `sha256` and the transformed `synced` hash. Re-running the
 * sync reproduces the reviewed output, and any upstream change to a reviewed
 * file fails loudly until the new text is reviewed.
 */

export const UI_RIGHTS_REVIEWED_PATHS = Object.freeze([
  'registry/lib/research-agent-avatars.ts',
  'registry/lib/agent-brand-marks.ts',
  'registry/ui/model-providers.ts',
  'registry/ui/visual-assets.ts',
  'registry/ui/logo-kit.ts',
])

const AVATAR_LICENSE_OLD =
  '自有原创设计资产（All Rights Reserved，授权内部及关联项目使用）'
const AVATAR_LICENSE_NEW =
  '自有原创设计资产（MIT License；Copyright (c) 2026 Werden Science Contributors）'

const XIAOMI_MARK_BODY =
  '`<circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" stroke-width="1.5"/><text x="12" y="12" dy="0.35em" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor">X</text>`'

function replaceOnce(source, from, to, label) {
  if (source.includes(to)) return source
  if (!source.includes(from)) {
    throw new Error(
      `ui rights policy: expected ${label} in synced source; review the upstream change before syncing`,
    )
  }
  return source.replace(from, to)
}

/** Accept either the pinned upstream text or an earlier reviewed output. */
function replaceKnown(source, variants, to, label) {
  if (source.includes(to)) return source
  for (const from of variants) {
    if (source.includes(from)) return source.replace(from, to)
  }
  throw new Error(
    `ui rights policy: expected ${label} in synced source; review the upstream change before syncing`,
  )
}

function rewriteAvatarLicense(source) {
  const output = replaceOnce(
    source,
    `export const RESEARCH_AGENT_AVATAR_LICENSE =\n  "${AVATAR_LICENSE_OLD}"`,
    `export const RESEARCH_AGENT_AVATAR_LICENSE =\n  "${AVATAR_LICENSE_NEW}"`,
    'the research avatar license declaration',
  )
  if (output.includes('All Rights Reserved') || output.includes('授权内部及关联项目')) {
    throw new Error(
      'ui rights policy: research avatar license still carries the withdrawn internal-only wording',
    )
  }
  if (!output.includes(AVATAR_LICENSE_NEW)) {
    throw new Error('ui rights policy: research avatar license was not replaced with the MIT notice')
  }
  return output
}

function rewriteAgentBrandMarks(source) {
  const upstreamComment =
    ' * - zcode 与 teleagent 只有位图，按 64×64 透明 PNG 内嵌为 data URI。'
  const priorComment =
    ' * - zcode、teleagent 与 mimo-code 的第三方标记未获公开分发授权，已由 Werden 权利审查移除；\n' +
    ' *   AgentMark 对这些 id 回退到 agent-brands.ts 的自绘几何单字标记，并保留可读名称。'
  const newComment =
    ' * - B 类公开可见服务标识（Xiaomi、zcode、teleagent、mimo-code）经权利人/负责人 2026-12-21 确认\n' +
    ' *   可用于标识对应服务，不暗示背书或合作；当前保留 2026-12-20 审查后的自绘几何单字兜底，不改绘原标记形状。'
  let output = replaceKnown(source, [upstreamComment, priorComment], newComment, 'the brand-mark rights note')
  output = replaceOnce(
    output,
    ' * 完整归属说明见 docs/brand-icons-notice.md。调用方仍可用 AgentMark 的 logoSrc 覆盖，',
    ' * 归属与权利声明见 ASSET-LICENSES.md 与 UI-DERIVATIONS.md。调用方仍可用 AgentMark 的 logoSrc 覆盖，',
    'the brand-mark attribution note',
  )
  output = output.replace(
    /^const (?:xiaomimimoMark|zcodeMark|teleagentMark) = "[^\n]*"\n\n/gm,
    '',
  )
  output = output.replace(
    /^  "(?:mimo-code|zcode|teleagent)": (?:xiaomimimoMark|zcodeMark|teleagentMark),\n/gm,
    '',
  )
  output = output.replace(
    /^  "(?:mimo-code|zcode|teleagent)": \{ ink: "(?:color|mono)", tile: (?:true|false) \},\n/gm,
    '',
  )
  if (/data:image\/png;base64/.test(output)) {
    throw new Error(
      'ui rights policy: an embedded base64 PNG brand mark remains in agent-brand-marks.ts',
    )
  }
  if (/^const (?:xiaomimimoMark|zcodeMark|teleagentMark) =/m.test(output)) {
    throw new Error('ui rights policy: an unauthorized brand-mark constant remains')
  }
  if (/^  "(?:mimo-code|zcode|teleagent)":/m.test(output)) {
    throw new Error('ui rights policy: an unauthorized brand-mark entry remains')
  }
  return output
}

function rewriteModelProviders(source) {
  const upstreamNote =
    ' *   - Simple Icons (https://simple-icons.org) CC0 1.0, used only for the\n' +
    ' *     Xiaomi mi symbol. The MiMo wordmark does not survive a 16px rail.'
  const priorNote =
    ' *   - Xiaomi 的官方标记未获公开分发授权，已改为项目自绘的通用单字标记（X）；\n' +
    ' *     Simple Icons 不再被本文件引用。'
  const newNote =
    ' *   - Xiaomi 为公开可见服务标识（权利人/负责人 2026-12-21 确认，仅用于标识对应服务，不暗示背书或合作）；\n' +
    ' *     当前保留 2026-12-20 审查后的项目自绘通用单字兜底（X），不改绘原标记形状，Simple Icons 不再被引用。'
  let output = replaceKnown(source, [upstreamNote, priorNote], newNote, 'the Xiaomi mark note')

  const xiaomiBlock =
    /(  xiaomi: \{\n    label: "Xiaomi",\n    viewBox: "0 0 24 24",\n    body: )`[^`]*`,(\n  \},)/
  const match = xiaomiBlock.exec(output)
  if (!match) {
    throw new Error(
      'ui rights policy: expected the Xiaomi mark block in model-providers.ts; review the upstream change before syncing',
    )
  }
  output = `${output.slice(0, match.index)}${match[1]}${XIAOMI_MARK_BODY},${match[2]}${output.slice(match.index + match[0].length)}`
  if (output.includes('M12 0C8.016')) {
    throw new Error('ui rights policy: the unauthorized Xiaomi vector mark remains')
  }
  if (!/  xiaomi: \{[\s\S]*?<text[^>]*>X<\/text>/m.test(output)) {
    throw new Error('ui rights policy: the Xiaomi self-drawn single-letter mark was not installed')
  }
  return output
}

function rewriteVisualAssets(source) {
  let output = replaceKnown(
    source,
    [
      'source: "LobeHub Icons；小米图形来自 Simple Icons",',
      'source: "LobeHub Icons；Xiaomi 使用自绘通用单字标记",',
    ],
    'source: "LobeHub Icons；Xiaomi 为公开可见服务标识，使用自绘通用单字兜底",',
    'the provider visual-asset provenance',
  )
  output = replaceKnown(
    output,
    [
      'license: "LobeHub MIT / Simple Icons CC0；商标归各所有者",',
      'license: "LobeHub MIT；Xiaomi 自绘单字按项目 MIT；商标归各所有者",',
    ],
    'license: "LobeHub MIT；Xiaomi 自绘单字按项目 MIT；商标归各所有者",',
    'the provider visual-asset license',
  )
  output = replaceKnown(
    output,
    [
      '  description: AGENT_BRAND_MARK_META[brand.id]?.ink === "mono"\n' +
        '    ? "客户端官方单墨标记；未知 ID 不回填到本资源目录。"\n' +
        '    : "客户端官方彩色或内嵌位图标记；单色模式为显式灰阶预览。",',
      '  description: !AGENT_BRAND_MARKS[brand.id]\n' +
        '    ? "未授权第三方服务商标记已移除；使用自绘通用单字标记并保留可读名称。"\n' +
        '    : AGENT_BRAND_MARK_META[brand.id]?.ink === "mono"\n' +
        '      ? "客户端官方单墨标记；未知 ID 不回填到本资源目录。"\n' +
        '      : "客户端官方彩色或内嵌位图标记；单色模式为显式灰阶预览。",',
    ],
    '  description: !AGENT_BRAND_MARKS[brand.id]\n' +
      '    ? "B 类公开可见服务标识（权利人/负责人确认 2026-12-21）使用自绘通用单字兜底并保留可读名称。"\n' +
      '    : AGENT_BRAND_MARK_META[brand.id]?.ink === "mono"\n' +
      '      ? "客户端官方单墨标记；未知 ID 不回填到本资源目录。"\n' +
      '      : "客户端官方彩色或内嵌位图标记；单色模式为显式灰阶预览。",',
    'the client visual-asset description',
  )
  output = replaceKnown(
    output,
    [
      'source: "LobeHub Icons；zcode 与 teleagent 为内嵌透明 PNG",',
      'source: "LobeHub Icons；zcode、teleagent 与 mimo-code 已移除第三方标记并回退自绘单字",',
    ],
    'source: "LobeHub Icons 与 Simple Icons；B 类服务标识（Xiaomi、zcode、teleagent、mimo-code）当前使用自绘单字兜底",',
    'the client visual-asset provenance',
  )
  output = replaceKnown(
    output,
    [
      'license: "LobeHub MIT；商标归各所有者",',
      'license: "LobeHub MIT；自绘单字按项目 MIT；商标归各所有者",',
    ],
    'license: "LobeHub MIT；B 类公开可见服务标识自绘兜底按项目 MIT；商标归各所有者",',
    'the client visual-asset license',
  )
  if (output.includes('内嵌透明 PNG') || output.includes('小米图形来自 Simple Icons')) {
    throw new Error('ui rights policy: visual-assets.ts still advertises an obsolete third-party mark source')
  }
  return output
}

function rewriteLogoKit(source) {
  return replaceOnce(
    source,
    ' * - 智能体客户端 Logo：AgentMark + 36 个客户端品牌标记',
    ' * - 智能体客户端 Logo：AgentMark + 36 个客户端品牌（33 个官方标记与 3 个自绘单字回退）',
    'the logo-kit brand count note',
  )
}

/** Apply the reviewed rights changes to one synced registry file. Unknown paths pass through. */
export function applyUiRightsReview(source, relPath) {
  switch (relPath) {
    case 'registry/lib/research-agent-avatars.ts':
      return rewriteAvatarLicense(source)
    case 'registry/lib/agent-brand-marks.ts':
      return rewriteAgentBrandMarks(source)
    case 'registry/ui/model-providers.ts':
      return rewriteModelProviders(source)
    case 'registry/ui/visual-assets.ts':
      return rewriteVisualAssets(source)
    case 'registry/ui/logo-kit.ts':
      return rewriteLogoKit(source)
    default:
      return source
  }
}
