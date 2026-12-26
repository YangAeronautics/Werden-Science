import { Buffer, isUtf8 } from 'node:buffer'
import { crc32 } from 'node:zlib'
import { WorkspaceError } from './facts.ts'

const MAX_BYTES = 180 * 1024
const MAX_FILES = 100
const LOCAL = 30
const CENTRAL = 46
const END = 22
const FILE_PATH = /^(?:manifest\.json|agents\/[a-z0-9][a-z0-9_-]{0,127}\.json|skills\/[a-z0-9][a-z0-9_-]{0,127}\/SKILL\.md)$/

function invalid(message: string): never {
  throw new WorkspaceError('INVALID_AGENT_ARCHIVE', message)
}

/** ZIP32, STORE, UTF-8, fixed DOS timestamp and no optional fields. */
export function encodeAgentArchive(files: ReadonlyMap<string, string>): Buffer {
  if (files.size < 1 || files.size > MAX_FILES) invalid('智能体包文件数量超限')
  const names: string[] = []
  let size = END
  for (const [name, text] of files) {
    if (typeof name !== 'string' || !FILE_PATH.test(name)) invalid('智能体包文件路径无效')
    if (typeof text !== 'string' || text.length > MAX_BYTES || !text.isWellFormed()) invalid('智能体包文本无效或过大')
    // Allowed names are ASCII, and occur in both headers.
    size += LOCAL + CENTRAL + 2 * name.length + Buffer.byteLength(text)
    if (size > MAX_BYTES) invalid('智能体包超过 180 KiB')
    names.push(name)
  }

  const bytes = Buffer.alloc(size)
  const end = size - END
  const directory = end - names.reduce((sum, name) => sum + CENTRAL + name.length, 0)
  let local = 0
  let central = directory
  for (const name of names.sort()) {
    const data = Buffer.from(files.get(name)!, 'utf8')
    bytes.writeUInt32LE(0x04034b50, local)
    bytes.writeUInt16LE(20, local + 4) // ZIP 2.0
    bytes.writeUInt16LE(0x0800, local + 6) // UTF-8
    bytes.writeUInt16LE(0x0021, local + 12) // 1980-01-01
    bytes.writeUInt32LE(crc32(data), local + 14)
    bytes.writeUInt32LE(data.length, local + 18)
    bytes.writeUInt32LE(data.length, local + 22)
    bytes.writeUInt16LE(name.length, local + 26)
    bytes.write(name, local + LOCAL)
    data.copy(bytes, local + LOCAL + name.length)

    bytes.writeUInt32LE(0x02014b50, central)
    bytes.writeUInt16LE(20, central + 4) // DOS, no Unix file type bits
    bytes.copy(bytes, central + 6, local + 4, local + LOCAL)
    bytes.writeUInt32LE(local, central + 42)
    bytes.write(name, central + CENTRAL)
    local += LOCAL + name.length + data.length
    central += CENTRAL + name.length
  }
  bytes.writeUInt32LE(0x06054b50, end)
  bytes.writeUInt16LE(names.length, end + 8)
  bytes.writeUInt16LE(names.length, end + 10)
  bytes.writeUInt32LE(end - directory, end + 12)
  bytes.writeUInt32LE(directory, end + 16)
  return bytes
}

/** Read only contiguous local records. Never extract, inflate, or follow directory pointers to data. */
export function decodeAgentArchive(bytes: Uint8Array): Map<string, string> {
  if (bytes.byteLength < END || bytes.byteLength > MAX_BYTES) invalid('智能体包大小无效')
  const zip = Buffer.from(bytes)
  const end = zip.length - END
  if (zip.readUInt32LE(end) !== 0x06054b50) invalid('智能体包尾记录无效')
  const count = zip.readUInt16LE(end + 10)
  const directory = zip.readUInt32LE(end + 16)
  if (count < 1 || count > MAX_FILES || directory + count * CENTRAL > end) invalid('智能体包目录无效')

  const files = new Map<string, string>()
  let local = 0
  for (let i = 0; i < count; i++) {
    if (local + LOCAL > directory || zip.readUInt32LE(local) !== 0x04034b50) invalid('智能体包文件头无效')
    const start = local + LOCAL
    const data = start + zip.readUInt16LE(local + 26)
    const next = data + zip.readUInt32LE(local + 18)
    if (next > directory) invalid('智能体包文件越界')
    const name = zip.toString('utf8', start, data)
    // The strict ASCII spelling also excludes all case-fold aliases.
    if (!FILE_PATH.test(name) || files.has(name)) invalid('智能体包文件路径无效或重复')
    const content = zip.subarray(data, next)
    if (!isUtf8(content)) invalid('智能体包文件必须为 UTF-8 文本')
    files.set(name, content.toString('utf8'))
    local = next
  }
  // Byte equality checks both headers, CRCs, STORE method, flags, attributes,
  // offsets, ordering, and absence of extra fields, gaps, comments or trailers.
  if (local !== directory || !zip.equals(encodeAgentArchive(files))) invalid('智能体包格式或校验值无效')
  return files
}
