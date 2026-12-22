import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodeAgentArchive, encodeAgentArchive } from '../src/agent-archive.ts'
import { WorkspaceError } from '../src/facts.ts'

// Independently packed ZIP32 fixture, checked with Python zipfile.testzip() and read().
// manifest.json contains 123456789 (standard CRC-32 check value 0xcbf43926).
const fixture = Buffer.from(
  '504b0304140000080000000021002639f4cb09000000090000000d0000006d616e69666573742e6a736f6e313233343536373839' +
  '504b01021400140000080000000021002639f4cb09000000090000000d00000000000000000000000000000000006d616e69666573742e6a736f6e' +
  '504b050600000000010001003b000000340000000000', 'hex',
)
const central = 52
const end = fixture.length - 22
const limit = 180 * 1024

function rejects(action: () => unknown) {
  expect(action).toThrow(expect.objectContaining({ code: 'INVALID_AGENT_ARCHIVE' }))
}

describe('agent archive', () => {
  it('matches an independently verified store-only ZIP in both directions', () => {
    const files = new Map([['manifest.json', '123456789']])
    expect(encodeAgentArchive(files)).toEqual(fixture)
    expect(decodeAgentArchive(fixture)).toEqual(files)
  })

  it('sorts by ASCII name and preserves UTF-8, BOM, line endings and empty files in a sliced view', () => {
    const files = new Map([
      ['skills/1_a-b/SKILL.md', '\ufeff# 观察 🔭\r\n'],
      ['manifest.json', '{}'],
      [`agents/${'a'.repeat(128)}.json`, ''],
      ['agents/0.json', '{"name":"研究"}'],
    ])
    const bytes = encodeAgentArchive(files)
    expect(encodeAgentArchive(new Map([...files].reverse()))).toEqual(bytes)
    const padded = new Uint8Array(bytes.length + 8)
    padded.set(bytes, 4)
    const decoded = decodeAgentArchive(padded.subarray(4, -4))
    expect([...decoded.keys()]).toEqual([...files.keys()].sort())
    expect(decoded).toEqual(files)
  })

  it('bounds raw bytes including headers and counts UTF-8 bytes, not characters', () => {
    const overhead = fixture.length - 9
    const text = '文'.repeat(Math.floor((limit - overhead) / 3)) + 'x'.repeat((limit - overhead) % 3)
    const bytes = encodeAgentArchive(new Map([['manifest.json', text]]))
    expect(bytes.length).toBe(limit)
    expect(decodeAgentArchive(bytes).get('manifest.json')).toBe(text)
    rejects(() => encodeAgentArchive(new Map([['manifest.json', text + 'x']])))
    rejects(() => decodeAgentArchive(Buffer.alloc(limit + 1)))
  })

  it('allows exactly 100 files, rejects excess entries, empty archives and malformed strings', () => {
    const files = new Map([['manifest.json', '{}']])
    for (let i = 1; i < 100; i++) files.set(`agents/${i}.json`, '{}')
    const bytes = encodeAgentArchive(files)
    expect(decodeAgentArchive(bytes)).toEqual(files)
    files.set('agents/100.json', '{}')
    rejects(() => encodeAgentArchive(files))
    bytes.writeUInt16LE(101, bytes.length - 12)
    rejects(() => decodeAgentArchive(bytes))
    rejects(() => encodeAgentArchive(new Map()))
    rejects(() => encodeAgentArchive(new Map([['manifest.json', '\ud800']])))
    expect(() => decodeAgentArchive(new Uint8Array())).toThrow(WorkspaceError)
  })

  it.each([
    '../manifest.json', '/manifest.json', 'manifest.json\0', 'manifest.json\n', 'Manifest.json',
    'agents/../a.json', 'agents\\a.json', 'agents/A.json', 'agents/_a.json', 'agents/.json',
    `agents/${'a'.repeat(129)}.json`, 'skills/-a/SKILL.md', 'skills/a/skill.md', 'skills/a/run.js',
  ])('rejects a noncanonical path: %j', name => {
    rejects(() => encodeAgentArchive(new Map([[name, '']])))
  })

  it.each(['agents/a.json', 'agents/A.json', '../other.json', 'unknown/x.exe'])(
    'rejects a duplicate, alias or disallowed path even when both ZIP headers agree: %s', name => {
      const bytes = encodeAgentArchive(new Map([['agents/a.json', '1'], ['agents/b.json', '2']]))
      expect(name.length).toBe('agents/b.json'.length)
      bytes.write(name, bytes.indexOf('agents/b.json'))
      bytes.write(name, bytes.lastIndexOf('agents/b.json'))
      rejects(() => decodeAgentArchive(bytes))
    },
  )

  it('rejects malformed UTF-8 even with correct CRCs', () => {
    const bytes = Buffer.from(fixture)
    bytes[central - 1] = 0xff
    const checksum = crc32(bytes.subarray(central - 9, central))
    bytes.writeUInt32LE(checksum, 14)
    bytes.writeUInt32LE(checksum, central + 16)
    rejects(() => decodeAgentArchive(bytes))
  })

  it('rejects every truncation, leading or trailing bytes and concatenated archives', () => {
    for (let length = 0; length < fixture.length; length++) rejects(() => decodeAgentArchive(fixture.subarray(0, length)))
    for (const bytes of [Buffer.concat([fixture, fixture]), Buffer.concat([fixture, Buffer.of(0)]), Buffer.concat([Buffer.of(0), fixture])]) {
      rejects(() => decodeAgentArchive(bytes))
    }
  })

  it.each<[string, (zip: Buffer) => void]>([
    ['compression', zip => { zip.writeUInt16LE(8, 8); zip.writeUInt16LE(8, central + 10) }],
    ['symlink', zip => { zip[central + 5] = 3; zip.writeUInt16LE(0xa1ff, central + 40) }],
    ['data descriptor', zip => { zip[6] = 8; zip[central + 8] = 8 }],
    ['encryption', zip => { zip[6] = 1; zip[central + 8] = 1 }],
    ['extra fields', zip => { zip[28] = 1; zip[central + 30] = 1 }],
    ['corrupt data', zip => { zip[central - 1] = 0x30 }],
    ['wrong CRCs', zip => { zip.writeUInt32LE(0, 14); zip.writeUInt32LE(0, central + 16) }],
    ['conflicting names', zip => { zip[central + 46] = 0x61 }],
    ['conflicting sizes', zip => { zip.writeUInt32LE(8, 22) }],
    ['oversized data', zip => { zip.writeUInt32LE(0xffffffff, 18) }],
    ['oversized name', zip => { zip.writeUInt16LE(0xffff, 26) }],
    ['directory offset', zip => { zip.writeUInt32LE(0xffffffff, end + 16) }],
    ['local offset', zip => { zip.writeUInt32LE(1, central + 42) }],
    ['multidisk', zip => { zip[end + 4] = 1 }],
    ['comment', zip => { zip[end + 20] = 1 }],
  ])('rejects %s', (_, mutate) => {
    const bytes = Buffer.from(fixture)
    mutate(bytes)
    rejects(() => decodeAgentArchive(bytes))
  })
})
