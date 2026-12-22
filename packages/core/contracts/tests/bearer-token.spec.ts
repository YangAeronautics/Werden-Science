import { expect, it } from 'vitest'
import { normalizeBearerToken } from '../src/index.ts'

it('keeps the case and padding of a single Bearer token, without retaining a pasted scheme', () => {
  const token = 'A.b~_+-/z=='
  for (const input of [token, `  ${token}\n`, ` \tBeAreR  ${token}  `, `Bearer\t${token}`]) {
    expect(normalizeBearerToken(input)).toBe(token)
  }
  expect(normalizeBearerToken('BearerToken')).toBe('BearerToken')
  expect(normalizeBearerToken(undefined)).toBeUndefined()
  expect(normalizeBearerToken(' \t\r\n')).toBeUndefined()
})

it('rejects ambiguous or unsafe values instead of concatenating fragments', () => {
  for (const input of ['Bearer ', 'bearer BEARER', 'Bearer Bearer value', 'A B', 'A\r\nX: y', 'Bearer\nA',
    'A\u0000B', 'A\u200bB', '授权', '"quoted"', 'Basic A', 'a=b', 'x'.repeat(8193)]) {
    expect(normalizeBearerToken(input)).toBeNull()
  }
})
