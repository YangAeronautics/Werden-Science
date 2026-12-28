import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETUP_ITEMS,
  DEFAULT_SHOWCASE_SLIDES,
  resolveOnboardingMedia,
} from '../src/client/registry/blocks/agent-ui/research-workbench/research-first-run-data.ts'

const ONBOARDING_CODES = [
  'G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G08', 'G09',
  'G10a', 'G10b', 'G10c', 'G10d',
  'G11', 'G12', 'G13', 'G14', 'G15', 'G16', 'G17',
] as const

describe('first-run showcase data', () => {
  it('references every bundled onboarding media code and builds GIF + poster URLs', () => {
    const clipCodes = DEFAULT_SHOWCASE_SLIDES.flatMap(slide => slide.clips.map(clip => clip.code))
    expect(new Set(clipCodes)).toEqual(new Set(ONBOARDING_CODES))
    expect(DEFAULT_SHOWCASE_SLIDES).toHaveLength(7)
    for (const clip of DEFAULT_SHOWCASE_SLIDES.flatMap(slide => slide.clips)) {
      expect(clip.title.trim().length).toBeGreaterThan(0)
      expect(clip.caption.trim().length).toBeGreaterThan(0)
      expect(resolveOnboardingMedia('/werden/api/onboarding-media/', clip.code)).toEqual({
        mediaUrl: `/werden/api/onboarding-media/${clip.code}.gif`,
        posterUrl: `/werden/api/onboarding-media/${clip.code}-poster.png`,
      })
    }
  })

  it('keeps every setup media code inside the onboarding allowlist', () => {
    const setupCodes = DEFAULT_SETUP_ITEMS
      .map(item => item.mediaCode)
      .filter((code): code is string => Boolean(code))
    expect(setupCodes.length).toBeGreaterThan(0)
    for (const code of setupCodes) expect(ONBOARDING_CODES).toContain(code)
  })
})
