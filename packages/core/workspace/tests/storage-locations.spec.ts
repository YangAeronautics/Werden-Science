import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workspace from '../src/index.ts'
import { Facts } from '../src/facts.ts'
import { resolveStorageLocations, SCIENCE_LAYOUT, SCIENCE_LAYOUT_VERSION } from '../src/storage-locations.ts'

it('keeps plugin market state under the science control root', () => {
  expect(SCIENCE_LAYOUT.pluginsRoot).toBe('.werden/plugins')
})

// Never fall through to the account running Vitest, even on platforms that cache the OS home.
const sandbox = vi.hoisted(() => ({ home: '', readOnly: '' }))
vi.mock('node:os', async original => ({
  ...await original<typeof import('node:os')>(),
  homedir: () => {
    if (!sandbox.home) throw new Error('Missing isolated home')
    return sandbox.home
  },
}))
// chmod is not a deterministic access test under Windows ACLs or a privileged CI user.
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    accessSync(path: string, mode = 0) {
      if (path === sandbox.readOnly && (mode & fs.constants.W_OK)) {
        throw Object.assign(new Error('read-only fixture'), { code: 'EROFS' })
      }
      fs.accessSync(path, mode)
    },
  }
})

let base: string, home: string, legacy: string, host: string, current: string
let ctx: Context
const suffix = ['data', 'werden-science', 'workspace'] as const
const manifest = (root: string) => join(root, SCIENCE_LAYOUT.manifest)
const database = (root: string) => join(root, SCIENCE_LAYOUT.database)
const control = (root: string) => join(root, SCIENCE_LAYOUT.controlRoot)
const code = (value: string) => expect.objectContaining({ code: value })

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'werden-location-'))
  home = sandbox.home = join(base, 'private-person')
  mkdirSync(home)
  legacy = join(home, 'WerdenScience')
  host = join(home, '.dsh')
  current = join(host, ...suffix)
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('DSH_HOME', host)
  expect(homedir()).toBe(home)
  ctx = new Context()
})

afterEach(async () => {
  try {
    await ctx.fiber.dispose()
  } finally {
    vi.unstubAllEnvs()
    sandbox.home = sandbox.readOnly = ''
    rmSync(base, { recursive: true, force: true })
  }
})

function provideHost(context = ctx, path = host, service = 'dshHomePath') {
  const fn = vi.fn((...segments: string[]) => join(path, ...segments))
  context.provide(service, fn)
  return fn
}

function seed(root: string, withManifest = true) {
  mkdirSync(control(root), { recursive: true })
  const db = new DatabaseSync(database(root))
  try {
    db.exec('CREATE TABLE topics(id TEXT PRIMARY KEY,slug TEXT NOT NULL UNIQUE,doc TEXT NOT NULL); PRAGMA user_version=1')
  } finally { db.close() }
  if (withManifest) writeFileSync(manifest(root), JSON.stringify({ rootId: randomUUID(), layoutVersion: SCIENCE_LAYOUT_VERSION, schemaVersion: 1 }))
}

