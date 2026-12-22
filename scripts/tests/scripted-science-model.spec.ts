import { describe, expect, it } from 'vitest'
import { scienceReply, question } from '../scripted-science-model.mjs'

describe('scripted science model wire', () => {
  it('dispatches from the actual question, refusing to invent a missing tool', () => {
    const messages = [{role: 'user', content: [{type:'text', text:question}]}]
    expect(() => scienceReply('supervisor', {messages, tools:[]})).toThrow(/werden_dispatch_session/)
    const reply = scienceReply('supervisor', {messages, tools:[{name:'werden_dispatch_session'}]})
    expect(reply.name).toBe('werden_dispatch_session')
    expect(JSON.parse(reply.arguments).presetId).toBe('werden-literature')
  })

  it('only summarizes after the correlated dispatch result and relayed evidence arrive', () => {
    const user = (s:string) => ({role:'user',content:[{type:'text',text:s}]})
    const messages = [user(question), {role:'tool', toolCallId:'science-werden_dispatch_session',content:[{type:'text',text:'{"status":"dispatched"}'}]}]
    expect(scienceReply('supervisor',{messages}).text).toContain('等待')
    expect(() => scienceReply('supervisor',{messages:[...messages,user('scripted-evidence: 报告丢失')]})).toThrow(/Incomplete/)
    const received = 'scripted-evidence: The cited observation belongs to one immutable version. werden:survey/test-id'
    expect(scienceReply('supervisor',{messages:[...messages,user(received)]}).text).toContain('来源：werden:survey/test-id，第 1 页')
  })

  it('stops rather than advancing a worker after a failed tool call', () => {
    const task = JSON.parse(scienceReply('supervisor',{messages:[{role:'user',content:[{type:'text',text:question}]}],tools:[{name:'werden_dispatch_session'}]}).arguments).task
    const messages = [{role:'user',content:[{type:'text',text:task}]}, {role:'tool',toolCallId:'science-werden_paper_import',isError:true,content:[{type:'text',text:'PAPER_INVALID'}]}]
    expect(() => scienceReply('literature',{messages})).toThrow(/PAPER_INVALID/)
  })
})
