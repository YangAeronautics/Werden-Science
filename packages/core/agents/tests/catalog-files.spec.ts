import { expect, it } from 'vitest'
import { WerdenCatalog } from '../src/catalog/service.ts'

it('exposes the skill file tree and one text file, rejecting unknown skills and traversal', () => {
  const catalog = new WerdenCatalog()
  try {
    const detail = catalog.files('werden-plotting')
    expect(detail).toMatchObject({id: 'werden-plotting', group: 'figures'})
    expect(detail.meta).toBeDefined()
    expect(detail.files.some(file => file.path === 'SKILL.md')).toBe(true)
    expect(catalog.file('werden-plotting', 'SKILL.md').text.length).toBeGreaterThan(100)
    expect(() => catalog.files('not-installed')).toThrow(/SKILL_NOT_FOUND|技能不在随包目录/)
    expect(() => catalog.file('werden-plotting', '../package.json')).toThrow(/SKILL_FILE_UNAVAILABLE|技能文件不可读/)
    expect(() => catalog.file('not-installed', 'SKILL.md')).toThrow(/SKILL_NOT_FOUND|技能不在随包目录/)
  } finally {
    catalog.dispose()
  }
})
