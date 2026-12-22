import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ComposerStatusBar, summarizeComposerContext } from '../src/client/composer-status-bar.tsx'
import type { ResearchTopic } from '../src/client/registry/blocks/agent-ui/research-workbench/research-types.ts'
import type { LiveMessage } from '../src/client/session-client.ts'

const TOPIC_WITH_NODES: ResearchTopic = {
  id: 't1',
  title: '乘波体前缘热防护',
  summary: '气动热与升阻比权衡',
  nodes: [
    { id: 'n1', title: '文献调研', kind: 'survey', state: 'done', sessionCount: 1 },
    { id: 'n2', title: '方案构想', kind: 'idea', state: 'idle', sessionCount: 0 },
  ],
}

describe('ComposerStatusBar', () => {
  const renderStatus = (activeSession: boolean) => renderToStaticMarkup(createElement(ComposerStatusBar, {
    topics: [TOPIC_WITH_NODES],
    activeTopicId: TOPIC_WITH_NODES.id,
    activeSession,
    running: false,
    demo: false,
    messages: [],
    modes: [],
    sendMode: 'steer',
    onSendModeChange: () => undefined,
  }))

  it('shows the current topic read-only during an active conversation', () => {
    const markup = renderStatus(true)
    expect(markup).toContain('data-slot="composer-topic-label"')
    expect(markup).not.toContain('data-slot="composer-topic-trigger"')
    expect(markup).toContain('乘波体前缘热防护')
  })

  it('uses topic terminology and omits local-folder and Git-branch framing', () => {
    const markup = renderStatus(false)
    expect(markup).toContain('乘波体前缘热防护')
    expect(markup).not.toContain('data-slot="composer-git-branch"')
    expect(markup).not.toContain('Git 分支')
    expect(markup).not.toContain('文件夹')
  })
})

describe('summarizeComposerContext', () => {
  it('shows topic canvas node count or idle state before any session is opened', () => {
    expect(
      summarizeComposerContext({
        demo: false,
        activeSession: false,
        messages: [],
        activeTopic: TOPIC_WITH_NODES,
      }),
    ).toBe('2 个画布节点 · 待命')

    expect(
      summarizeComposerContext({
        demo: false,
        activeSession: false,
        messages: [],
        activeTopic: { ...TOPIC_WITH_NODES, nodes: [] },
      }),
    ).toBe('待命')
  })

  it('shows real turn count and measured tokens when a live session is active', () => {
    expect(
      summarizeComposerContext({
        demo: false,
        activeSession: true,
        messages: [],
        activeTopic: TOPIC_WITH_NODES,
      }),
    ).toBe('新会话 · 就绪')

    const noTokenMsgs: LiveMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '你好' }] },
      { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '你好！' }] },
    ]
    expect(
      summarizeComposerContext({
        demo: false,
        activeSession: true,
        messages: noTokenMsgs,
        activeTopic: TOPIC_WITH_NODES,
      }),
    ).toBe('1 轮对话 · 就绪')

    const measuredMsgs: LiveMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '核对单摆公式' }] },
      {
        id: 'a1',
        role: 'assistant',
        stats: { tokensIn: 800, tokensOut: 450 },
        parts: [{ type: 'text', text: '结果如下' }],
      },
    ]
    expect(
      summarizeComposerContext({
        demo: false,
        activeSession: true,
        messages: measuredMsgs,
        activeTopic: TOPIC_WITH_NODES,
      }),
    ).toBe('1 轮 · 1.3K Tokens')
  })
})
