import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { readFrames, replay } from '../replay-dialogue.mjs'

describe('opt-in local recording replay', () => {
  it('loads every concatenated frame without copying a recording to the repo', () => {
    const bytes = Buffer.concat(['{"seq":1}\n', '{"seq":2}\n'].map(row => zstdCompressSync(Buffer.from(row))))
    expect(readFrames(bytes)).toEqual([{ seq: 1 }, { seq: 2 }])
    expect(() => readFrames(Buffer.from('not a recording'))).toThrow()
  })
  it('does not report success for missing scenarios', () => {
    for (const scenario of ['context', 'interrupted', 'long', 'invalid']) expect(() => replay([], scenario)).toThrow()
  })
})
