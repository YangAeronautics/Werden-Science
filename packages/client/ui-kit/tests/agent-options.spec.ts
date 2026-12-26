import { describe, expect, it } from 'vitest'
import {
  agentPresetRank,
  composerProviderFailures,
  composerProvidersFromCatalog,
  composerSessionBadge,
  composerStatusTab,
  encodeModelKey,
  fallbackRoutableSelection,
  orderAgentOptions,
  orderModelProviderGroups,
  resolveEffectiveCatalogSelection,
  resolveSelectionForModelKey,
  resolveSelectionWithEffort,
  type BridgeModelCatalog,
} from '../src/client/agent-options.ts'
import { mapSessionToThreadProps } from '../src/client/dsh-dialogue-mapper.ts'

const agent = (id: string, name = id) => ({ id, name, role: '', description: '', kind: 'specialist' as const })

const CATALOG: BridgeModelCatalog = {
  default: { provider: 'relay', model: 'auto/gpt-6.2-astra' },
  routableProviders: ['beichen', 'relay', 'deepseek-official', 'deepseek-account'],
  groups: [
    {
      id: 'beichen',
      name: 'beichen',
      models: [{ id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', badge: { label: '网关' } }],
    },
    {
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [
        { id: 'deepseek-chat', name: 'DeepSeek-Chat' },
        { id: 'deepseek-reasoner', name: 'DeepSeek-Reasoner' },
      ],
    },
    {
      id: 'relay',
      name: 'Relay',
      models: [
        {
          id: 'auto/gpt-6.2-astra',
          name: 'GPT-6.2 Astra · routing group',
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'medium', name: 'Medium' },
              { id: 'high', name: 'High' },
              { id: 'xhigh', name: 'XHigh' },
            ],
          },
        },
      ],
    },
    {
      id: 'deepseek-account',
      name: 'DeepSeek Account',
      models: [{ id: 'deepseek-reasoner', name: 'DeepSeek-Reasoner' }],
    },
    {
      id: 'disabled-provider',
      name: 'Disabled',
      models: [{ id: 'x', name: 'X' }],
    },
  ],
}

describe('agent preset strip', () => {
  it('pins the supervisor first, follows the research workflow order, and places custom agents last', () => {
    const ordered = orderAgentOptions([
      agent('物理量纲审计员'),
      agent('werden-presentation'),
      agent('werden-experiment'),
      agent('werden-figures'),
      agent('werden-literature'),
      agent('werden-supervisor'),
      agent('werden-math'),
      agent('werden-ideation'),
      { id: 'werden-lab-l1-lead', name: '自定义研究总控', role: '', description: '', kind: 'custom' },
    ])
    expect(ordered?.map(item => item.id)).toEqual([
      'werden-supervisor',
      'werden-literature',
      'werden-ideation',
      'werden-experiment',
      'werden-math',
      'werden-figures',
      'werden-presentation',
      '物理量纲审计员',
      'werden-lab-l1-lead',
    ])
    expect(orderAgentOptions(undefined)).toBeUndefined()
  })

  it('ranks built-in presets strictly by research workflow order', () => {
    expect(agentPresetRank('werden-supervisor')).toBe(0)
    expect(agentPresetRank('werden-literature')).toBeLessThan(agentPresetRank('werden-ideation'))
    expect(agentPresetRank('werden-ideation')).toBeLessThan(agentPresetRank('werden-experiment'))
    expect(agentPresetRank('werden-experiment')).toBeLessThan(agentPresetRank('werden-math'))
    expect(agentPresetRank('werden-math')).toBeLessThan(agentPresetRank('werden-figures'))
    expect(agentPresetRank('werden-figures')).toBeLessThan(agentPresetRank('werden-manuscript'))
    expect(agentPresetRank('werden-manuscript')).toBeLessThan(agentPresetRank('werden-patent'))
    expect(agentPresetRank('werden-patent')).toBeLessThan(agentPresetRank('werden-presentation'))
    expect(agentPresetRank('werden-presentation')).toBeLessThan(agentPresetRank('物理量纲审计员'))
    expect(agentPresetRank('werden-lab-l1-lead', 'custom')).toBe(200)
  })
})

