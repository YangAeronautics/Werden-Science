import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FirstRunStore, formatProfileDossierText } from '../src/first-run.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function createStore() {
  const dir = mkdtempSync(join(tmpdir(), 'werden-first-run-'))
  dirs.push(dir)
  return new FirstRunStore(join(dir, 'first-run.json'))
}

describe('FirstRunStore', () => {
  it('returns clean default state when file does not exist and persists state transitions', () => {
    const store = createStore()
    const initial = store.read()
    expect(initial.completed).toBe(false)
    expect(initial.deferred).toBe(false)
    expect(initial.lastStage).toBe('showcase')

    const deferred = store.updateState({ deferred: true, lastStage: 'setup' })
    expect(deferred.deferred).toBe(true)
    expect(deferred.deferredAt).toBeTypeOf('number')
    expect(deferred.lastStage).toBe('setup')

    const completed = store.updateState({ completed: true, lastStage: 'topic' })
    expect(completed.completed).toBe(true)
    expect(completed.deferred).toBe(false)
    expect(completed.completedAt).toBeTypeOf('number')
    expect(store.summary().completed).toBe(true)
  })

  it('saves profile drafts, confirms into dossier text, and resets draft on skip', () => {
    const store = createStore()
    store.saveProfileDraft({ background: '博二', fields: '多模态图表理解, KV Cache' }, 'fields', { summary: '偏重实验复现' })
    expect(store.read().draftAnswers.background).toBe('博二')
    expect(store.read().profileStep).toBe('fields')

    const { record, dossierText } = store.confirmProfile(
      { background: '博二', fields: '多模态图表理解', goals: '发表顶会一作' },
      { summary: '关注可溯源科研工具' },
    )
    expect(record.profileConfirmed).toBe(true)
    expect(dossierText).toContain('关注可溯源科研工具')
    expect(dossierText).toContain('多模态图表理解')

    store.saveProfileDraft({ background: '临时修改' }, 'background')
    expect(store.read().draftAnswers.background).toBe('临时修改')
    const skipped = store.skipProfile()
    expect(skipped.answers.background).toBe('博二')
    expect(store.read().draftAnswers.background).toBe('博二')
  })

  it('accepts structured { selected, lines } answers and array followups from the UI questionnaire', () => {
    const store = createStore()
    store.saveProfileDraft(
      {
        background: { selected: ['博士生'], lines: ['三年级，聚焦大模型推理优化'] },
        fields: { selected: ['机器学习', '系统优化'], lines: ['KV Cache 压缩'] },
      },
      'skills',
      {
        summary: '系统方向博士生',
        followups: [
          { question: '偏好哪种代码语言？', answer: 'Python + Triton' },
          { question: '未作答追问', answer: '' },
        ],
      },
    )
    const saved = store.read()
    expect(saved.draftAnswers.background).toBe('博士生\n三年级，聚焦大模型推理优化')
    expect(saved.draftAnswers.fields).toBe('机器学习\n系统优化\nKV Cache 压缩')
    expect(saved.draftExtras.followups).toEqual({ '偏好哪种代码语言？': 'Python + Triton' })
  })

  it('rejects invalid stages and non-object answers cleanly', () => {
    const store = createStore()
    expect(() => store.updateState({ lastStage: 'bad' as never })).toThrow(/无效的首启阶段/)
    expect(() => store.saveProfileDraft('not-an-object', 'background')).toThrow(/格式无效/)
    expect(() => store.saveProfileDraft({ background: { selected: [123] } }, 'background')).toThrow(/字符串数组/)
    expect(formatProfileDossierText({})).toBe('')
  })

  it('normalizes Agent-UI multi-select { selected, lines } answers and array followups', () => {
    const store = createStore()
    const saved = store.saveProfileDraft(
      {
        background: { selected: ['博士研究生', '工程师'], lines: ['聚焦无机晶体与固态电解质'] },
        fields: ['机器学习势', '生成式材料设计'],
      },
      'fields',
      {
        summary: 'AI for Materials 研究者',
        followups: [{ question: '偏好的算力预算？', answer: '单卡 24GB 以内快速迭代' }],
      },
    )
    expect(saved.draftAnswers.background).toBe('博士研究生\n工程师\n聚焦无机晶体与固态电解质')
    expect(saved.draftAnswers.fields).toBe('机器学习势\n生成式材料设计')
    expect(saved.draftExtras.followups).toEqual({ '偏好的算力预算？': '单卡 24GB 以内快速迭代' })
  })
})
