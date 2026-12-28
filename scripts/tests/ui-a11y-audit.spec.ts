import { describe, expect, it } from 'vitest'
import {
  accumulateA11yTotals,
  analyzeA11yFindings,
  blendSrgb,
  contrastRatio,
  emptyA11yTotals,
  parseCssColor,
  rectPassesSpacingException,
  relativeLuminance,
} from '../ui-a11y-audit.mjs'

describe('ui-a11y-audit pure helpers (ui-ux-pro-max inspired)', () => {
  it('parses rgb, color(srgb), oklch, oklab and transparent colors into sRGB', () => {
    expect(parseCssColor('rgb(255, 255, 255)')).toMatchObject({ r: 1, g: 1, b: 1, a: 1 })
    expect(parseCssColor('rgba(0, 0, 0, 0.5)')).toMatchObject({ r: 0, g: 0, b: 0, a: 0.5 })
    const srgb = parseCssColor('color(srgb 0.2 0.4 0.6 / 50%)')
    expect(srgb.r).toBeCloseTo(0.2, 4)
    expect(srgb.a).toBeCloseTo(0.5, 4)
    const white = parseCssColor('oklch(1 0 0)')
    expect(white.r).toBeCloseTo(1, 2)
    expect(white.g).toBeCloseTo(1, 2)
    expect(white.b).toBeCloseTo(1, 2)
    const dark = parseCssColor('oklch(0.205 0 0)')
    expect(dark.r).toBeLessThan(0.12)
    expect(dark.r).toBeCloseTo(dark.g, 4)
    const oklab = parseCssColor('oklab(0.82 0.00871558 0.0996195 / 0.9)')
    expect(oklab).not.toBeNull()
    expect(oklab.r).toBeGreaterThan(0.6)
    expect(oklab.g).toBeGreaterThan(0.5)
    expect(oklab.a).toBeCloseTo(0.9, 4)
    expect(parseCssColor('transparent').a).toBe(0)
    expect(parseCssColor('not-a-color')).toBeNull()
  })

  it('computes WCAG contrast ratios and alpha compositing', () => {
    const black = { r: 0, g: 0, b: 0, a: 1 }
    const white = { r: 1, g: 1, b: 1, a: 1 }
    expect(relativeLuminance(white)).toBeCloseTo(1, 4)
    expect(relativeLuminance(black)).toBeCloseTo(0, 4)
    expect(contrastRatio(black, white)).toBeCloseTo(21, 2)
    const halfWhiteOnBlack = blendSrgb({ r: 1, g: 1, b: 1, a: 0.5 }, black)
    expect(halfWhiteOnBlack.r).toBeCloseTo(0.5, 4)
    expect(contrastRatio(white, { r: 1, g: 1, b: 1, a: 1 })).toBeCloseTo(1, 2)
  })

  it('applies WCAG 2.5.8 target-size spacing exception for small isolated controls', () => {
    const big = { left: 0, top: 0, width: 32, height: 32 }
    expect(rectPassesSpacingException(big, [])).toBe(true)
    const small = { left: 100, top: 100, width: 32, height: 18 }
    const far = { left: 100, top: 160, width: 32, height: 18 }
    expect(rectPassesSpacingException(small, [far])).toBe(true)
    const crowded = { left: 100, top: 114, width: 32, height: 18 }
    expect(rectPassesSpacingException(small, [crowded])).toBe(false)
  })

  it('maps accessibility metrics into principle findings and accumulates totals', () => {
    const a11y = {
      root: 'research-workbench',
      contrast: {
        checked: 10,
        violationCount: 2,
        violations: [
          { tag: 'P', slot: '', text: '低对比', ratio: 2.4, required: 4.5, fontSize: 12, fontWeight: 400, color: 'rgb(160,160,160)', effectiveBg: 'rgb(230,230,230)' },
          { tag: 'SPAN', slot: 'meta', text: '次要说明', ratio: 3.8, required: 4.5, fontSize: 12, fontWeight: 400, color: 'rgb(130,130,130)', effectiveBg: 'rgb(255,255,255)' },
        ],
      },
      iconButtonsWithoutLabel: { count: 1, samples: [{ cls: 'size-4', slot: 'close' }] },
      smallTargets: { count: 0, exemptBySpacing: 3, samples: [] },
      unlabeledControls: { count: 1, samples: [{ tag: 'INPUT', placeholder: '搜索', slot: 'search' }] },
      imagesNoAlt: { count: 1, samples: [{ src: 'a.png', cls: 'img' }] },
      emojiControls: { count: 1, samples: [{ tag: 'BUTTON', text: '🚀 启动', slot: '' }] },
      smallTexts: { count: 1, samples: [{ text: '很长的正文内容示例', fontSize: 11, slot: '' }] },
      lineHeightIssues: { count: 1, samples: [{ text: '很长的正文内容示例文字', ratio: 1.2, slot: '' }] },
    }
    const findings = analyzeA11yFindings(a11y, '测试页', 'test.jpg')
    expect(findings.some(f => f.ruleId === 'P2' && f.severity === 'P1' && f.title.includes('对比度'))).toBe(true)
    expect(findings.some(f => f.ruleId === 'P2' && f.severity === 'P2' && f.title.includes('对比度'))).toBe(true)
    expect(findings.some(f => f.ruleId === 'P6' && f.severity === 'P1' && f.title.includes('图标按钮'))).toBe(true)
    expect(findings.some(f => f.ruleId === 'P6' && f.title.includes('表单控件'))).toBe(true)
    expect(findings.some(f => f.ruleId === 'P7' && f.title.includes('alt'))).toBe(true)
    expect(findings.some(f => f.ruleId === 'P4' && f.title.includes('Emoji'))).toBe(true)
    expect(findings.some(f => f.ruleId === 'P7' && f.title.includes('12px'))).toBe(true)
    expect(findings.some(f => f.ruleId === 'P7' && f.title.includes('行高'))).toBe(true)
    expect(findings.every(f => f.page === '测试页' && f.screenshot === 'test.jpg')).toBe(true)

    const totals = accumulateA11yTotals(emptyA11yTotals(), a11y)
    expect(totals.screensAudited).toBe(1)
    expect(totals.contrastChecked).toBe(10)
    expect(totals.smallTargetsExemptBySpacing).toBe(3)
    expect(totals.iconButtonsMissing).toBe(1)
  })
})
