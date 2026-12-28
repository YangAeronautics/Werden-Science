import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM, VirtualConsole } from 'jsdom'
import { addFolder, folderNames, newProject } from './projects.ts'
import { previewLocations } from './storage-layout.ts'

// Render the same build served to the user, in an isolated, offline DOM. No real folders or history.
const html = readFileSync(new URL('index.html', import.meta.url), 'utf8')
const script = readFileSync(new URL('demo.js', import.meta.url), 'utf8')
const folder = (name, ref) => ({ name, kind: 'directory', ref, isSameEntry: async other => other.ref === ref })

// Only implement the operations projects.ts uses. Fail the *transaction*, not just the request.
function memoryDB() {
  const projects = new Map()
  const fixture = {
    projects, fail: false,
    open() {
      const request = { result: {
        close() {},
        transaction() {
          let pending
          const tx = {
            objectStore: () => ({
              getAll: () => ({ result: [...projects.values()] }),
              put(row) { pending = row; return { result: row.id } },
            }),
          }
          queueMicrotask(() => {
            if (pending && fixture.fail) { tx.onabort(); return }
            if (pending) projects.set(pending.id, pending)
            tx.oncomplete()
          })
          return tx
        },
      } }
      queueMicrotask(() => request.onsuccess())
      return request
    },
  }
  return fixture
}

function browser(t, db, hash = '#projects', picker) {
  const errors = []
  const console = new VirtualConsole()
  console.on('jsdomError', error => errors.push(error.message))
  const { window: w } = new JSDOM(html, { url: `https://test.invalid/${hash}`, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: console })
  const doc = w.document
  t.after(() => { w.close(); assert.deepEqual(errors, []) })
  w.indexedDB = db
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  w.HTMLElement.prototype.scrollIntoView = () => {}
  if (picker) w.showDirectoryPicker = options => {
    assert.equal(options.mode, 'read')
    return picker(w)
  }
  w.eval(script)
  const find = selector => doc.querySelector(selector)
  async function until(check, label) {
    if (check()) return check()
    return new Promise((resolve, reject) => {
      const observer = new w.MutationObserver(() => {
        const found = check()
        if (found) { observer.disconnect(); clearTimeout(timeout); resolve(found) }
      })
      const timeout = setTimeout(() => { observer.disconnect(); reject(new Error(`UI did not reach ${label}`)) }, 4000)
      observer.observe(doc, { subtree: true, attributes: true, childList: true, characterData: true })
    })
  }
  function text(button) { return button.getAttribute('aria-label') || button.textContent.trim() }
  const button = name => [...doc.querySelectorAll('button')].find(node => text(node) === name)
  const click = async name => (await until(() => button(name) && !button(name).disabled && button(name), name)).click()
  async function enter(name) {
    const input = await until(() => find('[aria-label="课题名称"]'), 'name')
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(input, name)
    input.dispatchEvent(new w.Event('input', { bubbles: true }))
  }
  return { w, find, until, button, click, enter }
}

test('storage plan matches host and proposal; session history is not a second copy inside the workspace', () => {
  const proposal = readFileSync(new URL('../../architecture/science-storage-layout.md', import.meta.url), 'utf8')
  const expected = {
    workspace: '~/.dsh/data/werden-science/workspace',
    history: '~/.dsh/sessions',
    user: '~/.dsh/data/werden-science/workspace/.werden',
  }
  for (const [key, path] of Object.entries(expected)) {
    assert.ok(proposal.includes('`' + path + '`'), path)
    assert.equal(previewLocations('posix')[key], path)
    assert.equal(previewLocations('windows')[key], path.replace('~', '%USERPROFILE%').replaceAll('/', '\\'))
    assert.equal(previewLocations('configured')[key], path.replace('~/.dsh', '$DSH_HOME'))
  }
})

