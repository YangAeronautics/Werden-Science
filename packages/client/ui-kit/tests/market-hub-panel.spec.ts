// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MarketHubPanel } from '../src/client/market-hub-panel.tsx'
import { AgentChatThread } from '../src/client/registry/blocks/agent-ui/agent-chat-thread.tsx'
import { ResearchSkillHub } from '../src/client/registry/blocks/agent-ui/research-workbench/research-skill-hub.tsx'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  }
})

describe('MarketHubPanel UI (datasets README/files/CLI, permission review, and workshop export)', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  afterEach(async () => {
    if (root) {
      const r = root
      root = null
      await act(async () => r.unmount())
    }
    container?.remove()
    container = null
    vi.restoreAllMocks()
  })

  it('renders dataset shelf cards, opens README/files/CLI detail tabs, attaches dataset to topic, and unmounts cleanly', async () => {
    const attachedCalls: Array<{ objectId: string; title: string; datasetPath: string }> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      if (url.endsWith('/werden/api/market/catalog')) {
        return new Response(
          JSON.stringify({
            repo: 'YangAeronautics/werden-science-agents',
            packs: [
              {
                packId: 'medical-aging-pack',
                name: '医学老年公共队列旗舰包',
                version: '1.0.0',
                author: 'Werden Medical',
                license: 'Apache-2.0',
                category: '生命科学 / 医学',
                summary: '7大老年公共追踪队列与多层级智能体团队',
                tags: ['medical', 'cohort'],
                manifestSha256: 'abcdef1234567890abcdef1234567890',
                datasets: [
                  {
                    id: 'medical-aging-cohorts',
                    name: '医学老年公共追踪队列数据库（7库）',
                    category: '生命科学',
                    sizeLabel: '字典+CLI',
                    license: 'CC-BY-4.0',
                    containsHumanOrPrivateData: true,
                    summary: 'CHARLS/HRS/ELSA/SHARE/KLoSA/LASI/MHAS 字段字典与受控 CLI',
                    fileCount: 12,
                    cliCount: 1,
                  },
                ],
                agents: [
                  { id: 'medical-cohort-lead', name: '医学研究总控', role: 'L1', depthHint: 'L1', readOnlyAuditor: false },
                  { id: 'medical-auditor', name: '医学独立审计官', role: 'L2', depthHint: 'L2', readOnlyAuditor: true },
                ],
                skills: [
                  { id: 'medical-ideation', name: 'medical-ideation', description: '医学8范式选题规程' },
                ],
              },
            ],
            installedDatasets: [],
            installedState: { datasets: [], agents: [], skills: [] },
            workshopPacks: [],
            degraded: true,
            reason: '远端仓库离线，已回退本地镜像',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/werden/api/market/item-detail')) {
        return new Response(
          JSON.stringify({
            id: 'medical-aging-cohorts',
            packId: 'medical-aging-pack',
            source: 'market',
            title: '医学老年公共追踪队列数据库（7库）',
            summary: '7大队列变量字典与控制 CLI',
            readme: '# 医学老年公共队列\n\n包含 CHARLS 与 ELSA/SHARE 字典。',
            cliUsage: '## CLI 使用\n\npython cli/aging_cohort_cli.py search --concept ADL',
            files: [
              { path: 'README.md', sizeBytes: 1024, role: 'doc' },
              { path: 'cli/aging_cohort_cli.py', sizeBytes: 4096, role: 'cli' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/werden/api/market/attach-dataset')) {
        expect(body.datasetId).toBe('medical-aging-cohorts')
        expect(body.topicId).toBe('topic-1')
        return new Response(
          JSON.stringify({
            objectId: 'obj-ds-1',
            title: '医学老年公共追踪队列数据库（7库）',
            datasetPath: 'library/datasets/medical-aging-cohorts',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 200 })
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root!.render(
        createElement(MarketHubPanel, {
          activeTopicId: 'topic-1',
          activeTopicTitle: '老年失能课题',
          onDatasetAttached: res => attachedCalls.push(res),
        }),
      )
    })

    expect(container.querySelector('[data-slot="market-degraded-banner"]')?.textContent).toContain('本地镜像')
    expect(container.querySelector('[data-slot="market-dataset-card"]')?.textContent).toContain('医学老年公共追踪队列数据库')

    // Open dataset detail view (概述 | 文件 | CLI 使用)
    const viewBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('查看概述与 CLI'))!
    await act(async () => {
      viewBtn.click()
    })
    expect(container.querySelector('[data-slot="dataset-readme-view"]')?.textContent).toContain('CHARLS 与 ELSA/SHARE')

    // Switch to CLI 使用 tab
    const cliTab = container.querySelector('[data-slot="dataset-detail-tab-cli"]') as HTMLButtonElement
    await act(async () => {
      cliTab.click()
    })
    expect(container.querySelector('[data-slot="dataset-cli-view"]')?.textContent).toContain('aging_cohort_cli.py')

    // Click 使用文件（导入当前课题）
    const useBtn = container.querySelector('[data-slot="dataset-use-files-btn"]') as HTMLButtonElement
    await act(async () => {
      useBtn.click()
    })
    expect(attachedCalls).toEqual([
      {
        objectId: 'obj-ds-1',
        title: '医学老年公共追踪队列数据库（7库）',
        datasetPath: 'library/datasets/medical-aging-cohorts',
      },
    ])
    // Verify MarkdownView renders parsed headings/code blocks rather than raw <pre> markdown
    const overviewTab = container.querySelector('[data-slot="dataset-detail-tab-overview"]') as HTMLButtonElement
    await act(async () => {
      overviewTab.click()
    })
    const readmeHost = container.querySelector('[data-slot="dataset-readme-view"]')
    expect(readmeHost?.tagName).toBe('DIV')
    expect(readmeHost?.querySelector('h1, h2, h3')).not.toBeNull()
  })

  it('supports dedicated workshop mode, renamed 能力市场 tab in ResearchSkillHub, and inline local image rendering in AgentChatThread', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          repo: 'YangAeronautics/werden-science-agents',
          packs: [],
          installedDatasets: [],
          installedState: { datasets: [], agents: [], skills: [] },
          workshopPacks: [],
          degraded: false,
          reason: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    // 1. Dedicated left-sidebar workshop mode renders workshop header directly without market tabs
    await act(async () => {
      root!.render(createElement(MarketHubPanel, { mode: 'workshop' }))
    })
    expect(container.querySelector('[data-slot="werden-workshop-header"]')?.textContent).toContain('创造工坊')
    expect(container.querySelector('[data-slot="market-tab-datasets"]')).toBeNull()

    // 2. ResearchSkillHub uses 能力市场 instead of 外部收编
    await act(async () => {
      root!.render(
        createElement(ResearchSkillHub, {
          skills: [],
          catalogImport: createElement('div', null, 'market-slot'),
        }),
      )
    })
    expect(container.textContent).toContain('能力市场')
    expect(container.textContent).not.toContain('外部收编')

    // 3. AgentChatThread renders inline local images through renderLocalImage
    await act(async () => {
      root!.render(
        createElement(AgentChatThread, {
          messages: [
            {
              id: 'm1',
              role: 'assistant',
              parts: [
                {
                  type: 'text',
                  text: '图表如下：\n\n![HR 与 RD 森林图](topics/t1/work/figures/fig3_forest_rd.png)',
                },
              ],
            },
          ],
          renderLocalImage: (href, alt) =>
            createElement('img', {
              'data-slot': 'test-inline-img',
              src: `/werden/api/workspace/image?path=${encodeURIComponent(href)}`,
              alt,
            }),
        }),
      )
    })
    const img = container.querySelector('img[data-slot="test-inline-img"]') as HTMLImageElement | null
    expect(img).not.toBeNull()
    expect(img?.alt).toBe('HR 与 RD 森林图')
    expect(img?.getAttribute('src')).toBe(
      '/werden/api/workspace/image?path=topics%2Ft1%2Fwork%2Ffigures%2Ffig3_forest_rd.png',
    )
  })
})