describe('read-only science root selection before opening SQLite', () => {
  it('asks rc.5 for the data path only, never infers the active session backend or writes while resolving', () => {
    const path = provideHost()
    const result = resolveStorageLocations(ctx)
    expect(result).toEqual({
      root: current, origin: 'host', workspace: '~/.dsh/data/werden-science/workspace',
      user: '~/.dsh/data/werden-science/workspace/.werden', history: null, degraded: false, reason: null,
    })
    expect(path.mock.calls).toEqual([[...suffix]])
    expect(readdirSync(home)).toEqual([])
  })

  it('prefers the category service on alpha.3 and hides a custom host home', () => {
    const fallback = provideHost()
    const privateHost = join(base, 'private-host')
    const path = provideHost(ctx, privateHost, 'dshPath')
    const { root, ...display } = resolveStorageLocations(ctx)
    expect(path.mock.calls).toEqual([[...suffix]])
    expect(fallback).not.toHaveBeenCalled()
    expect(root).toBe(join(privateHost, ...suffix))
    expect(display.workspace).toBe('$DSH_HOME/data/werden-science/workspace')
    expect(JSON.stringify(display)).not.toContain('private-')
    expect(existsSync(privateHost)).toBe(false)
  })

  it('retains a relative explicit configuration and never probes an unrelated default', () => {
    const path = provideHost()
    writeFileSync(legacy, 'offline')
    const custom = join(base, 'private-explicit')
    const { root, ...display } = resolveStorageLocations(ctx, relative(process.cwd(), custom))
    expect(root).toBe(custom)
    expect(display).toMatchObject({ origin: 'configured', workspace: '$DATA_ROOT', user: '$DATA_ROOT/.werden', history: null })
    expect(JSON.stringify(display)).not.toContain('private-')
    expect(path).not.toHaveBeenCalled()
    expect(existsSync(custom)).toBe(false)
  })

  it('distinguishes compatibility mode from the original location', () => {
    expect(resolveStorageLocations(ctx)).toMatchObject({ root: legacy, origin: 'compatibility', degraded: true, reason: expect.any(String) })
    seed(legacy, false)
    expect(resolveStorageLocations(ctx)).toMatchObject({ root: legacy, origin: 'legacy', degraded: false })
    provideHost()
    expect(resolveStorageLocations(ctx)).toMatchObject({ root: legacy, origin: 'legacy', workspace: '~/WerdenScience' })
    expect(readdirSync(control(legacy))).toEqual(['werden.db'])
    expect(existsSync(host)).toBe(false)
  })

  it('keeps a single host library but blocks two, even before a writer file is created', () => {
    provideHost()
    seed(current)
    expect(resolveStorageLocations(ctx)).toMatchObject({ root: current, origin: 'host' })
    seed(legacy)
    expect(() => resolveStorageLocations(ctx)).toThrow(code('STORAGE_CONFLICT'))
    expect(resolveStorageLocations(ctx, legacy)).toMatchObject({ origin: 'configured', root: legacy })
    expect(resolveStorageLocations(ctx, current)).toMatchObject({ origin: 'configured', root: current })
    for (const root of [legacy, current]) expect(readdirSync(control(root)).sort()).toEqual(['manifest.json', 'werden.db'])
  })

  it.each(['', '   ', '.'])('does not use an unsafe configured root (%s)', value => {
    const path = provideHost()
    expect(() => resolveStorageLocations(ctx, value)).toThrow(code('INVALID_STORAGE_ROOT'))
    expect(path).not.toHaveBeenCalled()
  })

  it.each(['not absolute', '', undefined])('does not silently downgrade a broken host path (%s)', value => {
    ctx.provide('dshPath', () => value)
    expect(() => resolveStorageLocations(ctx)).toThrow(code('INVALID_STORAGE_ROOT'))
    expect(readdirSync(home)).toEqual([])
  })

  it.each(['{', 'null', JSON.stringify({ rootId: randomUUID(), layoutVersion: 2, schemaVersion: 1 }),
    JSON.stringify({ rootId: randomUUID(), layoutVersion: 1, schemaVersion: workspace.WORKSPACE_SCHEMA_VERSION + 1 }),
    JSON.stringify({ rootId: 'corrupt', layoutVersion: 1, schemaVersion: 1 }),
  ])('blocks a corrupt or future manifest, including when explicitly selected (%s)', text => {
    provideHost()
    seed(legacy)
    writeFileSync(manifest(legacy), text)
    for (const configured of [undefined, legacy]) {
      expect(() => resolveStorageLocations(ctx, configured)).toThrow(code('INVALID_MANIFEST'))
    }
    expect(readFileSync(manifest(legacy), 'utf8')).toBe(text)
    expect(existsSync(`${database(legacy)}.writer`)).toBe(false)
    expect(existsSync(host)).toBe(false)
  })

  it.each(['missing-db', 'broken-db', 'orphan-wal', 'legacy-files', 'file-as-root'])('does not ignore an incomplete root (%s)', problem => {
    provideHost()
    if (problem === 'file-as-root') writeFileSync(legacy, 'not a directory')
    if (problem === 'legacy-files') mkdirSync(join(legacy, 'library'), { recursive: true })
    if (problem === 'orphan-wal') {
      mkdirSync(control(legacy), { recursive: true })
      writeFileSync(`${database(legacy)}-wal`, 'orphan')
    }
    if (problem === 'missing-db' || problem === 'broken-db') {
      seed(legacy)
      if (problem === 'missing-db') rmSync(database(legacy))
      else writeFileSync(database(legacy), 'truncated')
    }
    expect(() => resolveStorageLocations(ctx)).toThrow(code('INVALID_LAYOUT'))
    expect(existsSync(host)).toBe(false)
  })

  it('does not follow directory links or take a disconnected root for a fresh install', () => {
    provideHost()
    const media = join(base, 'volume')
    mkdirSync(media)
    symlinkSync(media, legacy, process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => resolveStorageLocations(ctx)).toThrow(code('INVALID_LAYOUT'))
    rmSync(media, { recursive: true })
    expect(() => resolveStorageLocations(ctx)).toThrow(code('INVALID_LAYOUT'))
    expect(existsSync(host)).toBe(false)
  })

  it('treats missing identity or a damaged host root as a blocker even with a healthy old library', () => {
    provideHost()
    seed(legacy)
    seed(current, false)
    const db = new DatabaseSync(database(current))
    try { db.exec(`PRAGMA user_version=${workspace.WORKSPACE_SCHEMA_VERSION}`) } finally { db.close() }
    expect(() => resolveStorageLocations(ctx)).toThrow(code('INVALID_MANIFEST'))
    expect(() => resolveStorageLocations(ctx, current)).toThrow(code('INVALID_MANIFEST'))
    expect(resolveStorageLocations(ctx, legacy).root).toBe(legacy)
    expect(existsSync(`${database(current)}.writer`)).toBe(false)
  })

  it('does not accept an unsupported database header without opening it for writes', () => {
    provideHost()
    seed(legacy)
    const db = new DatabaseSync(database(legacy))
    try { db.exec('PRAGMA user_version=999') } finally { db.close() }
    expect(() => resolveStorageLocations(ctx)).toThrow(code('UNSUPPORTED_SCHEMA'))
    expect(existsSync(`${database(legacy)}.writer`)).toBe(false)
    expect(existsSync(host)).toBe(false)
  })

  it('rejects linked SQLite auxiliary paths before any lease attempt', () => {
    provideHost()
    seed(legacy)
    symlinkSync(home, `${database(legacy)}.writer`, process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => resolveStorageLocations(ctx)).toThrow(code('INVALID_LAYOUT'))
    expect(existsSync(host)).toBe(false)
  })

  it('blocks an offline home instead of using a different mounted host', () => {
    const external = join(base, 'host-only')
    provideHost(ctx, external)
    rmSync(home, { recursive: true })
    expect(() => resolveStorageLocations(ctx)).toThrow(code('STORAGE_UNAVAILABLE'))
    expect(existsSync(external)).toBe(false)
  })

  it('preserves the access failure as the cause without retrying a different location', () => {
    provideHost()
    seed(legacy)
    sandbox.readOnly = database(legacy)
    expect(() => resolveStorageLocations(ctx)).toThrow(expect.objectContaining({
      code: 'STORAGE_UNAVAILABLE', cause: expect.objectContaining({ code: 'EROFS' }),
    }))
    expect(existsSync(host)).toBe(false)
  })
})