test('storage deep link: three path formats, disclosures, clipboard success and denial, close to same chat', async t => {
  const db = memoryDB()
  const ui = browser(t, db, '#storage?project=t-heat&session=s-1')
  const panel = await ui.until(() => ui.find('[data-werden-ui] #overlays [role=dialog].storage-dialog'), 'storage dialog')
  assert.match(panel.textContent, /以下路径仅供预览/)
  assert.equal(panel.getAttribute('aria-modal'), 'true')
  assert.equal(ui.w.document.getElementById(panel.getAttribute('aria-labelledby'))?.textContent, '工作区与存储')
  assert.deepEqual([...panel.querySelectorAll('[data-location]')].map(el => el.getAttribute('aria-label')), ['工作区文件夹', '会话历史', '用户数据'])
  for (const heading of panel.querySelectorAll('.location-heading')) heading.click()
  await ui.until(() => panel.querySelectorAll('.location-heading[aria-expanded=true]').length === 3, 'all details')
  for (const [label, style] of [['Windows', 'windows'], ['macOS / Linux', 'posix'], ['自定义主目录', 'configured']]) {
    await ui.click(label)
    const paths = previewLocations(style)
    await ui.until(() => panel.querySelector('.storage-home code').textContent === paths.home, label)
    for (const key of ['workspace', 'history', 'user']) {
      const row = panel.querySelector(`[data-location=${key}]`)
      assert.equal(row.querySelector('code').textContent, paths[key])
      assert.equal(row.querySelector('.location-more').hidden, false)
    }
  }
  const copied = []
  ui.w.navigator.clipboard = { writeText: async text => { copied.push(text) } }
  await ui.click('复制会话历史示例路径')
  await ui.until(() => panel.textContent.includes('已复制示例路径'), 'successful copy')
  assert.deepEqual(copied, ['$DSH_HOME/sessions'])
  await ui.click('Windows')
  await ui.until(() => !panel.querySelector('.location-copy'), 'reset feedback for new path')
  ui.w.navigator.clipboard.writeText = async () => { throw new ui.w.DOMException('Synthetic', 'NotAllowedError') }
  await ui.click('复制用户数据示例路径')
  await ui.until(() => panel.textContent.includes('请手动复制'), 'visible copy failure')
  assert.equal(ui.w.getSelection().toString(), previewLocations('windows').user)
  await ui.click('关闭')
  await ui.until(() => !ui.find('[role=dialog]'), 'settings close')
  assert.equal(ui.w.location.hash, '#chat?project=t-heat&session=s-1')
  assert.match(ui.find('.single-session h1').textContent, /夜跑热暴露/)
  assert.equal(db.projects.size, 0)
})

