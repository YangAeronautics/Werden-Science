import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionClient, sourceUrlFor, threadFor, type LiveSession, type LiveMessage, joinHistory } from '../src/client/session-client.ts'

const binding = { sessionId: 'child', title: '实验', presetId: 'custom' }
const user: LiveMessage = { id: '2', role: 'user', parts: [{ type: 'attachment', id: 'f', name: 'image.png', kind: 'image', bytes: 5 }] }
const assistant = (id: string, step: number): LiveMessage => ({ id, turn: 1, step, role: 'assistant', parts: [{ key: `step:1:${step}:0`, type: 'reasoning', text: `step ${step}` }] })
const snapshot = (messages: LiveMessage[], other: Partial<LiveSession> = {}): LiveSession => ({ binding, messages, running: true, beforeSeq: 15, cursor: 200, hasMore: true, ...other })
function mockBridge(page: LiveSession, older: LiveSession) {
  const listeners = new Map<string, (e: { data: string }) => void>()
  const close = vi.fn()
  vi.stubGlobal('EventSource', class {
    addEventListener(type: string, listener: (e: {data:string}) => void) { listeners.set(type, listener) }
    close = close
  })
  const fetcher = vi.fn(async (url: string, _init: RequestInit) => {
    const value = url.endsWith('/sessions') ? binding : url.includes('beforeSeq') ? older : url.includes('/upload?') ? {receiptId:'upload-1'} : url.endsWith('/model') ? {selected:{provider:'host',model:'m',reasoningEffort:'high'}} : url.endsWith('/prompt') ? {} : page
    return Response.json(value)
  })
  vi.stubGlobal('fetch', fetcher)
  const snapshots: Array<LiveSession | null> = []
  const client = new SessionClient(s => snapshots.push(s), message => { throw new Error(message) })
  return { client, fetcher, close, last: () => snapshots.at(-1)!, event: (type: string, data: unknown) => listeners.get(type)?.({data:JSON.stringify(data)}) }
}
afterEach(() => vi.unstubAllGlobals())

describe('managed live session reconciliation', () => {
  it('opens a child by id alone, merges a split turn and keeps loaded history after live refresh', async () => {
    const bridge = mockBridge(snapshot([assistant('17',2)]), snapshot([user, assistant('8',1)], { beforeSeq:2, hasMore:false }))
    await bridge.client.open(undefined, undefined, 'child')
    expect(JSON.parse(bridge.fetcher.mock.calls[0]![1].body as string)).toEqual({sessionId:'child'})
    await Promise.all([bridge.client.loadEarlier(),bridge.client.loadEarlier()])
    expect(bridge.fetcher.mock.calls.filter(([url]) => url.includes('beforeSeq=15'))).toHaveLength(1)
    bridge.event('snapshot',snapshot([assistant('17',2),assistant('18',3)]))
    expect(bridge.last()).toMatchObject({ hasMore:false, beforeSeq:2, messages:[{id:'2'}, { id:'turn:1', parts:[{text:'step 1'}, {text:'step 2'}, {text:'step 3'}] }] })
    expect(threadFor(bridge.last())[0]?.parts).toMatchObject([{ type:'attachment', files:[{kind:'image',name:'image.png'}] }])
    bridge.client.dispose()
    expect(bridge.close).toHaveBeenCalledOnce()
  })

  it('opens external candidates only by unique recorded HTTP provenance; never treats them as library ids', () => {
    const tool = (url:string): LiveMessage => ({id:url,role:'assistant',parts:[{type:'tool',callId:'search',name:'werden_paper_search',status:'completed',meta:{hits:[{sourceId:'external',title:'Paper',url}]}}]})
    const source = tool('https://example.org/paper')
    const hit = threadFor(snapshot([source]))[0]?.parts[0]
    expect(hit).toMatchObject({type:'tool-call',presentation:'literature',literatureHits:[{sourceId:'external'}]})
    if (hit?.type === 'tool-call') expect(hit.literatureHits?.[0]).not.toHaveProperty('paperId')
    expect(sourceUrlFor(snapshot([source]),'external')).toBe('https://example.org/paper')
    expect(sourceUrlFor(snapshot([source,tool('https://other.org/paper')]),'external')).toBeUndefined()
    expect(sourceUrlFor(snapshot([tool('javascript:alert(1)')]),'external')).toBeUndefined()
    expect(sourceUrlFor(snapshot([tool('https://x:y@example.org')]),'external')).toBeUndefined()
  })

  it('rejects a stuck page cursor and preserves the current thread', async () => {
    const bridge = mockBridge(snapshot([user]), snapshot([]))
    await bridge.client.open('custom')
    await expect(bridge.client.loadEarlier()).rejects.toThrow('游标')
    expect(bridge.last()).toMatchObject({loadingEarlier:false, messages:[{id:'2'}]})
    bridge.client.dispose()
  })

  it('keeps streamed IDs through end, overlap replay and committed snapshot; never appends duplicate chunks', async () => {
    const bridge = mockBridge(snapshot([user]), snapshot([]))
    await bridge.client.open('custom')
    const delta = { sessionId:'child', attemptId:'x', index:1, blockIndex:0, type:'reasoning', text:'思考', turn:1,step:3,cursor:201 }
    bridge.event('delta',delta)
    bridge.event('snapshot',snapshot([user],{ cursor:201,activeDeltas:[delta] }))
    bridge.event('delta',{...delta,cursor:202})
    const streaming = threadFor(bridge.last()).at(-1)!
    expect(streaming).toMatchObject({ id:'turn:1',parts:[{id:'step:1:3:0',text:'思考'}] })
    bridge.event('stream-end',{attemptId:'x'})
    expect(bridge.last().messages.at(-1)?.parts).toHaveLength(1)
    bridge.event('update',snapshot([user,assistant('16',3)],{cursor:203,running:false,activeDeltas:[]}))
    expect(threadFor(bridge.last()).at(-1)).toMatchObject({id:streaming.id, parts:[{id:'step:1:3:0',text:'step 3'}]})
    bridge.client.dispose()
    bridge.event('delta',{...delta,cursor:400,text:'ignored'})
    expect(bridge.last().running).toBe(false)
  })

  it('reconstructs a reconnect snapshot when the final frame was delivered before the older prefix', async () => {
    const bridge = mockBridge(snapshot([]),snapshot([]))
    await bridge.client.open('custom')
    const delta = {sessionId:'child',attemptId:'x',turn:1,step:1,blockIndex:0,type:'text' as const}
    bridge.event('delta',{...delta,index:7,cursor:203,text:'尾'})
    bridge.event('snapshot',snapshot([],{cursor:203,activeDeltas:[{...delta,index:6,text:'首'},{...delta,index:7,text:'尾'}]}))
    expect(bridge.last().messages.at(-1)?.parts).toMatchObject([{text:'首尾'}])
    bridge.client.dispose()
  })

  it('never merges assistant segments across user steering and sends only server receipt ids', async () => {
    expect(joinHistory([assistant('1',0),user], [assistant('3',1)]).map(m=>m.id)).toEqual(['turn:1','2','turn:1:after:2'])
    const bridge = mockBridge(snapshot([user]), snapshot([]))
    await bridge.client.open('custom')
    const file = new File(['notes'], 'a b.md', {type:'text/markdown'})
    const id = await bridge.client.upload(file)
    await bridge.client.selectModel({provider:'host',model:'m',reasoningEffort:'high'})
    await bridge.client.send('', 'queue', [id])
    expect(bridge.fetcher.mock.calls).toContainEqual(['/werden/api/sessions/child/upload?name=a%20b.md', expect.objectContaining({method:'POST',body:file})])
    expect(bridge.fetcher.mock.calls.at(-1)?.[1].body).toBe(JSON.stringify({text:'',mode:'queue',receiptIds:['upload-1']}))
    bridge.client.dispose()
    await expect(bridge.client.upload(file)).rejects.toThrow('请先打开')
  })
})

