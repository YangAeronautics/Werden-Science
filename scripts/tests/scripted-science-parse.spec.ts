import { expect, it } from 'vitest'
import { scienceReply } from '../scripted-science-model.mjs'

const tool = (name: string, value: object) => ({ role:'tool', toolCallId:`science-${name}`, content:[{type:'text',text:JSON.stringify(value)}] })
const user = (text: string) => ({ role:'user', content:[{type:'text',text}] })

it('scripted smoke does independent work and reads only after native completion', () => {
  const messages = [
    user('阅读授权的 scripted.pdf，按页引用原文，发布含出处的调研报告并回报主管。'),
    tool('werden_paper_import',{paper:{paperId:'paper'}}),
    tool('werden_paper_fetch_fulltext',{}),
    tool('werden_paper_parse',{queued:true,jobId:'job',nativeNotice:'attached'}),
  ]
  const tools = ['werden_library_search','job_output','werden_paper_parse_status','werden_paper_read'].map(name=>({name}))
  expect(scienceReply('literature',{messages,tools})).toMatchObject({name:'werden_library_search'})
  const independent = [...messages,tool('werden_library_search',{papers:[]})]
  expect(scienceReply('literature',{messages:independent,tools})).toMatchObject({type:'text',text:expect.stringContaining('等待后台解析通知')})
  const notice = [...independent,user('background job werden-paper-parse-a123456789abcdef (werden-paper-parse: Paper parse job) finished [status: completed]')]
  expect(scienceReply('literature',{messages:notice,tools})).toMatchObject({name:'job_output',arguments:'{"job_id":"werden-paper-parse-a123456789abcdef"}'})
  const followup = [...notice,tool('job_output',{})]
  expect(scienceReply('literature',{messages:followup,tools})).toMatchObject({name:'werden_paper_parse_status',arguments:'{"jobId":"job"}'})
  const withStatus = (status:string) => [...followup,tool('werden_paper_parse_status',{status,parseId:'parse'})]
  expect(()=>scienceReply('literature',{messages:withStatus('failed'),tools})).toThrow()
  expect(scienceReply('literature',{messages:withStatus('degraded'),tools})).toMatchObject({name:'werden_paper_read',arguments:'{"parseId":"parse"}'})
})
