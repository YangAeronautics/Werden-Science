import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { hubOperation } from '../src/hub-operations.ts'

function fixture() {
  const skill = {id: 's', name: '技能', description: '方法', tags: ['科研']}
  const catalog = {search: vi.fn(() => [skill]), get: vi.fn((id: string) => id === 's' ? {...skill, group: 'shared', body: 'Skill content'} : null),
    files: vi.fn((id: string) => id === 's' ? {...skill, group: 'shared', meta: {license: 'MIT'}, files: [{path: 'SKILL.md', size: 3}]} : null),
    file: vi.fn((id: string, path: string) => ({id, path, text: '# x'}))}
  const delegation = {readiness: vi.fn(async (id: string) => ({available: id === 'dsh-native'})), logs: vi.fn(() => ['log']), approve: vi.fn(() => 'approved'), cancel: vi.fn(() => 'cancelled')}
  const members = {list: vi.fn(() => ['archived'])}, runs = {list: vi.fn(() => ['row'])}
  const services: Record<string, unknown> = {werdenCatalog: catalog, werdenWorkspace: {agents: members, runs}, werdenAgents: {listDomains: () => [{presetId: 'domain'}], delegation},
    pluginManager: {listPlugins: async () => [{entryId: 'domain', moduleName: 'D', fiberPhase:'active'}, {entryId: 'p', moduleName: 'P', fiberPhase:'pending'}]}, mcpManager: {list: () => [{name: 'm', status: {state: 'connected', lastError: 'private'}}]}}
  const ctx = {get: (key: string) => services[key]} as unknown as Context
  const signal = new AbortController().signal
  return {catalog, delegation, members, runs, services, signal, call: (route: string, data: unknown, s = signal) => hubOperation(ctx, route, data, s)}
}