describe('workspace plugin lifecycle in an isolated home', () => {
  it('keeps an explicitly selected original default and reuses it automatically after upgrade', async () => {
    provideHost()
    const first = ctx.plugin(workspace, { dataRoot: legacy })
    await first.await()
    expect(first.state).toBe(FiberState.ACTIVE)
    const ws = ctx.werdenWorkspace
    expect(ws.locations.origin).toBe('configured')
    const id = JSON.parse(readFileSync(manifest(legacy), 'utf8')).rootId
    ws.upsertTopic({ id: 'old', slug: 'original', title: 'Study', phase: 'surveying', updatedAt: 1 })
    ws.bindSessionTopic('prior-chat', 'old')
    const object = await ctx.werdenObjects.create('survey', 'old')
    await ctx.werdenObjects.writeDraft(object.id, 'report.md', 'original data', 0)
    await first.dispose()
    const second = ctx.plugin(workspace, {})
    await second.await()
    expect(second.state).toBe(FiberState.ACTIVE)
    expect(ctx.werdenWorkspace.locations).toMatchObject({ root: legacy, origin: 'legacy' })
    expect(ctx.werdenWorkspace.getBinding('prior-chat')?.topicId).toBe('old')
    expect(ctx.werdenWorkspace.pathFor('objectsRoot')).toBe(join(legacy, 'objects'))
    expect(await ctx.werdenObjects.read(object.id, 'report.md')).toBe('original data')
    expect(JSON.parse(readFileSync(manifest(legacy), 'utf8')).rootId).toBe(id)
    expect(existsSync(host)).toBe(false)
    await second.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  }, 30_000)

  it('uses the host on a fresh installation and reopens the same root after disposal', async () => {
    provideHost()
    const first = ctx.plugin(workspace, {})
    await first.await()
    expect(first.state).toBe(FiberState.ACTIVE)
    expect(ctx.werdenWorkspace.locations).toMatchObject({ root: current, origin: 'host' })
    expect(ctx.werdenWorkspace.dataRoot).toBe(current)
    const id = JSON.parse(readFileSync(manifest(current), 'utf8')).rootId
    ctx.werdenWorkspace.upsertTopic({ id: 't', slug: 'test', title: 'Study', phase: 'ideating', updatedAt: 1 })
    ctx.werdenWorkspace.bindSessionTopic('dialogue', 't')
    const selected = resolveStorageLocations(ctx)
    expect(() => new Facts(database(selected.root), vi.fn())).toThrow(code('WORKSPACE_WRITER_BUSY'))
    await first.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    expect(ctx.get('werdenObjects')).toBeUndefined()
    const second = ctx.plugin(workspace, {})
    await second.await()
    expect(second.state).toBe(FiberState.ACTIVE)
    expect(JSON.parse(readFileSync(manifest(current), 'utf8')).rootId).toBe(id)
    expect(ctx.werdenWorkspace.getBinding('dialogue')?.topicId).toBe('t')
    expect(existsSync(legacy)).toBe(false)
    await second.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  }, 30_000)
})