it('preserves live text across empty and suffix snapshots, drops abandoned and terminal attempts', async () => {
  const bridge = mockBridge(snapshot([user]),snapshot([]))
  try {
    await bridge.client.open('custom')
    const frame = {sessionId:'child',attemptId:'x',turn:1,step:1,blockIndex:0,type:'text' as const,index:1,text:'首'}
    bridge.event('delta',{...frame,cursor:201})
    bridge.event('snapshot',snapshot([user],{cursor:202,activeDeltas:[]}))
    expect(bridge.last().messages.at(-1)?.parts).toMatchObject([{text:'首'}])
    bridge.event('update',snapshot([user],{cursor:203,activeDeltas:[{...frame,index:2,text:'尾',truncated:true}]}))
    expect(bridge.last().messages.at(-1)?.parts).toMatchObject([{text:'首尾'}])
    bridge.event('stream-end',{sessionId:'other',attemptId:'x',outcome:{kind:'abandoned'}})
    expect(bridge.last().messages).toHaveLength(2)
    bridge.event('stream-end',{sessionId:'child',attemptId:'x',cursor:204,outcome:{kind:'abandoned'}})
    expect(bridge.last().messages).toEqual([user])
    bridge.event('delta',{...frame,cursor:205,attemptId:'y'})
    bridge.event('update',snapshot([user],{cursor:206,running:false}))
    expect(bridge.last().messages).toEqual([user])
  } finally { bridge.client.dispose() }
  expect(bridge.close).toHaveBeenCalledOnce()
})
it('keeps paper numbers through page merges and orders numbered events around a workbench notice', () => {
  const cited = (id:string, paperId:string) => ({...assistant(id,Number(id)), citations:[{id,paperId,index:1,paperTitle:'same title',state:'located' as const}]})
  const notice: LiveMessage = {id:'parse-notice:x',role:'tool',parts:[]}
  const rows = joinHistory([cited('3','a'),cited('1','a')],[cited('2','b'),notice])
  expect(rows[0]?.citations?.map(c=>[c.id,c.index])).toEqual([['1',1],['2',2],['3',1]])
  expect(rows[1]).toEqual(notice)
})
