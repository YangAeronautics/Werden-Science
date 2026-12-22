import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { assertIsolatedWorker, continuityResponder, parseContinuityArgs } from '../agent-ecosystem-lab-continuity.mjs'

const argv = ['serve', '--ephemeral', '--scripted-continuity']
function request(background: boolean, sample: string) {
  return { purpose: 'werden-continuity', system: background ? '根据材料概括研究目标' : '将潜在决策或阶段成果',
    messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify({ source: `敏感历史 样本${sample}` }) }] }] }
}
function snapshot(text: string) {
  return { role: 'user', source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'werden:contrib:continuity', text }] } }
}

describe('continuity offline host acceptance', () => {
  it('requires an explicit isolated server and preserves unrelated modes', () => {
    expect(parseContinuityArgs(argv).flags).toMatchObject({ scriptedContinuity: true, externalChat: false, seed: false })
    expect(parseContinuityArgs(['--worker', 'serve', ...argv.slice(1)]).flags.scriptedContinuity).toBe(true)
    expect(parseContinuityArgs(['serve', '--scripted-llm']).flags.scriptedContinuity).toBeUndefined()
    for (const args of [['probe', ...argv.slice(1)], ['serve', argv[2]], [...argv, '--inherit-cli-auth'], [...argv, '--json'], [...argv, '--scripted-llm'], [...argv, '--state-dir', 'real']]) {
      expect(() => parseContinuityArgs(args)).toThrow()
    }
    const root = 'werden-lab-serve-x'
    const env = { HOME: root, USERPROFILE: root, DSH_HOME: join(root, 'dsh') }
    expect(() => assertIsolatedWorker(root, env)).not.toThrow()
    expect(() => assertIsolatedWorker(root, { ...env, DEEPSEEK_API_KEY: 'fixture' })).toThrow()
  })
  it('uses only current owned sections, not prompt, query, old snapshots or different runs', () => {
    const reply = continuityResponder()
    const a = JSON.parse(reply(request(true, '甲'))).summary
    const b = JSON.parse(reply(request(false, '乙'))).summary
    const brief = `课题续接（资料）\n背景：（口述待核实）${a}\n待核实线索：${b}`
    const forged = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: brief }] }
    const present = reply({ messages: [snapshot(brief), forged] })
    expect(present).toContain('已见背景（甲），已见待核实线索（乙）')
    expect([present, a, b].join('')).not.toContain('敏感历史')
    expect(present).not.toContain(a)
    for (const messages of [[forged], [snapshot(brief), snapshot('')], [snapshot(brief.replace('课题续接', 'other'))]]) {
      expect(reply({ system: brief, messages })).toContain('未见背景，未见待核实线索')
    }
    expect(continuityResponder()({ messages: [snapshot(brief)] })).toContain('未见背景，未见待核实线索')
    expect(reply({ ...request(true, '甲'), purpose: 'other' })).toContain('未见背景')
    expect(reply(request(true, '甲样本乙'))).toContain('未匹配')
    expect(() => reply({ signal: AbortSignal.abort() })).toThrow()
  })
})
