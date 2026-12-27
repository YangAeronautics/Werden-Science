// Run `node packages/bundle/science/generate-patch.ts` after editing the persona or composition.
// The host consumes static declarations, not build-time paths or executable persona expressions.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { NATIVE_PRESET_IDS, INTAKE_PRESET, builtinPersona, type BuiltinPresetId } from '../../core/contracts/src/index.ts'

const roles: Record<BuiltinPresetId, [string, number, readonly string[]]> = {
  'werden-supervisor': ['小准 · 课题总控', 40, ['tool-web', 'tool-ask-user', 'tool-jobs']],
  'werden-literature': ['文献情报分身', 41, ['tool-web', 'tool-present', 'tool-jobs']],
  'werden-math': ['数学研究分身', 42, ['tool-web', 'tool-ask-user', 'tool-present']],
  'werden-ideation': ['科研构想', 43, ['tool-web', 'tool-ask-user', 'tool-present']],
  'werden-experiment': ['实验设计', 44, ['tool-web', 'shell', 'tool-jobs', 'tool-present']],
  'werden-figures': ['科研图表', 45, ['tool-web', 'tool-ask-user', 'shell', 'tool-jobs', 'tool-present']],
  'werden-manuscript': ['论文写作', 46, ['tool-web', 'shell', 'skill-office', 'tool-present']],
  'werden-patent': ['专利交底', 47, ['tool-web', 'skill-office', 'tool-present']],
  'werden-presentation': ['学术演示', 48, ['tool-web', 'tool-ask-user', 'shell', 'skill-office', 'tool-present']],
  'werden-math-explorer': ['数学证明探索者', 49, ['tool-web', 'tool-ask-user', 'tool-present']],
  'werden-math-referee': ['数学独立审稿人', 50, ['tool-web', 'tool-ask-user', 'tool-present']],
  'werden-ideation-referee': ['构想盲审与对抗评委', 51, ['tool-web', 'tool-present']],
  'werden-audit-referee': ['证据链与投稿审计官', 52, ['tool-web', 'tool-ask-user', 'tool-present']],
  [INTAKE_PRESET]: ['课题整理（内部任务）', 53, []],
}

const SHARED_CORE = ['acceptance-checks', 'evidence-discipline', 'research-methodology'] as const

const SKILL_BINDINGS: Partial<Record<BuiltinPresetId, { groups: readonly string[]; skills?: readonly string[] }>> = {
  'werden-supervisor': {
    groups: ['supervisor', 'literature', 'shared'],
    skills: ['delegation', 'project-manager', 'research-playbook', 'paper-whale', ...SHARED_CORE],
  },
  'werden-experiment': {
    groups: ['experiment', 'disciplines', 'shared'],
  },
  'werden-manuscript': {
    groups: ['manuscript', 'literature', 'shared'],
    skills: ['paper-story-and-venue', 'paper-drafting', 'academic-polish', 'rebuttal-strategy', 'citations', ...SHARED_CORE],
  },
  'werden-math': { groups: ['shared'] },
  'werden-math-explorer': { groups: ['shared'] },
  'werden-math-referee': { groups: ['shared'] },
  'werden-ideation-referee': {
    groups: ['audit', 'shared'],
    skills: ['idea-referee', ...SHARED_CORE],
  },
  'werden-audit-referee': {
    groups: ['audit', 'shared'],
    skills: ['paper-and-eval-check', 'pre-submission-review', ...SHARED_CORE],
  },
}

