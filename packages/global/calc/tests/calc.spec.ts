import { Context, FiberState } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { expect, it } from 'vitest'
import { resolveDate } from '../src/calendar.ts'
import { CalcError } from '../src/errors.ts'
import * as plugin from '../src/index.ts'
import { evaluate, exact } from '../src/rational.ts'
import { convert, temperature } from '../src/units.ts'

const limits = { maxBits: 1_000_000 }
const length = 4096

function exec(signal = new AbortController().signal): ToolRunContext {
  return { signal } as ToolRunContext
}

async function mount() {
  const registered = new Map<string, ToolDefinition>()
  const ctx = new Context()
  ctx.provide('tools', {
    register(definition: ToolDefinition) {
      registered.set(definition.name, definition)
      return () => { registered.delete(definition.name) }
    },
  })
  const fiber = ctx.plugin(plugin)
  await fiber.await()
  return { ctx, fiber, registered }
}

it('evaluates exact rationals and stops on zero division, length, and bit size', () => {
  expect(exact(evaluate('0.1+0.2', limits, length))).toBe('3/10')
  expect(exact(evaluate('1_000+0x10', limits, length))).toBe('1016')
  expect(exact(evaluate('1e3', limits, length))).toBe('1000')
  expect(exact(evaluate('2^10', limits, length))).toBe('1024')
  expect(exact(evaluate('fact(5)', limits, length))).toBe('120')
  expect(exact(evaluate('gcd(12,18)', limits, length))).toBe('6')
  expect(() => evaluate('1/0', limits, length)).toThrow(CalcError)
  expect(() => evaluate('1/0', limits, length)).toThrow(expect.objectContaining({ code: 'CALC_DIVISION_BY_ZERO' }))
  expect(() => evaluate(`${'1+'.repeat(3000)}1`, limits, 4096)).toThrow(expect.objectContaining({ code: 'CALC_LIMIT_EXCEEDED' }))
  expect(() => evaluate('2^1000001', limits, length)).toThrow(expect.objectContaining({ code: 'CALC_LIMIT_EXCEEDED' }))
  expect(evaluate('2^(1/2)', limits, length)).toMatchObject({ approximate: true })
  expect(() => convert('sqrt(2)', 'm', 'm', limits, length)).toThrow(CalcError)
})

it('labels approximate roots and fractional powers through compound expressions', async () => {
  const { ctx, registered } = await mount()
  try {
    const tool = registered.get('calc_eval')!
    const calc = (expression: string) => tool.execute({ expression, places: 6 }, exec())
    for (const [expression, decimal] of [['sqrt(2)', '1.414214'], ['4^(-1/2)', '0.5'], ['1+sqrt(9)*2', '7'], ['0**0.2', '0']] as const) {
      const output = await calc(expression)
      expect(output).toMatchObject({ decimal, approximate: true })
      expect(output).not.toHaveProperty('exact')
      expect(tool.output.render({ expression }, output)[0]).toMatchObject({ text: '≈ ' + decimal })
    }
    expect(await calc('2^-3')).toEqual({ exact: '1/8', decimal: '0.125' })
    for (const expression of ['sqrt(-1)', '(-2)^0.5']) await expect(calc(expression)).rejects.toMatchObject({ code: 'CALC_UNDEFINED' })
    await expect(calc('0^-0.5')).rejects.toMatchObject({ code: 'CALC_DIVISION_BY_ZERO' })
    await expect(calc('2^10000.5')).rejects.toMatchObject({ code: 'CALC_LIMIT_EXCEEDED' })
    await expect(calc('sqrt(1,2)')).rejects.toMatchObject({ code: 'CALC_SYNTAX' })
  } finally {
    await ctx.fiber.dispose()
    expect(registered.size).toBe(0)
  }
})

it('converts units and temperature exactly', () => {
  const gib = convert('1', 'GiB', 'MB', limits, length)
  expect(exact(gib.value)).toBe('16777216/15625')
  expect(exact(temperature('0', 'C', 'F', limits, length).value)).toBe('32')
  expect(exact(temperature('100', 'C', 'F', limits, length).value)).toBe('212')
  expect(exact(temperature('0', 'C', 'K', limits, length).value)).toBe('5463/20')
  expect(() => convert('1', 'g', 'm', limits, length)).toThrow(expect.objectContaining({ code: 'CALC_UNIT_MISMATCH' }))
})

it('adds calendar months and keeps local time across a DST change', () => {
  expect(resolveDate({ date: '2026-01-31', add: '1mo' }, 0).local).toBe('2026-02-28T00:00:00')
  expect(resolveDate({ date: '2024-01-31', add: '1mo' }, 0).local).toBe('2024-02-29T00:00:00')
  const crossed = resolveDate({ date: '2026-03-07T12:00:00', add: '1d', timeZone: 'America/New_York' }, 0)
  expect(crossed.local).toBe('2026-03-08T12:00:00')
  expect(crossed.timeZone).toBe('America/New_York')
  const gap = resolveDate({ date: '2026-01-01', to: '2026-01-03' }, 0)
  expect(gap.between).toMatchObject({ days: 2, calendarDays: 2 })
  expect(resolveDate({ date: '2021-01-01' }, 0).isoWeek).toBe('2020-W53')
})

it('registers the three tools and removes them on dispose', async () => {
  expect(plugin.Config({})).toMatchObject({ maxBits: 1_000_000, maxExpressionLength: 4096, places: 20 })
  const { ctx, fiber, registered } = await mount()
  expect(fiber.state).toBe(FiberState.ACTIVE)
  expect([...registered.keys()].sort()).toEqual(['calc_convert', 'calc_date', 'calc_eval'])
  const tool = registered.get('calc_eval')
  if (!tool) throw new Error('missing calc_eval')
  const value = await tool.execute({ expression: '0.1+0.2' }, exec()) as { exact: string, decimal: string }
  expect(value).toEqual({ exact: '3/10', decimal: '0.3' })
  expect(tool.output.render({ expression: '0.1+0.2' }, value)[0]).toMatchObject({ text: '3/10 = 0.3' })
  const abort = new Error('stop')
  await expect(tool.execute({ expression: '1+1' }, exec(AbortSignal.abort(abort)))).rejects.toBe(abort)
  await fiber.dispose()
  expect(fiber.state).toBe(FiberState.DISPOSED)
  expect(registered.size).toBe(0)
  expect(ctx.get('tools')).toBeDefined()
  await ctx.fiber.dispose()
})

it('does not treat CalcError as a generic failure class', () => {
  const error = new CalcError('停止', 'CALC_LIMIT_EXCEEDED')
  expect(error).toBeInstanceOf(HarnessError)
  expect(error.code).toBe('CALC_LIMIT_EXCEEDED')
})

it('documents rational-only boundaries on calc_eval description', async () => {
  const { calcEvalTool } = await import('../src/tools.ts')
  const tool = calcEvalTool({ maxExpressionLength: 256, places: 20, maxBits: 1024, maxExponent: 100, maxFactorial: 20, maxSteps: 1000 })
  expect(tool.description).toContain('sqrt(x)')
  expect(tool.description).toContain('浮点近似值')
  expect(tool.description).toContain('Python')
})
