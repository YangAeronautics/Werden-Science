import { randomBytes } from 'node:crypto'
import { basename, join } from 'node:path'
import { parseLabArgs } from './agent-ecosystem-lab-core.mjs'

const flag = '--scripted-continuity'

export function parseContinuityArgs(argv) {
  if (!argv.includes(flag)) return parseLabArgs(argv)
  const args = argv.slice()
  args.splice(args.indexOf(flag), 1)
  const { command, flags } = parseLabArgs(args)
  if ((flags.worker ?? command) !== 'serve' || !flags.ephemeral || flags.inheritCliAuth || flags.scriptedLlm ||
      flags.stateDir || flags.patchFiles.length || flags.reset || flags.json || flags.disable.length) {
    throw new Error('Use serve --ephemeral --scripted-continuity alone, without patches, persistent state or inherited auth')
  }
  return { command, flags: { ...flags, scriptedContinuity: true, externalChat: false, seed: false } }
}

export function assertIsolatedWorker(root, env) {
  if (!basename(root).startsWith('werden-lab-serve-') || env.DSH_HOME !== join(root, 'dsh') ||
      env.HOME !== root || env.USERPROFILE !== root || 'DEEPSEEK_API_KEY' in env || 'WERDEN_SMOKE_API_KEY' in env) {
    throw new Error('Continuity smoke requires a fresh isolated lab worker without API credentials')
  }
}

// rc.5 dsh-agent-loop/src/runtime-context.ts: only the newest owned snapshot is authoritative.
// No fallback to user text, system prompt, assistant history or prior snapshots.
function latestBrief(messages) {
  if (!Array.isArray(messages)) return ''
  const current = messages.findLast(m => m?.role === 'user' && m.source?.kind === 'runtime-context')
  if (current?.source.form !== 'snapshot' || !Array.isArray(current.source.sections)) return ''
  const section = current.source.sections.find(s => s?.name === 'werden:contrib:continuity')
  if (typeof section?.text !== 'string' || !section.text.startsWith('课题续接（')) return ''
  return section.text
}

/** Stateless with respect to topics: a marker counts ONLY if it reached this request's brief. */
export function continuityResponder() {
  const run = randomBytes(5).toString('hex')
  const labels = ['甲', '乙']
  const marker = (label, kind) => `验收${label}${kind}-${run}`
  return options => {
    options.signal?.throwIfAborted()
    if (options.purpose === 'werden-continuity') {
      const background = typeof options.system === 'string' && options.system.startsWith('根据材料概括研究目标')
      const candidate = typeof options.system === 'string' && options.system.startsWith('将潜在决策或阶段成果')
      const text = options.messages?.[0]?.content?.[0]?.text
      let source
      try { source = JSON.parse(text).source } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error
      }
      const matched = labels.filter(label => typeof source === 'string' && source.includes(`样本${label}`))
      if (matched.length !== 1 || (!background && !candidate)) return JSON.stringify({ summary: '离线验收材料未匹配，请核实。' })
      const summary = background ? `待核实研究目标：${marker(matched[0], '背景')}` : `可能有路线变更：${marker(matched[0], '线索')}`
      return JSON.stringify({ summary })
    }
    const lines = latestBrief(options.messages).split('\n')
    function report(field, kind) {
      const line = lines.find(s => s.startsWith(`${field}：`))
      const seen = labels.filter(label => line?.includes(marker(label, kind)))
      return `${seen.length ? '已见' : '未见'}${field}${seen.length ? `（${seen.join('、')}）` : ''}`
    }
    return `测试模型：${report('背景', '背景')}，${report('待核实线索', '线索')}。仅检测本次离线测试标识。`
  }
}
