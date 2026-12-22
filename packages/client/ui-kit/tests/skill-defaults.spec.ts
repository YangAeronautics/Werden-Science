import { describe, expect, it } from 'vitest'
import { renderPatch } from '../../../bundle/science/generate-patch.ts'
import { BUILTIN_PRESET_SKILLS, BUILTIN_SKILL_GROUPS, defaultSkillIds, mergeDefaultSkills, stripDefaultSkills } from '../src/client/skill-defaults.ts'

function presetGroups(): Record<string, string[]> {
  const groups: Record<string, string[]> = {}
  for (const match of renderPatch().matchAll(/providerName: (werden-[a-z-]+)-skills, groups: \[([^\]]+)\](?:, skills: \[([^\]]+)\])?/g)) {
    groups[match[1]!] = match[2]!.split(',').map(item => item.trim())
  }
  return groups
}

function presetWhitelists(): Record<string, string[]> {
  const whitelists: Record<string, string[]> = {}
  for (const match of renderPatch().matchAll(/providerName: (werden-[a-z-]+)-skills, groups: \[[^\]]+\], skills: \[([^\]]+)\]/g)) {
    whitelists[match[1]!] = match[2]!.split(',').map(item => item.trim())
  }
  return whitelists
}

describe('default skills shown for built-in presets', () => {
  it('matches the skill groups the bundle mounts in each preset', () => {
    const bundled = presetGroups()
    expect(Object.keys(bundled).sort()).toEqual(Object.keys(BUILTIN_SKILL_GROUPS).sort())
    for (const [id, groups] of Object.entries(BUILTIN_SKILL_GROUPS)) {
      expect([...bundled[id]!].sort(), id).toEqual([...groups].sort())
    }
  })

  it('matches the exact referee whitelists the bundle mounts', () => {
    const bundled = presetWhitelists()
    expect(Object.keys(bundled).sort()).toEqual(Object.keys(BUILTIN_PRESET_SKILLS).sort())
    for (const [id, skills] of Object.entries(BUILTIN_PRESET_SKILLS)) {
      expect([...bundled[id]!].sort(), id).toEqual([...skills].sort())
    }
  })

  it('projects catalog rows by group and adds nothing for custom agents', () => {
    const catalog = [
      { id: 'evidence-discipline', tags: ['shared'] },
      { id: 'figures', tags: ['figures'] },
      { id: 'bayesian-inference', tags: ['disciplines'] },
    ]
    expect(defaultSkillIds('werden-supervisor', catalog)).toEqual(['evidence-discipline'])
    expect(defaultSkillIds('werden-math', catalog)).toEqual(['evidence-discipline'])
    expect(defaultSkillIds('werden-experiment', catalog)).toEqual(['evidence-discipline', 'bayesian-inference'])
    expect(defaultSkillIds('werden-figures', catalog)).toEqual(['evidence-discipline', 'figures'])
    expect(defaultSkillIds('custom-1', catalog)).toEqual([])
  })

  it('keeps each referee to its own audit whitelist', () => {
    const catalog = [
      { id: 'idea-referee', tags: ['audit'] },
      { id: 'paper-and-eval-check', tags: ['audit'] },
      { id: 'pre-submission-review', tags: ['audit'] },
      { id: 'acceptance-checks', tags: ['shared'] },
      { id: 'evidence-discipline', tags: ['shared'] },
      { id: 'research-methodology', tags: ['shared'] },
    ]
    expect(defaultSkillIds('werden-ideation-referee', catalog))
      .toEqual(['idea-referee', 'acceptance-checks', 'evidence-discipline', 'research-methodology'])
    expect(defaultSkillIds('werden-audit-referee', catalog))
      .toEqual(['paper-and-eval-check', 'pre-submission-review', 'acceptance-checks', 'evidence-discipline', 'research-methodology'])
  })

  it('renders defaults as mounted chips and keeps them out of the saved revision', () => {
    const catalog = [
      { id: 'evidence-discipline', tags: ['shared'] },
      { id: 'figures', tags: ['figures'] },
      { id: 'bayesian-inference', tags: ['disciplines'] },
    ]
    expect(mergeDefaultSkills('werden-figures', ['bayesian-inference'], catalog))
      .toEqual(['evidence-discipline', 'figures', 'bayesian-inference'])
    expect(mergeDefaultSkills('werden-supervisor', ['evidence-discipline', 'figures'], catalog))
      .toEqual(['evidence-discipline', 'figures'])
    expect(stripDefaultSkills('werden-figures', ['evidence-discipline', 'figures', 'bayesian-inference'], catalog))
      .toEqual(['bayesian-inference'])
    expect(stripDefaultSkills('custom-1', ['evidence-discipline'], catalog)).toEqual(['evidence-discipline'])
  })
})
