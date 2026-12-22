import { expect, it } from 'vitest'
import { BUILTIN_PRESET_IDS, INTAKE_FIELDS, INTAKE_PRESET, WERDEN_OBJECT_KINDS, isBuiltinPreset } from '../src/index.ts'

it('keeps the intake contract separate from user agents and scientific deliverables', () => {
  expect(INTAKE_FIELDS).toEqual(['title','coreQuestion','goal','subject'])
  expect(INTAKE_PRESET).toBe('werden-topic-intake')
  expect(isBuiltinPreset(INTAKE_PRESET)).toBe(true)
  expect(BUILTIN_PRESET_IDS).not.toContain(INTAKE_PRESET)
  expect(WERDEN_OBJECT_KINDS).not.toContain('question')
})

import { expectTypeOf } from 'vitest'
import type { IntakePreview, IntakeWindow, TopicSources } from '../src/index.ts'

it('locks the layered preview contract used by outline and windowed reads', () => {
  expectTypeOf<IntakePreview['window']>().toEqualTypeOf<IntakeWindow | undefined>()
  expectTypeOf<IntakeWindow['mode']>().toEqualTypeOf<'head' | 'tail' | 'range' | 'outline'>()
  expectTypeOf<IntakeWindow['of']>().toEqualTypeOf<number | undefined>()
  expectTypeOf<Parameters<TopicSources['preview']>[1]>().toHaveProperty('mode')
  expectTypeOf<Parameters<TopicSources['preview']>[1]>().toHaveProperty('fromTurn')
})