it('returns the catalog metadata page and the inspected detail', async () => {
  const {catalog, call} = fixture()
  expect(await call('catalog/skills', {query:'核对', category:'科研', limit: 10, offset: 2})).toEqual([{id:'s',name:'技能',description:'方法',tags:['科研']}])
  expect(catalog.search).toHaveBeenCalledWith('核对', 10, 2, '科研')
  expect(await call('catalog/skill', {id: 's'})).toMatchObject({group: 'shared', body: 'Skill content'})
  expect(await call('catalog/skill', {id: 'absent'})).toBeNull()
})
it('serves the skill file tree and one text file', async () => {
  const {call, catalog} = fixture()
  expect(await call('catalog/skill-files', {id: 's'})).toMatchObject({id: 's', meta: {license: 'MIT'}, files: [{path: 'SKILL.md', size: 3}]})
  expect(catalog.files).toHaveBeenCalledWith('s')
  expect(await call('catalog/skill-file', {id: 's', path: 'SKILL.md'})).toEqual({id: 's', path: 'SKILL.md', text: '# x'})
  expect(catalog.file).toHaveBeenCalledWith('s', 'SKILL.md')
})
it.each(['catalog/import-preview','catalog/import-confirm'])('retires %s', async route => {
  await expect(fixture().call(route, {})).rejects.toMatchObject({status:404,code:'UNKNOWN_HUB_ACTION'})
})
it('only offers registered domains and omits host diagnostic details', async () => {
  const {call,services} = fixture()
  expect(await call('catalog/plugins-and-mcps', {})).toEqual({items:[{id:'domain',name:'D',kind:'plugin',status:'available',hostStatus:'active'}, {id:'p',name:'P',kind:'plugin',status:'unavailable',hostStatus:'pending'}, {id:'m',name:'m',kind:'mcp',status:'available',hostStatus:'connected'}],degraded:false,reason:null})
  services.mcpManager = {list: () => [{name:'m',status:{state:'reconnecting'}}]}
  expect(await call('catalog/plugins-and-mcps', {})).toMatchObject({items:[{id:'domain'}, {id:'p'}, {id:'m',status:'unavailable',hostStatus:'reconnecting'}]})
  services.pluginManager = {listPlugins: () => Promise.reject(new Error('private'))}
  expect(await call('catalog/plugins-and-mcps', {})).toMatchObject({degraded:true,reason:'读取插件清单失败',items:[{id:'domain'}, {id:'m'}]})
  delete services.pluginManager
  delete services.mcpManager
  expect(await call('catalog/plugins-and-mcps', {})).toMatchObject({degraded:true,reason:'插件清单服务不可用；MCP 清单服务不可用',items:[{id:'domain'}]})
})
it('passes the caller signal to each probe and preserves aborts without partial success', async () => {
  const {call,signal,services,delegation} = fixture()
  expect(await call('runtimes/probe', {})).toEqual([{id:'dsh-native',available:true},{id:'claude-code',available:false},{id:'codex',available:false}])
  expect(delegation.readiness.mock.calls).toEqual(['dsh-native','claude-code','codex'].map(id => [id,signal]))
  const abort = new DOMException('cancelled','AbortError')
  services.pluginManager = {listPlugins: async () => { throw abort }}
  await expect(call('catalog/plugins-and-mcps', {})).rejects.toBe(abort)
  await expect(call('runs/approve', {runId:'r',allow:true}, AbortSignal.abort(abort))).rejects.toBe(abort)
  expect(delegation.approve).not.toHaveBeenCalled()
})
it('routes member lists, run history, log tails, approvals, rejections and aborts', async () => {
  const {call,members,runs,delegation} = fixture()
  expect(await call('agents/list', {includeArchived:true})).toEqual(['archived'])
  expect(members.list).toHaveBeenCalledWith(true)
  expect(await call('runs/list', {agentId:'a',limit:2})).toEqual(['row'])
  expect(runs.list).toHaveBeenCalledWith('a',2)
  expect(await call('runs/log-tail',{runId:'r'})).toEqual(['log'])
  expect(delegation.logs).toHaveBeenCalledWith('r')
  expect(await call('runs/approve',{runId:'r',allow:true})).toBe('approved')
  expect(delegation.approve).toHaveBeenCalledWith('r')
  expect(await call('runs/approve',{runId:'r',allow:false})).toBe('cancelled')
  expect(await call('runs/abort',{runId:'r2'})).toBe('cancelled')
  expect(delegation.cancel.mock.calls).toEqual([['r'],['r2']])
})
it.each([
  ['runs/list', []], ['runs/list', null], ['runs/list',{limit:1.5}], ['runs/list',{agentId:42}], ['runs/list',{limit:501}],
  ['runs/approve',{runId:'r',allow:'false'}], ['runs/approve',{runId:'r'}], ['runs/abort',{runId:' '}],
  ['agents/list',{includeArchived:'true'}], ['catalog/skills',{limit:101}], ['catalog/skills',{offset:-2}],
  ['runtimes/probe',{extra:true}],
] as const)('rejects invalid %s input before performing side effects', async (route,data) => {
  const {call,catalog,delegation} = fixture()
  await expect(call(route,data)).rejects.toMatchObject({status:400,code:'INVALID_ARGS'})
  for (const spy of [catalog.search,delegation.approve,delegation.cancel]) expect(spy).not.toHaveBeenCalled()
})
it('enforces the RPC byte budget and rejects inherited route names', async () => {
  const {call,services} = fixture()
  await expect(call('agents/save',{spec:{name:'科'.repeat(90000)}})).rejects.toMatchObject({status:413})
  await expect(call('constructor', {})).rejects.toMatchObject({status:404})
  delete services.werdenCatalog
  await expect(call('catalog/skills', {})).rejects.toMatchObject({code:'CATALOG_UNAVAILABLE',status:503})
})
it('preserves human-readable Chinese labels for built-in specialist domains when pluginManager reports package names', async () => {
  const {call, services} = fixture()
  services.werdenAgents = {
    ...(services.werdenAgents as Record<string, unknown>),
    listDomains: () => [{presetId: 'werden-literature'}, {presetId: 'werden-figures'}],
  }
  services.pluginManager = {
    listPlugins: async () => [
      {entryId: 'werden-literature', moduleName: '@werden-science/dsh-literature', fiberPhase: 'active'},
      {entryId: 'werden-figures', moduleName: '@werden-science/dsh-figure-studio', fiberPhase: 'active'},
    ],
  }
  const result = await call('catalog/plugins-and-mcps', {}) as {items: Array<{id: string; name: string}>}
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({id: 'werden-literature', name: '文献检索与解析', status: 'available'}),
    expect.objectContaining({id: 'werden-figures', name: '科研图表与 Tavotto 排版', status: 'available'}),
  ]))
})
