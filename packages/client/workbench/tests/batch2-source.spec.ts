import { describe, expect, it } from 'vitest'
import { surfaceDataFromSnapshot } from '../src/client/research-source.ts'

const baseSnapshot = {
  topics: [
    { id: 'topic-1', title: '实验与图表课题', summary: 'Batch 2 映射测试', phase: 'experiment', updatedAt: 10 },
    { id: 'topic-2', title: '跨课题引用目标', summary: '共享对象测试', phase: 'writing', updatedAt: 20 },
  ],
  bindings: [],
  presets: [
    { id: 'werden-supervisor', enabled: true, title: '小准 · 课题总控' },
  ],
  nodes: [
    {
      id: 'surv-1',
      topicId: 'topic-1',
      kind: 'survey',
      title: '鲸吞文献调研',
      status: 'completed',
      subtype: 'whale',
      metaLabel: '定稿',
      position: { x: 10, y: 20 },
    },
    {
      id: 'fig-1',
      topicId: 'topic-1',
      kind: 'figure',
      title: 'Fig.1 主结果对比图',
      status: 'completed',
      subtype: 'quantitative_py',
      metaLabel: 'Fig.1',
      position: { x: 120, y: 40 },
    },
    {
      id: 'tbl-1',
      topicId: 'topic-1',
      kind: 'table',
      title: 'Tab.1 主指标汇总表',
      status: 'needs-review',
      subtype: 'summary_table',
      metaLabel: 'Tab.1 · 待刷新',
      position: { x: 240, y: 60 },
    },
    {
      id: 'ds-1',
      topicId: 'topic-1',
      kind: 'dataset',
      title: '风洞实测数据集',
      status: 'idle',
      subtype: '',
      metaLabel: '已校验',
      position: { x: 360, y: 80 },
    },
  ],
}

describe('Batch 2 snapshot mapping (NODE_KIND.table, subtype, metaLabel, TopicNode filtering)', () => {
  it('maps kind="table" into graphNodes via NODE_KIND.table and preserves subtype & metaLabel', () => {
    const data = surfaceDataFromSnapshot(baseSnapshot)
    expect(data).toBeDefined()

    const tableNode = data?.graphNodes?.find(n => n.id === 'tbl-1')
    expect(tableNode).toMatchObject({
      id: 'tbl-1',
      topicId: 'topic-1',
      kind: 'table',
      title: 'Tab.1 主指标汇总表',
      state: 'attention',
      subtype: 'summary_table',
      metaLabel: 'Tab.1 · 待刷新',
      x: 240,
      y: 60,
    })

    const figureNode = data?.graphNodes?.find(n => n.id === 'fig-1')
    expect(figureNode).toMatchObject({
      id: 'fig-1',
      kind: 'figure',
      subtype: 'quantitative_py',
      metaLabel: 'Fig.1',
    })

    const surveyNode = data?.graphNodes?.find(n => n.id === 'surv-1')
    expect(surveyNode).toMatchObject({
      id: 'surv-1',
      kind: 'survey',
      subtype: 'whale',
      metaLabel: '定稿',
    })

    // Empty/whitespace subtype is omitted while non-empty metaLabel is preserved
    const datasetNode = data?.graphNodes?.find(n => n.id === 'ds-1')
    expect(datasetNode).toMatchObject({
      id: 'ds-1',
      kind: 'dataset',
      metaLabel: '已校验',
    })
    expect(datasetNode).not.toHaveProperty('subtype')
  })

  it('filters "table" safely out of TopicNode lists while keeping non-table nodes intact', () => {
    const data = surfaceDataFromSnapshot(baseSnapshot)
    const topic1 = data?.topics?.find(t => t.id === 'topic-1')
    expect(topic1).toBeDefined()

    const topicNodeIds = topic1!.nodes.map(n => n.id)
    const topicNodeKinds = topic1!.nodes.map(n => n.kind)

    expect(topicNodeIds).toEqual(['surv-1', 'fig-1', 'ds-1'])
    expect(topicNodeKinds).toEqual(['survey', 'figure', 'dataset'])
    expect(topicNodeIds).not.toContain('tbl-1')
    expect(topicNodeKinds).not.toContain('table')
  })

  it('projects ghost table objects in topicCanvases via NODE_KIND.table without polluting TopicNode', () => {
    const data = surfaceDataFromSnapshot({
      ...baseSnapshot,
      topicCanvases: [
        {
          topicId: 'topic-2',
          ghostObjects: [
            {
              objectId: 'tbl-ghost',
              kind: 'table',
              title: '共享结果表',
              originTopicId: 'topic-1',
              originTopicTitle: '实验与图表课题',
            },
          ],
          edges: [],
        },
      ],
    })

    const ghostTable = data?.graphNodes?.find(n => n.id === 'tbl-ghost')
    expect(ghostTable).toMatchObject({
      id: 'tbl-ghost',
      topicId: 'topic-2',
      kind: 'table',
      title: '共享结果表',
      ghost: { topicId: 'topic-1', topicTitle: '实验与图表课题' },
    })

    const topic2 = data?.topics?.find(t => t.id === 'topic-2')
    expect(topic2?.nodes).toEqual([])
  })
})