describe('composer metadata and DSH model catalog projection', () => {
  it('shows a short session tag instead of the full UUID', () => {
    expect(composerSessionBadge({ title: '小准 · 课题总控', sessionId: '63a9f821-7418-4eb5-a828-04d819e47697' })).toEqual({
      title: '小准 · 课题总控',
      shortId: '63a9f8',
    })
    expect(composerSessionBadge({ title: '文献情报分身' })).toEqual({ title: '文献情报分身' })
    expect(composerSessionBadge(null)).toBeNull()
    expect(composerStatusTab({ title: '小准 · 课题总控', sessionId: '63a9f821-7418-4eb5-a828-04d819e47697' })).toBe(
      '小准 · 课题总控 · #63a9f8',
    )
    expect(composerStatusTab({ title: '文献情报分身' })).toBe('文献情报分身')
    expect(composerStatusTab(null)).toBeNull()
  })

  it('orders DeepSeek 账号 first, DeepSeek second, then custom gateways in arrival order', () => {
    const ordered = orderModelProviderGroups(CATALOG.groups, CATALOG.routableProviders)
    expect(ordered.map(group => [group.id, group.name])).toEqual([
      ['deepseek-account', 'DeepSeek 账号'],
      ['deepseek-official', 'DeepSeek'],
      ['beichen', 'beichen'],
      ['relay', 'Relay'],
    ])

    const providers = composerProvidersFromCatalog(CATALOG)
    expect(providers).toHaveLength(4)
    expect(providers[0]?.models[0]?.id).not.toBe(providers[1]?.models[1]?.id)
    expect(providers[2]?.models[0]?.tag).toBe('网关')
    expect(providers[3]?.models[0]?.reasoning).toEqual({
      efforts: [
        { id: 'low', name: 'Low' },
        { id: 'medium', name: 'Medium' },
        { id: 'high', name: 'High' },
        { id: 'xhigh', name: 'XHigh' },
      ],
    })
    expect(composerProvidersFromCatalog(null)).toEqual([])
  })

  it('resolves composite keys with slashes and validates reasoning efforts', () => {
    const relayKey = encodeModelKey({ provider: 'relay', model: 'auto/gpt-6.2-astra' })
    const accountKey = encodeModelKey({ provider: 'deepseek-account', model: 'deepseek-reasoner' })

    expect(
      resolveSelectionForModelKey(CATALOG, relayKey, {
        provider: 'relay',
        model: 'auto/gpt-6.2-astra',
        reasoningEffort: 'high',
      }),
    ).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
      reasoningEffort: 'high',
    })

    // Switching to a non-reasoning model drops the previous model's reasoningEffort
    expect(
      resolveSelectionForModelKey(CATALOG, accountKey, {
        provider: 'relay',
        model: 'auto/gpt-6.2-astra',
        reasoningEffort: 'high',
      }),
    ).toEqual({
      provider: 'deepseek-account',
      model: 'deepseek-reasoner',
    })

    expect(
      resolveSelectionWithEffort(
        CATALOG,
        { provider: 'relay', model: 'auto/gpt-6.2-astra', reasoningEffort: 'high' },
        undefined,
      ),
    ).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
    })

    expect(
      resolveSelectionWithEffort(
        CATALOG,
        { provider: 'relay', model: 'auto/gpt-6.2-astra' },
        'xhigh',
      ),
    ).toEqual({
      provider: 'relay',
      model: 'auto/gpt-6.2-astra',
      reasoningEffort: 'xhigh',
    })

    expect(
      resolveSelectionWithEffort(
        CATALOG,
        { provider: 'deepseek-official', model: 'deepseek-reasoner' },
        'high',
      ),
    ).toBeNull()
  })

  it('projects only DSH host providers without plugin-owned source groups, unwraps localized badges, and falls back to the first routable model', () => {
    const withFailures: BridgeModelCatalog = {
      ...CATALOG,
      failures: [{ id: 'openai', name: 'OpenAI', message: '未配置 API Key（401 Unauthorized）' }],
    }
    const providers = composerProvidersFromCatalog(withFailures)
    expect(providers.map(p => [p.id, p.name])).toEqual([
      ['deepseek-account', 'DeepSeek 账号'],
      ['deepseek-official', 'DeepSeek'],
      ['beichen', 'beichen'],
      ['relay', 'Relay'],
    ])
    expect(providers.every(p => !(['source', 'Group'].join('') in p))).toBe(true)
    expect(providers.every(p => p.models.every(model => !('family' in model)))).toBe(true)
    expect(providers[2]?.models[0]).toMatchObject({ name: 'GPT-6.2 Astra', tag: '网关' })
    expect(providers[0]?.models[0]?.id).not.toContain('disabled-provider')

    const localized: BridgeModelCatalog = {
      ...CATALOG,
      groups: CATALOG.groups.map(group =>
        group.id === 'beichen'
          ? {
              ...group,
              models: [{
                ...group.models[0]!,
                badge: { text: { zh: '高缓存', en: 'High Cache' }, tone: 'info' },
              }],
            }
          : group,
      ),
    }
    expect(composerProvidersFromCatalog(localized)[2]?.models[0]).toMatchObject({ tag: '高缓存' })

    expect(composerProviderFailures(withFailures)).toEqual([
      { id: 'openai', name: 'OpenAI', message: '未配置 API Key（401 Unauthorized）' },
    ])
    expect(composerProviderFailures(CATALOG)).toEqual([])
    expect(composerProviderFailures(null)).toEqual([])

    expect(fallbackRoutableSelection(withFailures)).toEqual({
      provider: 'deepseek-account',
      model: 'deepseek-reasoner',
    })

    const unroutableHostDefault: BridgeModelCatalog = {
      ...withFailures,
      default: { provider: 'deepseek-official', model: 'deepseek-flash' },
    }
    expect(
      resolveEffectiveCatalogSelection(
        unroutableHostDefault,
        { provider: 'deepseek-official', model: 'deepseek-flash' },
        unroutableHostDefault.default,
      ),
    ).toEqual({
      provider: 'deepseek-account',
      model: 'deepseek-reasoner',
    })

    const mapped = mapSessionToThreadProps({
      binding: { sessionId: 's1', topicId: 't1', presetId: 'werden-supervisor', title: '小准' },
      running: false,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          parts: [],
          outcome: 'failed',
          error: {
            code: 'MISSING_CREDENTIAL',
            message:
              'llm-deepseek: no API key for provider route "deepseek-official"; store DEEPSEEK_API_KEY through the credentials service (the web Models page writes it), or export DEEPSEEK_API_KEY in the launching environment',
          },
        },
      ],
    })
    expect(mapped.messages[0]?.error?.message).toContain('切换已就绪模型')
    expect(mapped.messages[0]?.error?.message).toContain('设置 → 模型路由')
  })
})
