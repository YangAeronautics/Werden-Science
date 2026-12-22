import { expect, it } from 'vitest'
import { detectTurn } from '../src/continuity-signals.ts'

const record = (seq: number, type: string, data: Record<string,unknown> = {}) => ({ event: { seq, type, data } })
const user = (text: string) => record(2, 'user/message', { source: { kind:'user' }, content: [{type:'text', text}] })
const start = record(1,'turn/start')
const end = record(6,'turn/end',{reason:{kind:'completed'}})

it('takes the matching sentence only from a human in this completed turn', () => {
  expect(detectTurn([start,user('普通内容。我们决定改用 A。还有别的内容。'),record(3,'assistant/message',{content:'我们决定改用 B'}),end],6))
    .toEqual({candidate:'我们决定改用 A'})
  expect(detectTurn([start,user('课题背景：之前基线不稳定'),end],6)).toEqual({background:'课题背景：之前基线不稳定'})
  for (const text of ['谢谢你','请把标题改为蓝色','暂停一下','要放弃吗？','把背景改成白色，目标是好看','我们决定改为哪种方案？']) {
    expect(detectTurn([start,user(text),end],6)).toEqual({})
  }
  expect(detectTurn([start,user('先别在这个方向上花算力了'),end],6)).toEqual({candidate:'先别在这个方向上花算力了'})
  expect(detectTurn([start,user('我们决定改为 A'),end],7)).toBeUndefined()
  expect(detectTurn([start,user('我们决定改为 A'),record(6,'turn/end',{reason:{kind:'aborted'}})],6)).toEqual({})
})

it('ignores private, synthetic, recall, credential-bearing and unbound snippets', () => {
  const content = '我们决定改为 A'
  for (const input of [{hidden:true},{source:{kind:'runtime-context'}},{source:{kind:'werden'}},{form:'recall'},
    {content:'密码：123。我们决定改为 A'},{content:[{type:'text',text:content,private:true}]}]) {
    expect(detectTurn([start,record(2,'user/message',{content,source:{kind:'user'},...input}),end],6)).toEqual({})
  }
  expect(detectTurn([user(content),end],6)).toBeUndefined()
})

it('requires the human source on the content itself and rejects conflicting wrappers', () => {
  const content = '我们决定改用第二套算法'
  const source = {kind:'user'}
  const human = {role:'user',source,content}
  const detect = (payload:object) => detectTurn([start,record(2,'user/message',payload),end],6)
  expect(detect(human)).toEqual({candidate:content})
  expect(detect({message:human})).toEqual({candidate:content})
  for (const payload of [
    {role:'user',content}, {source:'user',content}, {...human,role:'developer'},
    {...human,message:{role:'assistant'}}, {...human,message:{source:{kind:'runtime-context'}}},
    {role:'system',message:human}, {source:{kind:'werden'},message:human},
    {source,message:{content}}, {content,message:{source}}, {message:{...human,source:{kind:'user',private:true}}},
  ]) expect(detect(payload)).toEqual({})
})

it('matches a successful registration to its call, never to tool prose or a failed attempt', () => {
  const rows = [start,user('我们决定改为 A'),record(3,'tool/call',{name:'werden_continuity_propose',callId:'reg'})]
  expect(detectTurn([...rows,record(4,'tool/result',{callId:'reg',isError:false}),end],6)).toEqual({})
  for (const result of [{callId:'other'},{callId:'reg',isError:true},{callId:'reg',error:{code:'FAILED'}}]) {
    expect(detectTurn([...rows,record(4,'tool/result',result),end],6)).toEqual({candidate:'我们决定改为 A'})
  }
})