test('settings from project index, session page and sidebar never give another topic access or change the draft', async t => {
  const db = memoryDB()
  const a = newProject('合成课题甲', [{ name: '合成来源甲', id: 'a' }])
  const b = newProject('合成课题乙', [{ name: '仅乙可见', id: 'b' }])
  db.projects.set(a.id, a)
  db.projects.set(b.id, b)
  const before = JSON.stringify([...db.projects.values()])
  const ui = browser(t, db, '#projects')
  await ui.until(() => ui.find('.project-rows')?.textContent.includes('合成课题甲'), 'restored')
  await ui.click('设置')
  await ui.until(() => ui.find('.storage-dialog'), 'index settings')
  assert.equal(ui.button('管理当前课题的源文件夹'), undefined)
  assert.equal(ui.w.location.hash, '#storage?view=projects')
  await ui.click('关闭')
  await ui.until(() => !ui.find('[role=dialog]'), 'index returns')
  assert.equal(ui.w.location.hash, '#projects')
  ui.w.location.hash = `#sessions?project=${a.id}`
  await ui.until(() => ui.find('[data-takeover=sessions]'), 'session page')
  await ui.click('设置')
  await ui.until(() => ui.find('.source-link')?.textContent.includes('「合成课题甲」已关联 1 个'), 'topic folder count')
  await ui.click('管理当前课题的源文件夹')
  await ui.until(() => ui.button('移除文件夹 合成来源甲'), 'manage correct topic')
  assert.equal(ui.w.document.querySelectorAll('[role=dialog]').length, 1)
  assert.doesNotMatch(ui.find('.project-dialog').textContent, /仅乙可见/)
  await ui.click('移除文件夹 合成来源甲')
  await ui.click('取消')
  await ui.until(() => ui.find('.storage-dialog'), 'folder cancel returns to settings')
  assert.equal(ui.w.location.hash, `#storage?project=${a.id}&view=sessions`)
  assert.match(ui.find('.source-link').textContent, /已关联 1 个/)
  await ui.click('关闭')
  await ui.until(() => !ui.find('[role=dialog]'), 'return to project sessions')
  assert.match(ui.find('.project-sources').textContent, /合成来源甲/)
  assert.equal(ui.w.location.hash, `#sessions?project=${a.id}`)
  await ui.click('返回工作台')
  const draft = await ui.until(() => ui.find('[aria-label=研究问题]'), 'back to chat')
  Object.getOwnPropertyDescriptor(ui.w.HTMLInputElement.prototype, 'value').set.call(draft, '不要清空这份草稿')
  draft.dispatchEvent(new ui.w.Event('input', { bubbles: true }))
  await ui.click('展开或收起左栏')
  await ui.click('设置')
  await ui.until(() => ui.find('.storage-dialog'), 'sidebar settings')
  await ui.click('关闭')
  await ui.until(() => !ui.find('[role=dialog]'), 'sidebar settings closed')
  assert.equal(ui.find('[aria-label=研究问题]').value, '不要清空这份草稿')
  assert.equal(JSON.stringify([...db.projects.values()]), before)
})

test('manage folders inside storage: cancel or save restores the same preview, never stacks dialogs', async t => {
  const db = memoryDB()
  const topic = newProject('保留设置上下文', [{ name: '记录', id: 'mock' }])
  db.projects.set(topic.id, topic)
  const hash = `#storage?project=${topic.id}`
  const ui = browser(t, db, hash)
  await ui.click('自定义主目录')
  const workspace = '[data-location=workspace] .location-heading'
  ui.find(workspace).click()
  for (const action of ['取消', '保存更改']) {
    await ui.click('管理当前课题的源文件夹')
    await ui.click('移除文件夹 记录')
    assert.equal(ui.w.location.hash, hash)
    assert.equal(ui.w.document.querySelectorAll('[role=dialog]').length, 1)
    await ui.click(action)
    await ui.until(() => ui.find('.storage-dialog'), `restore settings after ${action}`)
    assert.equal(ui.w.document.querySelectorAll('[role=dialog]').length, 1)
    assert.equal(ui.w.location.hash, hash)
    assert.equal(ui.find('.storage-home code').textContent, '$DSH_HOME')
    assert.equal(ui.find(workspace).getAttribute('aria-expanded'), 'true')
    const count = action === '取消' ? 1 : 0
    assert.equal(db.projects.get(topic.id).folders.length, count)
    assert.ok(ui.find('.source-link').textContent.includes(`已关联 ${count} 个`))
  }
  await ui.click('关闭')
  await ui.until(() => !ui.find('[role=dialog]'), 'close settings to chat')
  assert.equal(ui.w.location.hash, `#chat?project=${topic.id}`)
})