function row(indent: number, id: string, name: string, suffix: string[] = []) {
  const pad = ' '.repeat(indent)
  return [`${pad}- id: ${id}`, `${pad}  name: '${name}'`, ...suffix.map(line => line ? `${pad}  ${line}` : '')].join('\n')
}
function plugin(id: string, config?: string) {
  return row(10, id, `@deepseek-ai/dsh-${id}`, config ? [`config: ${config}`] : [])
}
function shell(supervisor: boolean) {
  return [row(10, 'shell', 'cordis:group', ['group: true', 'isolate: { shell: true }', 'config:']),
    ...['bash-sandbox', 'pwsh-sandbox', 'tool-bash', 'tool-pwsh'].map(id => row(14, id, `@deepseek-ai/dsh-${id}`, [
      `disabled: !!js process.platform ${id.includes('pwsh') ? '!==' : '==='} 'win32'`,
      ...(supervisor && id.endsWith('sandbox') ? ['config: { timeoutMs: 5000, maxTimeoutMs: 5000 }'] : []),
    ]))].join('\n')
}
function preset(id: BuiltinPresetId) {
  const [name, order, tools] = roles[id]
  const supervisor = id === 'werden-supervisor'
  const settings: Record<string, string | undefined> = {
    'tool-jobs': supervisor ? '{ waitTimeoutMs: 5000, maxWaitTimeoutMs: 5000 }' : undefined,
    'tool-todo': '{ allowParallelInProgress: true }',
    'tool-web': '{ fetch: true, searchTimeoutMs: 60000 }',
  }
  const reviewer = id === 'werden-ideation-referee' || id === 'werden-audit-referee' || id === 'werden-math-referee'
  const rawWrite = !supervisor && !reviewer
  const binding = SKILL_BINDINGS[id] ?? { groups: [id.slice('werden-'.length), 'shared'] }
  const skillGroups = binding.groups
  const skillNames = binding.skills
  const skillsConfig = `config: { providerName: ${id}-skills, groups: [${skillGroups.join(', ')}]${skillNames ? `, skills: [${skillNames.join(', ')}]` : ''} }`
  const header = [row(4, `${id}-preset`, '@deepseek-ai/dsh-agent-preset', ['config:', `  id: ${id}`, `  name: ${name}`, `  order: ${order}`, '  plugins:']),
    row(10, 'persona', '@deepseek-ai/dsh-persona', ['config:', '  prefix: |-', ...builtinPersona(id).split('\n').map(line => line && `    ${line}`)]),
  ]
  // No file, skill or shell defaults. The three intake tools are scoped to an authorized task at runtime.
  if (id === INTAKE_PRESET) return header.join('\n')
  return [...header,
    plugin('tool-fs', `{ read: true, readImage: true, write: ${rawWrite}, edit: ${rawWrite}, applyPatch: false }`),
    plugin('tool-fs-search', '{ sampleOverCapGlobResults: false }'),
    plugin('tool-todo', settings['tool-todo']),
    ...tools.map(tool => tool === 'shell' ? shell(supervisor) : plugin(tool, settings[tool])),
    row(10, 'werden-skills', '@werden-science/dsh-skills', [skillsConfig]),
    plugin('tool-skill', '{ catalogDescriptionMaxLength: 1200 }'),
  ].join('\n')
}

export function renderPatch() {
  const component = (id: string) => row(4, `werden-${id}`, `@werden-science/dsh-${id}`)
  return ['# Generated by generate-patch.ts. Edit its composition or the canonical contracts personas.',
    '- insert:', ...['science', 'workspace', 'topic-sources', 'agents', 'bridge', 'plugin-market', 'insights', 'knowledge', 'ideation', 'experiment', 'manuscript'].map(component), ...NATIVE_PRESET_IDS.map(preset),
    ...['ui-kit', 'workbench', 'account'].map(component),
    '    # Native forum shell bridge. F1 ships it disabled: the shell sits behind the',
    '    # 6th sidebar entry, and F5 flips this switch once the release wiring is done.',
    row(4, 'werden-forum', '@werden-science/dsh-forum', ['disabled: true']),
    ...['insights-view', 'literature', 'scansci', 'math', 'calc', 'resume-session', 'compute-ssh', 'figure-studio', 'retrieval-digup'].map(component), ''].join('\n')
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('./cordis.patch.yml', import.meta.url), renderPatch())
}
