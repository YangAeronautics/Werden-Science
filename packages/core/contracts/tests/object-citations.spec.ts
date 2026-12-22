import { expect, it } from 'vitest'
import { parseObjectCitations } from '../src/object-citations.ts'

it('preserves repeated occurrences, grouped references, CRLF and UTF-16 source coordinates', () => {
  const marker = '[[cite:a, werden:anchor/b]]'
  const source = `😀 句一 ${marker}\r\n句二 [[cite:a]]`
  const parsed = parseObjectCitations(source)
  expect(parsed.truncated || parsed.malformed).toBe(false)
  expect(parsed.occurrences.map(row => [row.anchorId, row.line, source.slice(row.start, row.end)])).toEqual([
    ['a', 1, marker], ['b', 1, marker], ['a', 2, '[[cite:a]]'],
  ])
})

it('does not mask citations after a currency sign, and never treats ambiguous spans as audited', () => {
  expect(parseObjectCitations('成本 $5，见 [[cite:a]]')).toMatchObject({ occurrences: [{ anchorId: 'a' }], malformed: false })
  expect(parseObjectCitations('`code\n[[cite:b]]` outside [[cite:c]]')).toMatchObject({ occurrences: [{ anchorId: 'c' }] })
  for (const source of ['$$\n[[cite:a]]', '`code [[cite:a]]', '```\n[[cite:b]]']) {
    expect(parseObjectCitations(source).malformed).toBe(true)
  }
})

it('ignores code, link text, math and escaped examples; invalid markers never become evidence', () => {
  const text = ['```md', '[[cite:code]]', '```', '~~~js', '[[cite:escaped]]', '~~~',
    '    [[cite:indented]]', '`[[cite:inline]]` $[[cite:math]]$ \\[[cite:escaped]]',
    '[title [[cite:link]]](https://example.invalid) ![x](example/[[cite:target]])',
    '[[cite:ok]] [[cite:two,]] [[cite:not closed', '$$', '[[cite:equation]]', '$$'].join('\n')
  expect(parseObjectCitations(text)).toMatchObject({ occurrences: [{ anchorId: 'ok' }], malformed: true, truncated: false })
  expect(parseObjectCitations('[[cite:id]]'.repeat(1025))).toMatchObject({ truncated: true })
})