test('browser back and forward close and restore settings without resetting the session library', async t => {
  const hash = '#library?project=t-heat&session=cdx-1&from=chat&returnSession=s-1'
  const ui = browser(t, memoryDB(), hash)
  const field = await ui.until(() => ui.find('[aria-label=搜索会话]'), 'library search')
  Object.getOwnPropertyDescriptor(ui.w.HTMLInputElement.prototype, 'value').set.call(field, 'Codex')
  field.dispatchEvent(new ui.w.Event('input', { bubbles: true }))
  await ui.click('设置')
  await ui.until(() => ui.find('.storage-dialog') && ui.w.document.title.startsWith('工作区与存储'), 'library settings')
  const overlay = '#storage?project=t-heat&session=cdx-1&from=chat&returnSession=s-1&view=library'
  assert.equal(ui.w.location.hash, overlay)
  ui.w.history.back()
  await ui.until(() => !ui.find('[role=dialog]'), 'back from overlay')
  assert.equal(ui.w.location.hash, hash)
  assert.equal(ui.find('[aria-label=搜索会话]'), field)
  assert.equal(field.value, 'Codex')
  ui.w.history.forward()
  await ui.until(() => ui.find('.storage-dialog'), 'forward into overlay')
  await ui.click('关闭')
  await ui.until(() => !ui.find('[role=dialog]'), 'close after forward')
  assert.equal(ui.w.location.hash, hash)
  await ui.click('返回')
  await ui.until(() => ui.find('.single-session h1')?.textContent.includes('夜跑热暴露'), 'return to selected session')
  const direct = browser(t, memoryDB(), overlay)
  await direct.click('关闭')
  await direct.until(() => !direct.find('[role=dialog]'), 'close copied direct link')
  assert.equal(direct.w.location.hash, hash)
})

test('project model rejects blanks and distinguishes same-name directory handles', async () => {
  assert.throws(() => newProject('   ', []), /INVALID_PROJECT_TITLE/)
  assert.equal(newProject('  研究  ', []).title, '研究')
  const a = { name: '观测', handle: folder('观测', 1), id: 'a' }
  const b = { name: '观测', handle: folder('观测', 2), id: 'b' }
  const list = await addFolder([a], b)
  assert.equal(list.length, 2)
  assert.equal(await addFolder(list, { ...a, handle: folder('观测', 1) }), list)
  assert.deepEqual(folderNames(['a/x', 'a/b/y', 'b/z', 'loose', '../x'].map(webkitRelativePath => ({ webkitRelativePath }))), ['a', 'b'])
})

test('create with two folders, deduplicate, reload, cancel edits, remove and preserve topic isolation', async t => {
  const db = memoryDB()
  const queue = [folder('记录', 1), folder('记录', 1), folder('原始数据', 2)]
  const ui = browser(t, db, '#projects', () => queue.shift())
  await ui.click('新建课题')
  await ui.enter('  ')
  assert.equal(ui.button('创建课题').disabled, true)
  assert.ok(ui.find('[data-werden-ui] #overlays [role=dialog]'))
  await ui.enter('  合成课题  ')
  await ui.click('添加源文件夹')
  await ui.until(() => ui.button('移除文件夹 记录'), 'first folder')
  await ui.click('添加源文件夹')
  await ui.until(() => ui.find('[role=alert]')?.textContent.includes('重复'), 'duplicate')
  await ui.click('添加源文件夹')
  await ui.until(() => ui.button('移除文件夹 原始数据'), 'second folder')
  assert.equal(db.projects.size, 0)
  await ui.click('创建课题')
  await ui.until(() => ui.find('[data-takeover=sessions] h1')?.textContent === '合成课题', 'session page')
  assert.equal(ui.find('aside'), null)
  assert.equal(ui.find('[data-slot=block-session-list-row]'), null)
  const [saved] = db.projects.values()
  assert.deepEqual(Array.from(saved.folders, f => f.handle.ref), [1, 2])
  const reloaded = browser(t, db, ui.w.location.hash)
  await reloaded.until(() => reloaded.find('.project-sources')?.textContent.includes('原始数据'), 'restoration')
  await reloaded.click('管理源文件夹')
  await reloaded.click('移除文件夹 记录')
  await reloaded.click('取消')
  await reloaded.until(() => !reloaded.find('[role=dialog]'), 'cancel')
  assert.equal(db.projects.get(saved.id).folders.length, 2)
  await reloaded.click('管理源文件夹')
  await reloaded.click('移除文件夹 记录')
  await reloaded.click('保存更改')
  await reloaded.until(() => !reloaded.find('[role=dialog]'), 'update')
  assert.equal(db.projects.get(saved.id).folders.length, 1)
  await reloaded.click('全部课题')
  await reloaded.click('新建课题')
  await reloaded.enter('无目录课题')
  await reloaded.click('创建课题')
  await reloaded.until(() => reloaded.find('[data-takeover=sessions] h1')?.textContent === '无目录课题', 'second project')
  assert.equal(reloaded.find('.project-sources .source-summary'), null)
  assert.equal(db.projects.size, 2)
  await reloaded.click('新建会话')
  await reloaded.until(() => reloaded.find('.single-session h1')?.textContent === '新会话 1', 'workbench')
  assert.equal(db.projects.get(saved.id).sessions.length, 0)
  assert.equal(reloaded.find('aside nav').querySelectorAll('button').length, 4)
  await reloaded.click('会话库')
  await reloaded.until(() => reloaded.find('.history-shortcut[aria-current=page]'), 'active history')
  assert.equal(reloaded.find('[aria-label="全局会话库"]').querySelectorAll('[data-slot=block-session-list-row]').length, 7)
  await reloaded.click('返回')
  await reloaded.until(() => reloaded.find('.single-session h1')?.textContent === '新会话 1', 'return to selected conversation')
  await reloaded.click('课题会话')
  await reloaded.until(() => reloaded.find('[data-takeover=sessions] h1')?.textContent === '无目录课题', 'session index')
  await reloaded.click('会话库')
  await reloaded.click('关联到当前课题')
  await reloaded.until(() => reloaded.button('解除关联'), 'link archive')
  await reloaded.click('返回')
  await reloaded.until(() => reloaded.find('.project-linked [data-slot=block-session-row]'), 'linked row')
  assert.equal(db.projects.get(saved.id).references.length, 0)
  assert.equal(reloaded.find('.project-sources .source-summary'), null)
})

