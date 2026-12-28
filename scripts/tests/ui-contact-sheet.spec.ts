import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOARD_COLS,
  DEFAULT_BOARD_TILE_WIDTH,
  DEFAULT_MAX_BOARD_DIMENSION,
  DEFAULT_TILES_PER_BOARD,
  classifyContactSheetGroup,
  escapeHtml,
  planContactSheetBoards,
  planContactSheetLayout,
  renderContactSheetHtml,
  renderContactSheetIndexMarkdown,
} from '../ui-contact-sheet.mjs'

describe('ui-contact-sheet pure helpers', () => {
  it('escapeHtml escapes markup characters safely', () => {
    expect(escapeHtml(`<img src="x" onerror='y'>&`)).toBe('&lt;img src=&quot;x&quot; onerror=&#39;y&#39;&gt;&amp;')
  })

  it('planContactSheetLayout computes grid dimensions and auto-shrinks very tall sheets', () => {
    const small = planContactSheetLayout({ count: 10, cols: 4, tileWidth: 440 })
    expect(small.rows).toBe(3)
    expect(small.width).toBe(28 * 2 + 4 * 440 + 3 * 16)
    expect(small.estimatedHeight).toBeLessThan(5000)

    const tall = planContactSheetLayout({ count: 260, cols: 4, tileWidth: 440 })
    expect(tall.tileWidth).toBeLessThan(440)
    expect(tall.estimatedHeight).toBeLessThanOrEqual(14500)
  })

  it('renderContactSheetHtml renders title, meta chips, escaped labels/codes and every tile', () => {
    const html = renderContactSheetHtml({
      title: '总览 <测试>',
      subtitle: '一镜到底',
      meta: ['35/35 PASS', '34 弹层'],
      cols: 3,
      tileWidth: 400,
      items: [
        { src: 'http://sheet.local/img/0', code: '01-home', label: '对话首页 <script>alert(1)</script>' },
        { src: 'http://sheet.local/img/1', code: '02-settings', label: '设置 · 外观与阅读' },
      ],
    })
    expect(html).toContain('总览 &lt;测试&gt;')
    expect(html).toContain('35/35 PASS')
    expect(html).toContain('grid-template-columns: repeat(3, 400px)')
    expect(html).toContain('data-sheet-tile="1"')
    expect(html).toContain('data-sheet-tile="2"')
    expect(html).toContain('01-home')
    expect(html).toContain('对话首页 &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('http://sheet.local/img/1')
  })

  it('classifies screenshots into review groups for paged boards', () => {
    expect(classifyContactSheetGroup({ file: 'firstrun-topic-01.jpg' })).toBe('首启引导')
    expect(classifyContactSheetGroup({ file: 'settings-appearance.jpg' })).toBe('设置与换肤')
    expect(classifyContactSheetGroup({ file: 'narrow-forum.jpg' })).toBe('1024 窄屏复测')
    expect(classifyContactSheetGroup({ file: '01-home.jpg' })).toBe('对话与顶栏')
    expect(classifyContactSheetGroup({ file: 'agent-dropdown.png', label: '顶栏分身选择下拉' })).toBe('对话与顶栏')
    expect(classifyContactSheetGroup({ file: 'library-papers.jpg' })).toBe('素材库')
    expect(classifyContactSheetGroup({ file: 'skills-market.jpg' })).toBe('科研能力库')
    expect(classifyContactSheetGroup({ file: 'forum-login-guide.jpg' })).toBe('社区论坛')
    expect(classifyContactSheetGroup({ file: 'x.jpg', group: '自定义组' })).toBe('自定义组')
  })

  it('plans paged boards capped for vision-friendly dimensions with continuous global indices', () => {
    const items = Array.from({ length: 13 }, (_, i) => ({ file: `library-${String(i + 1).padStart(2, '0')}.jpg`, label: `素材 ${i + 1}` }))
    const boards = planContactSheetBoards({
      items,
      cols: DEFAULT_BOARD_COLS,
      tileWidth: DEFAULT_BOARD_TILE_WIDTH,
      tilesPerBoard: DEFAULT_TILES_PER_BOARD,
      maxBoardDimension: DEFAULT_MAX_BOARD_DIMENSION,
    })
    expect(boards.map(board => board.items.length)).toEqual([6, 6, 1])
    expect(boards.every(board => board.group === '素材库')).toBe(true)
    expect(boards.every(board => board.layout.width <= DEFAULT_MAX_BOARD_DIMENSION && board.layout.estimatedHeight <= DEFAULT_MAX_BOARD_DIMENSION)).toBe(true)
    expect(boards.flatMap(board => board.items.map(item => item.globalIndex))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
    expect(boards.map(board => board.boardNumber)).toEqual([1, 2, 3])
  })

  it('renders board headers with global tile numbers and markdown index mapping boards to source files', () => {
    const html = renderContactSheetHtml({
      title: '第 2/3 板',
      boardNumber: 2,
      boardTotal: 3,
      group: '素材库',
      items: [{ src: 'http://sheet.local/img/0', file: 'library-papers.jpg', code: 'library-papers', label: '素材库 · 论文库', globalIndex: 7 }],
    })
    expect(html).toContain('data-board-number="2"')
    expect(html).toContain('data-sheet-group="素材库"')
    expect(html).toContain('#07')

    const md = renderContactSheetIndexMarkdown({
      itemsCount: 7,
      boards: [{
        boardNumber: 1,
        file: 'board-01.jpg',
        relPath: 'contact-sheets/board-01.jpg',
        group: '素材库',
        width: 1352,
        height: 1042,
        tileCount: 6,
        firstIndex: 1,
        lastIndex: 6,
        bytes: 500000,
        items: [{ index: 1, file: 'library-papers.jpg', label: '素材库 · 论文库' }],
      }],
    })
    expect(md).toContain('contact-sheets/board-01.jpg')
    expect(md).toContain('#01')
    expect(md).toContain('library-papers.jpg')
    expect(md).toContain('1568')
  })
})