test('cancel, permission denial and write failure preserve input, never create phantom rows', async t => {
  const db = memoryDB()
  const names = ['AbortError', 'NotAllowedError']
  const ui = browser(t, db, '#chat', w => { throw new w.DOMException('Synthetic', names.shift()) })
  await ui.click('新建课题')
  await ui.enter('测试草稿')
  await ui.click('添加源文件夹')
  await ui.click('添加源文件夹')
  await ui.until(() => ui.find('[role=alert]')?.textContent.includes('许可'), 'permission denied')
  assert.equal(ui.find('[aria-label="课题名称"]').value, '测试草稿')
  db.fail = true
  await ui.click('创建课题')
  await ui.until(() => ui.find('[role=alert]')?.textContent.includes('草稿已保留'), 'failed write')
  assert.equal(db.projects.size, 0)
  assert.equal(ui.find('[aria-label="课题名称"]').value, '测试草稿')
  await ui.click('取消')
  await ui.until(() => !ui.find('[role=dialog]'), 'cancellation')
  await ui.click('新建课题')
  await ui.until(() => ui.find('[role=dialog]'), 'reopen')
  assert.equal(ui.find('[aria-label="课题名称"]').value, '')
  assert.ok(ui.button('创建课题').disabled)
})

test('directory input fallback saves root labels only, not individual files or paths', async t => {
  const db = memoryDB()
  const ui = browser(t, db, '#wizard')
  await ui.until(() => ui.find('.project-rows'), 'project data')
  await ui.enter('兼容模式')
  const input = ui.find('[webkitdirectory]')
  Object.defineProperty(input, 'files', { value: [{ webkitRelativePath: '北区/secret/a.txt' }, { webkitRelativePath: '南区/b.txt' }] })
  input.dispatchEvent(new ui.w.Event('change', { bubbles: true }))
  await ui.until(() => ui.button('移除文件夹 南区'), 'folder input')
  await ui.click('创建课题')
  await ui.until(() => ui.find('[data-takeover=sessions]'), 'created')
  const [saved] = db.projects.values()
  assert.deepEqual(Array.from(saved.folders, folder => folder.name), ['北区', '南区'])
  assert.doesNotMatch(JSON.stringify(saved), /secret|\.txt/)
  assert.match(ui.find('.project-sources').textContent, /仅记录目录名/)
})
