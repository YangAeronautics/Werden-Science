/* Werden Science 社区 · 愿望清单 / 开发进度（v1.3.0 · W722 正式版前端）
 * 数据来自同源 /api/werden/...（Flarum 登录态 + X-CSRF-Token）；样式见 assets/wishes-progress.css。
 * 仅操作 #wp-root 内部；不改 Flarum 核心 DOM。纯 IIFE，由打包脚本追加到 js/forum.js 末尾。
 */
(() => {
  'use strict'

  if (window.__werdenWishesBooted) return
  window.__werdenWishesBooted = true

  const DAY_LIMIT_DEFAULT = 3
  const MOBILE_MQ = window.matchMedia('(max-width: 1023.98px)')

  const ICON = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5.5 11.5 6.5-6.5 6.5 6.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3v1H7v-1l3-3-1-6Z"/><path d="M12 14v6"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/></svg>',
    caret: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.1 1.4 1.2 2.4h5.2c.1-1 .5-1.8 1.2-2.4A6 6 0 0 0 12 3Z"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
    sparkle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 3.5 12.9 9l5.6 1.9-5.6 1.9L11 18.4l-1.9-5.6L3.5 10.9 9.1 9 11 3.5Z"/><path d="M19 15.5v4"/><path d="M17 17.5h4"/></svg>',
    flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 21V4"/><path d="M5.5 4.5h11.5l-2.3 3.8 2.3 3.8H5.5"/></svg>',
    wrench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6Z"/></svg>',
    rocket: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2 2 0 0 0-2.9-.1Z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.9A12.9 12.9 0 0 1 22 2c0 2.9-.8 8-5.9 11A22 22 0 0 1 12 15Z"/><path d="M9 12H4s.6-3.3 2-4.5c1.6-1.4 5 0 5 0"/><path d="M12 15v5s3.3-.6 4.5-2c1.4-1.6 0-5 0-5"/></svg>',
    ban: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6.3 6.3l11.4 11.4"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    checkCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="m8.2 12.3 2.5 2.5 5.1-5.3"/></svg>',
    listTodo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 6h10.5"/><path d="M9.5 12h10.5"/><path d="M9.5 18h7"/><path d="m3.5 6 1.4 1.4L7.2 5"/><path d="m3.5 12 1.4 1.4L7.2 11"/></svg>',
  }

  const PROGRESS_GROUPS = [
    { status: 'done', label: '已完成', glyph: 'check', mark: 'done', icon: 'checkCircle', tone: 'done' },
    { status: 'in_progress', label: '正在开发', glyph: 'dot', mark: 'doing', icon: 'wrench', tone: 'progress' },
    { status: 'planned', label: '计划开发', glyph: 'ring', mark: 'planned', icon: 'flag', tone: 'planned' },
    { status: 'unscheduled', label: '还没排期', glyph: 'ring', mark: 'later', icon: 'clock', tone: 'unscheduled' },
  ]
  const PROGRESS_STATUS_LABEL = { done: '已完成', in_progress: '正在开发', planned: '计划开发', unscheduled: '还没排期' }
  const WISH_GROUPS = [
    { status: 'observing', label: '新提交（观察期）', icon: 'sparkle', tone: 'observing' },
    { status: 'planned', label: '已采纳（计划中）', icon: 'flag', tone: 'planned' },
    { status: 'in_progress', label: '开发中', icon: 'wrench', tone: 'progress' },
    { status: 'shipped', label: '已上线', icon: 'rocket', tone: 'shipped' },
    { status: 'rejected', label: '暂不采纳', icon: 'ban', tone: 'rejected' },
  ]
  const WISH_STATUS_LABEL = { pending: '待审核', observing: '新提交（观察期）', planned: '已采纳（计划中）', in_progress: '开发中', shipped: '已上线', rejected: '暂不采纳', merged: '已合并' }

  // —— 工具 ——————————————————————————————————————————————
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
  const fmtDay = (ms) => {
    const d = new Date(ms)
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日`
  }
  const charLen = (s) => Array.from(String(s || '')).length

  // —— 应用状态（由服务端数据映射成与原型一致的内部结构） ——————————
  function emptyActor() { return { id: null, name: '', avatar: null, is_guest: true, is_admin: false, can_manage: false } }
  const state = {
    loaded: false,
    loadError: false,
    actor: emptyActor(),
    todayCount: 0,
    dayLimit: DAY_LIMIT_DEFAULT,
    wishes: [],
    progress: [],
  }
  const ui = {
    wishOpen: false,
    wishPinned: false,
    progressOpen: !MOBILE_MQ.matches,
    progressCollapsed: new Set(),
    progressGroupCollapsed: new Set(),
    wishGroupCollapsed: new Set(),
    expandedWishes: new Set(),
    wishSearchOpen: false,
    wishQuery: '',
    wishFocusSearch: false,
    wishResetScroll: false,
    modal: null,
    submitDraft: { title: '', desc: '' },
    submitError: '',
    rejectReasons: {},
    mergeFor: null,
    newProgress: { title: '', note: '', status: 'planned', parentId: '' },
    resetModalScroll: false,
    modalOpener: null,
    busy: false,
  }

  const user = () => {
    const a = state.actor || emptyActor()
    return { id: a.is_guest || a.id == null ? null : String(a.id), name: a.name || '', role: a.is_guest ? 'guest' : (a.can_manage ? 'admin' : 'member'), avatar: a.avatar || null, isAdminFlag: !!a.is_admin }
  }
  const isGuest = () => Boolean(state.actor && state.actor.is_guest)
  const isAdmin = () => Boolean(state.actor && state.actor.can_manage)
  const todaySubmitted = () => state.todayCount

  const findWish = (id) => state.wishes.find((w) => w.id === String(id))
  const findProgress = (id) => state.progress.find((p) => p.id === String(id))
  const linkedProgress = (wishId) => state.progress.find((p) => p.wishId === String(wishId))
  const progressChildren = (id) => state.progress.filter((p) => p.parentId === String(id))
  const topProgress = () => state.progress.filter((p) => !p.parentId)
  const isMerged = (w) => Boolean(w.mergedInto && findWish(w.mergedInto))
  const isPublicWish = (w) => !isMerged(w) && WISH_GROUPS.some((g) => g.status === w.status)
  const publicWishes = () => state.wishes.filter(isPublicWish)
  const pendingWishes = () => state.wishes.filter((w) => w.status === 'pending' && !w.mergedInto)
  const myPendingWishes = () => {
    if (isAdmin()) return pendingWishes()
    const u = user()
    if (!u.id) return []
    return pendingWishes().filter((w) => w.submitterId === u.id)
  }
  const progressGroupMeta = (status) => PROGRESS_GROUPS.find((g) => g.status === status) || PROGRESS_GROUPS[3]

  // —— API ————————————————————————————————————————————————
  function flarumApp() { try { return window.flarum && window.flarum.core && window.flarum.core.app ? window.flarum.core.app : null } catch (e) { return null } }
  function baseUrl() {
    try {
      const app = flarumApp()
      const url = app && app.forum && app.forum.attribute ? app.forum.attribute('baseUrl') : ''
      return typeof url === 'string' ? url.replace(/\/$/, '') : ''
    } catch (e) { return '' }
  }
  function csrfToken() {
    try {
      const app = flarumApp()
      const t = app && app.session && app.session.csrfToken ? app.session.csrfToken : ''
      if (t) return t
      const meta = document.querySelector('meta[name="csrf-token"]')
      return meta ? meta.getAttribute('content') || '' : ''
    } catch (e) { return '' }
  }
  async function api(method, path, body) {
    const headers = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const token = csrfToken()
    if (token) headers['X-CSRF-Token'] = token
    const opts = { method, headers, credentials: 'same-origin' }
    if (body !== undefined) opts.body = JSON.stringify(body)
    let res
    try {
      res = await fetch(baseUrl() + '/api/werden' + path, opts)
    } catch (e) {
      const err = new Error('网络异常，请稍后重试。')
      err.code = 'NETWORK'
      throw err
    }
    try {
      const rotated = res.headers.get('X-CSRF-Token')
      const app = flarumApp()
      if (rotated && app && app.session) app.session.csrfToken = rotated
    } catch (e) { /* 头不可读时忽略 */ }
    let data = null
    try { data = await res.json() } catch (e) { data = null }
    if (!res.ok) {
      const err = new Error((data && data.message) || '操作失败，请稍后重试。')
      err.code = (data && data.error) || ('HTTP_' + res.status)
      err.status = res.status
      throw err
    }
    return data || {}
  }

  function mapWish(w) {
    const n = Number(w.votes) || 0
    return {
      id: String(w.id),
      title: w.title || '',
      desc: w.description || '',
      status: w.status || 'pending',
      reason: w.reject_reason || '',
      mergedInto: w.merged_into_id != null ? String(w.merged_into_id) : null,
      submitterId: w.submitter_id != null ? String(w.submitter_id) : '',
      submitterName: w.submitter_name || '用户',
      submitterAvatar: w.submitter_avatar || '',
      submitterIsAdmin: !!w.submitter_is_admin,
      createdAt: Date.parse(w.created_at) || 0,
      votes: Array.from({ length: n }, () => null),
      voted: Boolean(w.voted),
    }
  }
  function mapProgress(p) {
    return {
      id: String(p.id),
      title: p.title || '',
      note: p.note || '',
      status: p.status || 'planned',
      parentId: p.parent_id != null ? String(p.parent_id) : null,
      wishId: p.wish_id != null ? String(p.wish_id) : null,
    }
  }

  /** Load public wishes/progress (+ admin state for managers). Throws on network/HTTP failure. */
  async function refreshState() {
    const [w, p] = await Promise.all([api('GET', '/wishes'), api('GET', '/progress')])
    const meta = w.meta || {}
    const actor = meta.actor || emptyActor()
    state.actor = {
      id: actor.id != null ? actor.id : null,
      name: actor.name || '',
      avatar: actor.avatar || null,
      is_guest: !!actor.is_guest,
      is_admin: !!actor.is_admin,
      can_manage: !!actor.can_manage,
    }
    state.todayCount = Number(meta.today_count) || 0
    state.dayLimit = Number(meta.day_limit) || DAY_LIMIT_DEFAULT

    let wishes = [...(w.wishes || []), ...(w.mine || [])]
    if (state.actor.can_manage) {
      try {
        const admin = await api('GET', '/admin/state')
        wishes = [...(admin.pending || []), ...(admin.wishes || [])]
      } catch (e) {
        if (e.status === 403 || e.status === 401) state.actor.can_manage = false
        else throw e
      }
    }
    const seen = new Map()
    for (const raw of wishes) seen.set(String(raw.id), mapWish(raw))
    state.wishes = Array.from(seen.values())
    state.progress = (p.progress || []).map(mapProgress)
    state.loaded = true
    state.loadError = false
  }

  async function refreshAll() {
    try {
      await refreshState()
    } catch (e) {
      state.loadError = true
      toast(e && e.message ? e.message : '加载失败，请刷新页面重试。', 3200)
    }
    renderAll()
  }

  // —— DOM ————————————————————————————————————————————————
  let root = null
  let elWishPanel = null
  let elProgressPanel = null
  let elWishTab = null
  let elProgressTab = null
  let elScrim = null
  let elToast = null
  let elModalHost = null

  function mount() {
    if (document.getElementById('wp-root')) return false
    const el = document.createElement('div')
    el.id = 'wp-root'
    el.dataset.wpLayer = 'wishes-progress'
    el.innerHTML = `
      <div class="wp-scrim" data-wp-scrim hidden></div>
      <button type="button" class="wp-edge-tab wp-edge-tab--left" id="wp-wish-tab" aria-controls="wp-wish-panel" aria-expanded="false" aria-label="愿望清单">
        ${ICON.bulb}<span class="wp-edge-tab-text">愿望清单</span>
      </button>
      <aside class="wp-panel wp-panel--left" id="wp-wish-panel" data-open="false" aria-label="愿望清单" aria-hidden="true" inert></aside>
      <button type="button" class="wp-edge-tab wp-edge-tab--right" id="wp-progress-tab" aria-controls="wp-progress-panel" aria-expanded="false" aria-label="开发进度">
        ${ICON.listTodo}<span class="wp-edge-tab-text">开发进度</span>
      </button>
      <aside class="wp-panel wp-panel--right" id="wp-progress-panel" data-open="false" aria-label="开发进度" aria-hidden="true" inert></aside>
      <div class="wp-toast" id="wp-toast" role="status" aria-live="polite"></div>
      <div id="wp-modal-host"></div>`
    document.body.appendChild(el)
    root = el
    elWishPanel = el.querySelector('#wp-wish-panel')
    elProgressPanel = el.querySelector('#wp-progress-panel')
    elWishTab = el.querySelector('#wp-wish-tab')
    elProgressTab = el.querySelector('#wp-progress-tab')
    elScrim = el.querySelector('[data-wp-scrim]')
    elToast = el.querySelector('#wp-toast')
    elModalHost = el.querySelector('#wp-modal-host')
    return true
  }

  // —— Toast ——————————————————————————————————————————————
  let toastTimer = null
  function hideToast() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null }
    if (elToast) elToast.dataset.show = 'false'
  }
  function toast(message, ms = 2200) {
    if (!elToast) return
    elToast.textContent = message
    elToast.dataset.show = 'true'
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { elToast.dataset.show = 'false' }, ms)
  }

  // —— 渲染：开发进度面板 ——————————————————————————————————
  function renderProgressBody() {
    if (!elProgressPanel) return
    const prevBody = elProgressPanel.querySelector('.wp-body')
    const prevScroll = prevBody ? prevBody.scrollTop : 0

    const total = state.progress.length
    const counts = {}
    for (const g of PROGRESS_GROUPS) counts[g.status] = state.progress.filter((p) => p.status === g.status).length
    const done = counts.done
    const pct = total === 0 ? 0 : Math.round((done / total) * 100)

    const sourceBadge = (p) => {
      const wish = p.wishId ? findWish(p.wishId) : null
      return wish ? '<span class="wp-item-source">来自愿望</span>' : ''
    }
    const statusChip = (status) => `<span class="wp-pstatus wp-pstatus--${esc(status)}" title="状态：${esc(PROGRESS_STATUS_LABEL[status] || status)}"><i class="wp-pstatus-dot" aria-hidden="true"></i>${esc(PROGRESS_STATUS_LABEL[status] || status)}</span>`

    const leafRowHtml = (p) => {
      const wish = p.wishId ? findWish(p.wishId) : null
      const canOpen = wish !== null && isPublicWish(wish)
      const meta = progressGroupMeta(p.status)
      const inner = `<span class="wp-mark wp-mark--${meta.mark}${meta.glyph === 'dot' ? ' wp-mark--dot' : ''}" aria-hidden="true">${meta.glyph === 'check' ? ICON.check : ''}</span><span class="wp-item-text"><span class="wp-item-title">${esc(p.title)}</span>${sourceBadge(p)}${p.note ? `<span class="wp-item-note">${esc(p.note)}</span>` : ''}</span>`
      return canOpen
        ? `<li data-progress-node="${esc(p.id)}" data-status="${esc(p.status)}"><button type="button" class="wp-progress-item" data-wp-open-wish="${esc(wish.id)}" title="在愿望清单中查看对应愿望">${inner}</button></li>`
        : `<li data-progress-node="${esc(p.id)}" data-status="${esc(p.status)}"><div class="wp-progress-item">${inner}</div></li>`
    }
    const childRowHtml = (child) => {
      const wish = child.wishId ? findWish(child.wishId) : null
      const canOpen = wish !== null && isPublicWish(wish)
      const inner = `<span class="wp-item-text"><span class="wp-item-title">${esc(child.title)}</span>${statusChip(child.status)}${sourceBadge(child)}${child.note ? `<span class="wp-item-note">${esc(child.note)}</span>` : ''}</span>`
      return canOpen
        ? `<li class="wp-tree-node" data-progress-node="${esc(child.id)}" data-progress-child="true" data-status="${esc(child.status)}"><button type="button" class="wp-progress-item wp-tree-row" data-wp-open-wish="${esc(wish.id)}" title="在愿望清单中查看对应愿望">${inner}</button></li>`
        : `<li class="wp-tree-node" data-progress-node="${esc(child.id)}" data-progress-child="true" data-status="${esc(child.status)}"><div class="wp-progress-item wp-tree-row">${inner}</div></li>`
    }
    const rootRowHtml = (p) => {
      const children = progressChildren(p.id)
      if (children.length === 0) return leafRowHtml(p)
      const expanded = !ui.progressCollapsed.has(p.id)
      const kids = children.map((c) => childRowHtml(c)).join('')
      return `<li class="wp-tree-root" data-progress-node="${esc(p.id)}" data-status="${esc(p.status)}" data-has-children="true">
        <button type="button" class="wp-progress-item wp-tree-parent" data-progress-toggle="${esc(p.id)}" aria-expanded="${expanded ? 'true' : 'false'}" aria-controls="wp-kids-${esc(p.id)}" title="${expanded ? '收起子项' : '展开子项'}">
          <span class="wp-tree-caret" aria-hidden="true">${ICON.caret}</span>
          <span class="wp-item-text"><span class="wp-item-title">${esc(p.title)}</span><span class="wp-item-kind">大类</span>${statusChip(p.status)}${sourceBadge(p)}${p.note ? `<span class="wp-item-note">${esc(p.note)}</span>` : ''}</span>
          <span class="wp-tree-count">${children.length} 项</span>
        </button>
        <div class="wp-tree-fold" id="wp-kids-${esc(p.id)}" data-progress-children="${esc(p.id)}" data-open="${expanded ? 'true' : 'false'}" ${expanded ? '' : 'inert'}>
          <div class="wp-tree-fold-inner"><ul class="wp-tree">${kids}</ul></div>
        </div>
      </li>`
    }

    const groups = PROGRESS_GROUPS.map((group) => {
      const items = topProgress().filter((p) => p.status === group.status)
      const collapsed = ui.progressGroupCollapsed.has(group.status)
      const rows = items.map((p) => rootRowHtml(p)).join('')
      return `<section class="wp-progress-group" data-progress-group="${group.status}" data-progress-tone="${group.tone}">
        <button type="button" class="wp-progress-group-head" data-progress-group-toggle="${group.status}" aria-expanded="${collapsed ? 'false' : 'true'}" aria-controls="wp-pgroup-body-${group.status}">
          <span class="wp-progress-group-icon" aria-hidden="true">${ICON[group.icon] || ''}</span>
          <span class="wp-progress-group-label">${group.label}</span>
          <span class="wp-group-count" data-wp-progress-group-count>${counts[group.status]}</span>
          <span class="wp-progress-group-rule" aria-hidden="true"></span>
          <span class="wp-progress-group-chevron" aria-hidden="true">${ICON.caret}</span>
        </button>
        <div class="wp-progress-group-fold" id="wp-pgroup-body-${group.status}" data-progress-group-body="${group.status}" data-open="${collapsed ? 'false' : 'true'}" ${collapsed ? 'inert' : ''}>
          <div class="wp-progress-group-fold-inner">${items.length > 0 ? `<ul class="wp-progress-list">${rows}</ul>` : '<p class="wp-empty">这一栏暂时是空的。</p>'}</div>
        </div>
      </section>`
    }).join('')

    const segs = PROGRESS_GROUPS.map((g) => ({ status: g.status, label: g.label, count: counts[g.status] })).filter((s) => s.count > 0)
    const barHtml = total === 0 ? '' : segs.map((s) => `<span class="wp-multibar-seg wp-multibar-seg--${s.status}" data-progress-seg="${s.status}" data-count="${s.count}" style="flex:${s.count} 1 0" title="${s.label} ${s.count} 项"></span>`).join('')
    const ariaSummary = segs.map((s) => `${s.label} ${s.count} 项`).join('，')
    const legendHtml = PROGRESS_GROUPS.map((g) => `<span class="wp-legend-item wp-legend-item--${g.status}" data-progress-legend="${g.status}" data-count="${counts[g.status]}"><i class="wp-legend-dot" aria-hidden="true"></i>${g.label}<b>${counts[g.status]}</b></span>`).join('')

    elProgressPanel.innerHTML = `
      <div class="wp-head wp-head--progress">
        <div class="wp-wish-head-top">
          <span class="wp-head-emblem wp-head-emblem--progress" aria-hidden="true">${ICON.listTodo}</span>
          <div class="wp-head-titles">
            <h2 class="wp-title" id="wp-progress-title">开发进度</h2>
            <p class="wp-subtitle" data-wp-progress-subtitle>${state.loaded ? `已完成 ${done} · 共 ${total} 项` : '正在加载…'}</p>
          </div>
          <div class="wp-head-actions">
            <button type="button" class="wp-iconbtn" data-wp-collapse-progress aria-label="收起开发进度" title="收起，只留右边缘小图标">${ICON.chevron}</button>
          </div>
        </div>
      </div>
      <div class="wp-body wp-body--progress">
        <div class="wp-summary">
          <div class="wp-summary-row">
            <span class="wp-summary-num" data-wp-progress-total>${done}<small>/${total}</small></span>
            <span class="wp-summary-label">已完成</span>
            <span class="wp-summary-caption">${pct}%</span>
          </div>
          <div class="wp-multibar" role="img" aria-label="开发进度分布：${esc(ariaSummary || '暂无条目')}">${barHtml}</div>
          <div class="wp-legend" data-wp-progress-legend>${legendHtml}</div>
        </div>
        ${groups}
      </div>`
    const nextBody = elProgressPanel.querySelector('.wp-body')
    if (nextBody) nextBody.scrollTop = prevScroll
  }

  // —— 渲染：愿望清单面板 ——————————————————————————————————
  function voteButtonHtml(w) {
    const voted = Boolean(w.voted)
    return `<button type="button" class="wp-vote" data-wp-vote="${esc(w.id)}" aria-pressed="${voted ? 'true' : 'false'}" aria-label="${voted ? '取消投票' : '投一票'}：${esc(w.title)}" title="${voted ? '已投，点击取消' : '投一票'}">
        <span class="wp-vote-arrow" aria-hidden="true">${ICON.up}</span><span class="wp-vote-count" data-wp-vote-count>${w.votes.length}</span>${voted ? '<span class="wp-vote-label">已投</span>' : ''}
      </button>`
  }

  function wishItemHtml(w, options = {}) {
    const tag = w.status === 'pending' ? '<span class="wp-mini-tag wp-mini-tag--pending"><i aria-hidden="true"></i>待审核</span>'
      : w.status === 'shipped' ? '<span class="wp-mini-tag wp-mini-tag--ok"><i aria-hidden="true"></i>已上线</span>'
        : w.status === 'in_progress' ? '<span class="wp-mini-tag wp-mini-tag--go"><i aria-hidden="true"></i>开发中</span>'
          : w.status === 'rejected' ? '<span class="wp-mini-tag wp-mini-tag--plain"><i aria-hidden="true"></i>暂不采纳</span>' : ''
    const adminBadge = w.submitterIsAdmin ? '<span class="wp-admin-badge">管理员</span>' : ''
    const avatar = w.submitterAvatar || ''
    const expanded = ui.expandedWishes.has(w.id)
    const descHtml = w.desc
      ? `<button type="button" class="wp-wish-desc" data-wish-desc-toggle="${esc(w.id)}" aria-expanded="${expanded ? 'true' : 'false'}" title="${esc(w.desc)}">${esc(w.desc)}</button>`
      : ''
    const reasonHtml = w.status === 'rejected' && w.reason
      ? `<button type="button" class="wp-wish-reason" data-wish-desc-toggle="${esc(w.id)}" aria-expanded="${expanded ? 'true' : 'false'}" title="未采纳理由：${esc(w.reason)}"><b>未采纳理由：</b>${esc(w.reason)}</button>`
      : ''
    return `<li class="wp-wish${expanded ? ' is-expanded' : ''}" data-wish-id="${esc(w.id)}" data-wish-status="${esc(w.status)}">
      <span class="wp-wish-avatar" aria-hidden="true">${avatar ? `<img src="${esc(avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wp-wish-avatar-fallback">${esc((w.submitterName || '?').trim().slice(0, 1))}</span>`}</span>
      <div class="wp-wish-main">
        <div class="wp-wish-title-row"><h3 class="wp-wish-title" title="${esc(w.title)}">${esc(w.title)}</h3>${tag}</div>
        <p class="wp-wish-author"><span class="wp-wish-at">@${esc(w.submitterName)}</span>${adminBadge}<span class="wp-wish-date">${fmtDay(w.createdAt)}</span></p>
        ${descHtml}
        ${reasonHtml}
      </div>
      ${options.noVote ? '' : voteButtonHtml(w)}
    </li>`
  }

  function wishGroupHtml({ key, label, icon, tone, count, collapsed, bodyHtml, note = '' }) {
    const open = !collapsed
    return `<section class="wp-wish-group" data-wish-group="${key}" data-wish-tone="${tone}">
      <button type="button" class="wp-wish-group-head" data-wish-group-toggle="${key}" aria-expanded="${open ? 'true' : 'false'}" aria-controls="wp-wish-group-body-${key}">
        <span class="wp-wish-group-icon" aria-hidden="true">${ICON[icon] || ''}</span>
        <span class="wp-wish-group-label">${label}</span>
        <span class="wp-group-count" data-wp-group-count>${count}</span>
        <span class="wp-wish-group-rule" aria-hidden="true"></span>
        <span class="wp-wish-group-chevron" aria-hidden="true">${ICON.caret}</span>
      </button>
      <div class="wp-wish-group-fold" id="wp-wish-group-body-${key}" data-wish-group-body="${key}" data-open="${open ? 'true' : 'false'}" ${open ? '' : 'inert'}>
        <div class="wp-wish-group-fold-inner">${note}${bodyHtml}</div>
      </div>
    </section>`
  }

  function renderWishBody() {
    if (!elWishPanel) return
    const prevBody = elWishPanel.querySelector('.wp-body')
    const prevScroll = ui.wishResetScroll ? 0 : (prevBody ? prevBody.scrollTop : 0)
    ui.wishResetScroll = false
    const queryRaw = ui.wishQuery.trim()
    const query = queryRaw.toLowerCase()
    const matches = (w) => !query || `${w.title} ${w.desc} ${w.submitterName}`.toLowerCase().includes(query)

    const pendingAll = myPendingWishes()
    const pending = pendingAll.filter(matches)
    const publicAll = publicWishes()
    const publicMatched = publicAll.filter(matches)
    const votedCount = publicAll.filter((w) => w.voted).length
    const totalVisible = publicAll.length + pendingAll.length

    const pendingNote = `<p class="wp-note">${isAdmin() ? '待审核的愿望只对提交者本人与管理员可见。' : '只对提交者本人与管理员可见。'}审核只做合规检查，不做内容筛选；通过后公开展示为「观察期」。</p>`
    const pendingBody = `${pending.length > 0
      ? `<ul class="wp-wish-list">${pending.map((w) => wishItemHtml(w, { noVote: true })).join('')}</ul>`
      : `<p class="wp-empty">${state.loaded ? '没有匹配的待审愿望。' : '正在加载…'}</p>`}${isAdmin() ? `<button type="button" class="wp-btn wp-btn--small wp-admin-pending-link" data-wp-action="admin-pending">${ICON.sliders}打开审核台</button>` : ''}`
    const pendingSection = (state.loaded && pendingAll.length > 0 && (!query || pending.length > 0))
      ? wishGroupHtml({ key: 'pending', label: isAdmin() ? '待审核' : '我的提交 · 待审核', icon: 'clock', tone: 'pending', count: pending.length, collapsed: ui.wishGroupCollapsed.has('pending'), note: pendingNote, bodyHtml: pendingBody })
      : ''

    const groups = WISH_GROUPS.map((group) => {
      const items = publicMatched.filter((w) => w.status === group.status).sort((a, b) => b.votes.length - a.votes.length || b.createdAt - a.createdAt)
      if (query && items.length === 0) return ''
      const emptyText = !state.loaded ? '正在加载…'
        : group.status === 'observing' ? '暂时没有处于观察期的新愿望。'
          : group.status === 'rejected' ? '暂时没有被暂不采纳的愿望。' : '这一栏暂时是空的。'
      const body = items.length > 0 ? `<ul class="wp-wish-list">${items.map((w) => wishItemHtml(w)).join('')}</ul>` : `<p class="wp-empty">${emptyText}</p>`
      return wishGroupHtml({ key: group.status, label: group.label, icon: group.icon, tone: group.tone, count: items.length, collapsed: ui.wishGroupCollapsed.has(group.status), bodyHtml: body })
    }).join('')

    const noResult = query && publicMatched.length === 0 && pending.length === 0
      ? `<div class="wp-search-empty"><p>没有找到匹配「${esc(queryRaw)}」的愿望。</p><button type="button" class="wp-btn wp-btn--small" data-wp-clear-search>清空搜索</button></div>`
      : ''

    const u = user()
    const remain = u.id ? Math.max(0, state.dayLimit - todaySubmitted()) : 0
    const hint = isGuest()
      ? '登录科研账号后才能提交愿望与投票。'
      : remain > 0
        ? `今天还可以提交 ${remain} 条愿望。${isAdmin() ? '管理员可在审核台处理待审愿望。' : ''}`
        : '今天已提交 3 条愿望，明天再来。'

    elWishPanel.innerHTML = `
      <div class="wp-head wp-head--wish">
        <div class="wp-wish-head-top">
          <span class="wp-head-emblem" aria-hidden="true">${ICON.bulb}</span>
          <div class="wp-head-titles">
            <div class="wp-wish-head-line">
              <h2 class="wp-title" id="wp-wish-title">愿望清单</h2>
              ${isAdmin() ? `<button type="button" class="wp-admin-entry" data-wp-action="admin-open" title="打开愿望管理台">${ICON.sliders}管理台${pendingAll.length > 0 ? `<span class="wp-count-pill">${pendingAll.length}</span>` : ''}</button>` : ''}
            </div>
            <p class="wp-subtitle wp-wish-stats" data-wp-wish-stats>${state.loaded ? `共 ${totalVisible} 项 · 已投 ${votedCount} 项` : '正在加载…'}</p>
          </div>
          <div class="wp-head-actions wp-head-actions--wish">
            <button type="button" class="wp-iconbtn" data-wp-toggle-search aria-label="搜索愿望" aria-pressed="${ui.wishSearchOpen ? 'true' : 'false'}" title="搜索愿望">${ICON.search}</button>
            <button type="button" class="wp-iconbtn wp-pin-icon" data-wp-toggle-pin data-pinned="${ui.wishPinned ? 'true' : 'false'}" aria-pressed="${ui.wishPinned ? 'true' : 'false'}" aria-label="${ui.wishPinned ? '取消钉住' : '钉住面板'}" title="${ui.wishPinned ? '已钉住，点击取消' : '钉住面板（常驻）'}">${ICON.pin}</button>
            <button type="button" class="wp-iconbtn wp-close-mobile" data-wp-close-wish aria-label="关闭愿望清单" title="关闭">${ICON.x}</button>
          </div>
        </div>
        ${ui.wishSearchOpen ? `<div class="wp-search-row"><span class="wp-search-ico" aria-hidden="true">${ICON.search}</span><input class="wp-search-input" id="wp-wish-search" type="search" placeholder="搜索愿望名或说明…" autocomplete="off" value="${esc(ui.wishQuery)}" aria-label="搜索愿望"><button type="button" class="wp-search-clear" data-wp-clear-search aria-label="清空搜索" ${ui.wishQuery ? '' : 'hidden'}>${ICON.x}</button></div>` : ''}
      </div>
      <div class="wp-body wp-body--wish">
        ${pendingSection}
        ${noResult || groups}
      </div>
      <div class="wp-foot wp-foot--wish">
        <button type="button" class="wp-btn-primary wp-btn-primary--wish" data-wp-action="open-submit">${ICON.plus}<span>提交愿望</span></button>
        <p class="wp-hint">${hint}</p>
      </div>`
    const nextBody = elWishPanel.querySelector('.wp-body')
    if (nextBody) nextBody.scrollTop = prevScroll
    if (ui.wishFocusSearch && ui.wishSearchOpen) {
      const si = elWishPanel.querySelector('#wp-wish-search')
      if (si) {
        try { si.focus({ preventScroll: true }); const n = si.value.length; si.setSelectionRange(n, n) } catch (e) { /* 忽略 */ }
      }
    }
    ui.wishFocusSearch = false
  }

  // —— 渲染：弹窗 —————————————————————————————————————————
  function submitModalHtml() {
    const u = user()
    const remain = u.id ? Math.max(0, state.dayLimit - todaySubmitted()) : 0
    const limitReached = remain <= 0
    const titleLen = charLen(ui.submitDraft.title)
    const descLen = charLen(ui.submitDraft.desc)
    return `
      <div class="wp-overlay" data-wp-overlay>
        <div class="wp-modal" role="dialog" aria-modal="true" aria-labelledby="wp-submit-title">
          <div class="wp-modal-head">
            <div class="wp-head-titles">
              <h2 class="wp-title" id="wp-submit-title">提交愿望</h2>
              <p class="wp-subtitle">写清楚想要什么、解决什么问题，一句话就够。</p>
            </div>
            <div class="wp-head-actions"><button type="button" class="wp-iconbtn" data-wp-close-modal aria-label="关闭">${ICON.x}</button></div>
          </div>
          <div class="wp-modal-body">
            <div class="wp-field">
              <label class="wp-label" for="wp-submit-name">愿望名<small><span data-wp-counter="title">${titleLen}</span>/40</small></label>
              <input class="wp-input" id="wp-submit-name" data-wp-submit-field="title" type="text" maxlength="40" autocomplete="off" placeholder="例如：帖子支持导出为 Markdown" value="${esc(ui.submitDraft.title)}">
            </div>
            <div class="wp-field">
              <label class="wp-label" for="wp-submit-desc">一句话说明<small><span data-wp-counter="desc">${descLen}</span>/80</small></label>
              <textarea class="wp-textarea" id="wp-submit-desc" data-wp-submit-field="desc" maxlength="80" placeholder="它是什么、用起来比现在方便在哪">${esc(ui.submitDraft.desc)}</textarea>
            </div>
            <p class="wp-note">提交后进入合规审核，仅提交者本人与管理员可见。审核只做合规检查，不做内容筛选；通过后公开展示为「观察期」，再由官方决定是否采纳并进入开发进度。</p>
            <p class="wp-note ${limitReached ? '' : 'wp-note--quiet'}" data-wp-limit-note>${limitReached ? '今天已提交 3 条愿望，明天再来。' : `每人每天最多提交 ${state.dayLimit} 条愿望 · 今天已提交 ${state.dayLimit - remain} 条，还可以提交 ${remain} 条。`}</p>
            <p class="wp-error" data-wp-submit-error ${ui.submitError ? '' : 'hidden'}>${esc(ui.submitError)}</p>
          </div>
          <div class="wp-modal-foot">
            <button type="button" class="wp-btn" data-wp-close-modal>取消</button>
            <button type="button" class="wp-btn wp-btn--primary" data-wp-action="submit-wish" ${limitReached ? 'disabled' : ''}>提交愿望</button>
          </div>
        </div>
      </div>`
  }

  function adminPendingHtml() {
    const pending = pendingWishes().sort((a, b) => a.createdAt - b.createdAt)
    if (pending.length === 0) return `<p class="wp-empty">现在没有待审核的愿望。</p>`
    return `<p class="wp-note">审核只做合规检查，不做内容筛选。通过后公开展示为「新提交（观察期）」；拒绝时请写明理由，条目会保留在「暂不采纳」并展示理由，不会悄悄删除。拒绝对提交者与管理员之外的访客不可见。</p>
      <div class="wp-admin-list">${pending.map((w) => {
        const reason = ui.rejectReasons[w.id] ?? ''
        return `<div class="wp-admin-row" data-admin-pending-row="${esc(w.id)}">
          <div class="wp-admin-row-top"><div class="wp-admin-row-title">${esc(w.title)}</div><span class="wp-chip wp-chip--pending">待审核</span></div>
          <p class="wp-admin-row-meta">${esc(w.submitterName)} 提交于 ${fmtDay(w.createdAt)}</p>
          <p class="wp-admin-row-desc">${esc(w.desc)}</p>
          <div class="wp-admin-row-controls">
            <button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-admin-approve="${esc(w.id)}">通过 · 公开展示为观察期</button>
          </div>
          <div class="wp-admin-row-controls">
            <input class="wp-input" type="text" maxlength="120" placeholder="拒绝理由（必填），会展示在「暂不采纳」条目下" data-admin-reject-reason="${esc(w.id)}" value="${esc(reason)}" aria-label="拒绝理由：${esc(w.title)}">
            <button type="button" class="wp-btn wp-btn--danger wp-btn--small" data-admin-reject="${esc(w.id)}">拒绝</button>
          </div>
        </div>`
      }).join('')}</div>`
  }

  function adminWishesHtml() {
    const wishes = state.wishes.filter((w) => w.status !== 'pending').sort((a, b) => {
      const am = isMerged(a) ? 1 : 0
      const bm = isMerged(b) ? 1 : 0
      if (am !== bm) return am - bm
      return b.createdAt - a.createdAt
    })
    if (wishes.length === 0) return `<p class="wp-empty">还没有愿望。</p>`
    const options = (current) => WISH_GROUPS.map((g) => `<option value="${g.status}" ${current === g.status ? 'selected' : ''}>${g.label}</option>`).join('')
    return `<p class="wp-note">调整愿望状态会自动维护它的开发进度项：已采纳 → 计划开发、开发中 → 正在开发、已上线 → 已完成；改为观察期或暂不采纳会移除对应进度项。重复愿望可合并到另一条（合并后不再公开展示，票数不转移）。</p>
      <div class="wp-admin-list">${wishes.map((w) => {
        const merged = isMerged(w)
        const target = merged ? findWish(w.mergedInto) : null
        const linked = linkedProgress(w.id)
        const rejectMode = w.status === 'rejected'
        const mergeOpen = ui.mergeFor === w.id
        const others = state.wishes.filter((o) => o.id !== w.id && !isMerged(o) && o.status !== 'pending')
        return `<div class="wp-admin-row" data-admin-wish-row="${esc(w.id)}" data-merged="${merged ? 'true' : 'false'}">
          <div class="wp-admin-row-top">
            <div class="wp-admin-row-title">${esc(w.title)}</div>
            <span class="wp-chip ${w.status === 'shipped' ? 'wp-chip--ok' : w.status === 'rejected' ? 'wp-chip--plain' : w.status === 'in_progress' ? 'wp-chip--go' : 'wp-chip--pending'}">${merged ? '已合并' : WISH_STATUS_LABEL[w.status]}</span>
          </div>
          <p class="wp-admin-row-meta">${esc(w.submitterName)} · ${w.votes.length} 票 · ${linked ? `关联进度项：${esc(linked.title)}` : '未关联进度项'}</p>
          <p class="wp-admin-row-desc">${esc(w.desc)}</p>
          ${merged ? `<p class="wp-merged-note">已合并至「${esc(target?.title || '')}」。该条目不再出现在公开清单中。</p>
            <div class="wp-admin-row-controls"><button type="button" class="wp-btn wp-btn--small" data-admin-unmerge="${esc(w.id)}">取消合并</button></div>`
            : `<div class="wp-admin-row-controls">
              <select class="wp-select" data-admin-status="${esc(w.id)}" aria-label="愿望状态：${esc(w.title)}">${options(w.status)}</select>
              <input class="wp-input" type="text" maxlength="120" placeholder="暂不采纳时必填理由" data-admin-wish-reason="${esc(w.id)}" value="${esc(w.reason || '')}" aria-label="未采纳理由：${esc(w.title)}" ${rejectMode ? '' : 'hidden'}>
              <button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-admin-save-wish="${esc(w.id)}">保存</button>
              ${w.status !== 'rejected' && w.status !== 'observing' && !linked ? `<button type="button" class="wp-btn wp-btn--small" data-admin-gen-progress="${esc(w.id)}">生成进度项</button>` : ''}
              <button type="button" class="wp-btn wp-btn--small" data-admin-merge-open="${esc(w.id)}" ${others.length === 0 ? 'disabled' : ''}>合并到…</button>
            </div>
            ${mergeOpen && others.length > 0 ? `<div class="wp-admin-row-controls">
              <select class="wp-select" data-admin-merge-target="${esc(w.id)}" aria-label="合并目标">${others.map((o) => `<option value="${esc(o.id)}">${esc(o.title)}</option>`).join('')}</select>
              <button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-admin-merge-confirm="${esc(w.id)}">确认合并</button>
              <button type="button" class="wp-btn wp-btn--small" data-admin-merge-cancel>取消</button>
            </div>` : ''}`
          }
        </div>`
      }).join('')}</div>`
  }

  function adminProgressHtml() {
    const order = { done: 0, in_progress: 1, planned: 2, unscheduled: 3 }
    const top = topProgress()
    const shortTitle = (t, n = 20) => (t.length > n ? `${t.slice(0, n)}…` : t)
    const parents = top.map((p) => `<option value="${esc(p.id)}" ${ui.newProgress.parentId === p.id ? 'selected' : ''}>${esc(shortTitle(p.title))}</option>`).join('')
    const parentOptions = (currentParent, itemId) => `<option value="">顶级（无父项）</option>` + top.filter((t) => t.id !== itemId).map((t) => `<option value="${esc(t.id)}" ${currentParent === t.id ? 'selected' : ''}>${esc(shortTitle(t.title))}</option>`).join('')

    const rowHtml = (p, depth) => {
      const wish = p.wishId ? findWish(p.wishId) : null
      const kids = progressChildren(p.id)
      const parent = p.parentId ? findProgress(p.parentId) : null
      const leaf = kids.length === 0
      const chip = wish ? `来自愿望：${esc(wish.title)}`
        : kids.length > 0 ? `大类 · ${kids.length} 个子项`
          : parent ? `子项 · 父项：${esc(shortTitle(parent.title, 14))}` : '官方自定项'
      return `<div class="wp-admin-row ${depth ? 'wp-admin-row--child' : ''}" data-admin-progress-row="${esc(p.id)}" data-depth="${depth}">
          <div class="wp-admin-row-top"><div class="wp-admin-row-title">${depth ? '<span class="wp-tree-indent-mark" aria-hidden="true"></span>' : ''}${esc(p.title)}</div><span class="wp-chip ${p.wishId ? 'wp-chip--go' : kids.length ? 'wp-chip--pending' : 'wp-chip--plain'}">${chip}</span></div>
          <div class="wp-admin-row-controls">
            <input class="wp-input" type="text" maxlength="160" value="${esc(p.title)}" data-admin-prog-title="${esc(p.id)}" aria-label="进度标题">
            <select class="wp-select" data-admin-prog-status="${esc(p.id)}" aria-label="进度状态">${PROGRESS_GROUPS.map((g) => `<option value="${g.status}" ${p.status === g.status ? 'selected' : ''}>${g.label}</option>`).join('')}</select>
          </div>
          <div class="wp-admin-row-controls">
            <input class="wp-input" type="text" maxlength="120" value="${esc(p.note)}" placeholder="一句话说明（可选）" data-admin-prog-note="${esc(p.id)}" aria-label="进度说明">
          </div>
          <div class="wp-admin-row-controls">
            ${leaf ? `<select class="wp-select" data-admin-prog-parent="${esc(p.id)}" aria-label="父项">${parentOptions(p.parentId || '', p.id)}</select>` : `<span class="wp-merged-note">父项（含子项，保持顶级）</span>`}
            <button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-admin-save-progress="${esc(p.id)}">保存</button>
            ${!p.parentId ? `<button type="button" class="wp-btn wp-btn--small" data-admin-add-child="${esc(p.id)}">＋ 子项</button>` : ''}
            <button type="button" class="wp-btn wp-btn--danger wp-btn--small" data-admin-delete-progress="${esc(p.id)}">删除</button>
          </div>
        </div>`
    }
    const rows = [...top].sort((a, b) => order[a.status] - order[b.status])
      .flatMap((p) => [rowHtml(p, 0), ...progressChildren(p.id).map((c) => rowHtml(c, 1))]).join('')

    return `<div class="wp-admin-form">
        <p class="wp-admin-section-title">新增进度条目（官方计划 / 大类或子项）</p>
        <div class="wp-form-row">
          <div class="wp-field"><label class="wp-label" for="wp-new-prog-title">标题</label><input class="wp-input" id="wp-new-prog-title" data-wp-new-progress="title" type="text" maxlength="60" placeholder="例如：输入框UI美化" value="${esc(ui.newProgress.title)}"></div>
          <div class="wp-field"><label class="wp-label" for="wp-new-prog-status">状态</label><select class="wp-select" id="wp-new-prog-status" data-wp-new-progress="status">${PROGRESS_GROUPS.map((g) => `<option value="${g.status}" ${ui.newProgress.status === g.status ? 'selected' : ''}>${g.label}</option>`).join('')}</select></div>
        </div>
        <div class="wp-form-row">
          <div class="wp-field"><label class="wp-label" for="wp-new-prog-parent">父项<small>可选；选了就作为该大类的子项</small></label><select class="wp-select" id="wp-new-prog-parent" data-wp-new-progress="parentId"><option value="">顶级（无父项）</option>${parents}</select></div>
          <div class="wp-field"><label class="wp-label" for="wp-new-prog-note">一句话说明<small>可选</small></label><input class="wp-input" id="wp-new-prog-note" data-wp-new-progress="note" type="text" maxlength="100" placeholder="做的是什么、解决什么问题" value="${esc(ui.newProgress.note)}"></div>
        </div>
        <button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-admin-add-progress>${ICON.plus}添加进度条目</button>
      </div>
      <p class="wp-note">这里手动添加的是官方自定项；由愿望着生成的条目在「愿望管理」里随愿望状态自动维护。在「父项」里选一个大类可建为子项（也可点大类行的「＋ 子项」预选）；子项可改回顶级；删除大类会连同它的子项一起删除。</p>
      <div class="wp-admin-list">${rows}</div>`
  }

  function adminModalHtml(tab) {
    const pendingCount = pendingWishes().length
    const tabs = [
      { key: 'pending', label: '待审核', count: pendingCount },
      { key: 'wishes', label: '愿望管理', count: null },
      { key: 'progress', label: '开发进度条目', count: state.progress.length },
    ]
    const body = tab === 'wishes' ? adminWishesHtml() : tab === 'progress' ? adminProgressHtml() : adminPendingHtml()
    return `<div class="wp-overlay" data-wp-overlay>
      <div class="wp-modal wp-modal--wide" role="dialog" aria-modal="true" aria-labelledby="wp-admin-title">
        <div class="wp-modal-head">
          <div class="wp-head-titles">
            <h2 class="wp-title" id="wp-admin-title">愿望管理台</h2>
            <p class="wp-subtitle">审核待审愿望、调整状态与合并重复、维护开发进度条目。</p>
          </div>
          <div class="wp-head-actions"><button type="button" class="wp-iconbtn" data-wp-close-modal aria-label="关闭">${ICON.x}</button></div>
        </div>
        <div class="wp-tabs" role="tablist" aria-label="管理台分区">
          ${tabs.map((t) => `<button type="button" class="wp-tab" role="tab" aria-selected="${tab === t.key ? 'true' : 'false'}" data-admin-tab="${t.key}">${t.label}${t.count !== null ? `<span class="wp-count-pill">${t.count}</span>` : ''}</button>`).join('')}
        </div>
        <div class="wp-modal-body">${body}</div>
        <div class="wp-modal-foot"><span class="wp-foot-note">只处理愿望与开发进度，不涉及帖子。</span><button type="button" class="wp-btn" data-wp-close-modal>关闭</button></div>
      </div>
    </div>`
  }

  function renderModal() {
    if (!elModalHost) return
    if (ui.modal === null) { elModalHost.innerHTML = ''; return }
    const prevBody = elModalHost.querySelector('.wp-modal-body')
    const prevScroll = ui.resetModalScroll ? 0 : (prevBody ? prevBody.scrollTop : 0)
    ui.resetModalScroll = false
    const active = document.activeElement
    const activeId = active && elModalHost.contains(active) ? active.id : ''
    if (ui.modal.type === 'submit') elModalHost.innerHTML = submitModalHtml()
    else if (ui.modal.type === 'admin') elModalHost.innerHTML = adminModalHtml(ui.modal.tab)
    const nextBody = elModalHost.querySelector('.wp-modal-body')
    if (nextBody && prevScroll > 0) nextBody.scrollTop = prevScroll
    if (activeId) {
      const again = elModalHost.querySelector(`#${CSS.escape(activeId)}`)
      if (again) { try { again.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
    } else if (prevBody === null) {
      const auto = elModalHost.querySelector('#wp-submit-name') || elModalHost.querySelector('.wp-modal input, .wp-modal textarea, .wp-modal button')
      if (auto) { try { auto.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
    }
  }
  function openModal(modal) {
    ui.modalOpener = document.activeElement
    ui.modal = modal
    renderModal()
    document.documentElement.classList.add('wp-modal-open')
  }
  function closeModal() {
    ui.modal = null
    ui.submitError = ''
    renderModal()
    document.documentElement.classList.remove('wp-modal-open')
    if (ui.modalOpener && typeof ui.modalOpener.focus === 'function') { try { ui.modalOpener.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
    ui.modalOpener = null
  }

  function applyPanels() {
    if (!elWishPanel) return
    const mobile = MOBILE_MQ.matches
    elWishPanel.dataset.open = ui.wishOpen ? 'true' : 'false'
    elWishPanel.setAttribute('aria-hidden', ui.wishOpen ? 'false' : 'true')
    elWishPanel.inert = !ui.wishOpen
    elWishTab.setAttribute('aria-expanded', ui.wishOpen ? 'true' : 'false')
    elProgressPanel.dataset.open = ui.progressOpen ? 'true' : 'false'
    elProgressPanel.setAttribute('aria-hidden', ui.progressOpen ? 'false' : 'true')
    elProgressPanel.inert = !ui.progressOpen
    elProgressTab.setAttribute('aria-expanded', ui.progressOpen ? 'true' : 'false')
    const scrimOn = mobile && (ui.wishOpen || ui.progressOpen)
    elScrim.hidden = !scrimOn
    root.dataset.wpSheet = scrimOn ? 'true' : 'false'
    const pin = elWishPanel.querySelector('[data-wp-toggle-pin]')
    if (pin) {
      pin.dataset.pinned = ui.wishPinned ? 'true' : 'false'
      pin.setAttribute('aria-pressed', ui.wishPinned ? 'true' : 'false')
      pin.setAttribute('aria-label', ui.wishPinned ? '取消钉住' : '钉住面板')
      pin.title = ui.wishPinned ? '已钉住，点击取消' : '钉住面板（常驻）'
    }
  }

  function renderAll() {
    renderProgressBody()
    renderWishBody()
    applyPanels()
    renderModal()
  }

  // —— 交互动作 ————————————————————————————————————————————
  function openSubmitModal() {
    if (isGuest()) { toast('登录科研账号后才能提交愿望'); return }
    if (todaySubmitted() >= state.dayLimit) { toast('今天已提交 3 条愿望，明天再来。'); return }
    ui.submitDraft = { title: '', desc: '' }
    ui.submitError = ''
    hideToast()
    openModal({ type: 'submit' })
  }

  async function submitWish() {
    if (ui.busy) return
    const title = ui.submitDraft.title.trim().replace(/\s+/g, ' ')
    const desc = ui.submitDraft.desc.trim().replace(/\s+/g, ' ')
    if (charLen(title) < 2) { ui.submitError = '请填写愿望名（至少 2 个字）。'; renderModal(); return }
    if (charLen(title) > 40) { ui.submitError = '愿望名最多 40 个字。'; renderModal(); return }
    if (charLen(desc) < 4) { ui.submitError = '请用一句话说明这个愿望（至少 4 个字）。'; renderModal(); return }
    if (charLen(desc) > 80) { ui.submitError = '一句话说明最多 80 个字。'; renderModal(); return }
    ui.busy = true
    try {
      const res = await api('POST', '/wishes', { title, description: desc })
      ui.busy = false
      ui.submitError = ''
      ui.modal = null
      document.documentElement.classList.remove('wp-modal-open')
      if (!MOBILE_MQ.matches) { ui.wishOpen = true; ui.wishPinned = true }
      if (res && res.meta && res.meta.today_count != null) state.todayCount = Number(res.meta.today_count) || state.todayCount
      await refreshState()
      renderAll()
      toast('已提交，等待管理员审核；通过后会公开展示为「观察期」。', 2600)
    } catch (e) {
      ui.busy = false
      if (e && e.code === 'DAILY_LIMIT' && e.status === 422) {
        state.todayCount = state.dayLimit
        ui.submitError = e.message
        renderModal()
        renderWishBody(); applyPanels()
      } else if (e && e.status === 401) {
        ui.submitError = e.message || '请先登录科研账号。'
        renderModal()
      } else {
        ui.submitError = (e && e.message) || '提交失败，请稍后重试。'
        renderModal()
      }
    }
  }

  async function toggleVote(wishId) {
    if (isGuest()) { toast('登录科研账号后才能投票'); return }
    const w = findWish(wishId)
    if (!w || !isPublicWish(w) || ui.busy) return
    ui.busy = true
    try {
      const res = await api(w.voted ? 'DELETE' : 'POST', `/wishes/${encodeURIComponent(wishId)}/vote`)
      ui.busy = false
      w.votes = Array.from({ length: Number(res.votes) || 0 }, () => null)
      w.voted = Boolean(res.voted)
      renderWishBody(); applyPanels()
    } catch (e) {
      ui.busy = false
      toast((e && e.message) || '投票失败，请稍后重试。')
      if (e && (e.status === 404 || e.status === 401)) refreshAll()
    }
  }

  async function openAdmin(tab = 'pending') {
    if (!isAdmin()) return
    ui.rejectReasons = {}
    ui.mergeFor = null
    ui.modalOpener = document.activeElement
    ui.modal = { type: 'admin', tab }
    document.documentElement.classList.add('wp-modal-open')
    try { await refreshState() } catch (e) { toast((e && e.message) || '加载管理台失败'); }
    renderAll()
  }

  async function afterAdminWrite(successMessage) {
    try { await refreshState() } catch (e) { toast((e && e.message) || '刷新失败，请刷新页面。'); return }
    renderAll()
    if (successMessage) toast(successMessage)
  }

  async function adminApprove(wishId) {
    if (ui.busy) return
    ui.busy = true
    try {
      await api('POST', `/admin/wishes/${encodeURIComponent(wishId)}/approve`)
      ui.busy = false
      await afterAdminWrite('已通过，公开展示为「观察期」。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '操作失败') }
  }
  async function adminReject(wishId) {
    if (ui.busy) return
    const row = elModalHost.querySelector(`[data-admin-pending-row="${wishId}"]`)
    const input = row ? row.querySelector(`[data-admin-reject-reason="${wishId}"]`) : null
    const reason = (input ? input.value : (ui.rejectReasons[wishId] || '')).trim()
    if (!reason) { toast('拒绝时必须写明理由'); return }
    ui.busy = true
    try {
      await api('POST', `/admin/wishes/${encodeURIComponent(wishId)}/reject`, { reason })
      ui.busy = false
      delete ui.rejectReasons[wishId]
      await afterAdminWrite('已拒绝，条目保留在「暂不采纳」并展示理由。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '操作失败') }
  }
  async function adminSaveWish(wishId) {
    if (ui.busy) return
    const row = elModalHost.querySelector(`[data-admin-wish-row="${wishId}"]`)
    if (!row) return
    const status = row.querySelector(`[data-admin-status="${wishId}"]`).value
    const reasonInput = row.querySelector(`[data-admin-wish-reason="${wishId}"]`)
    const reason = reasonInput ? reasonInput.value.trim() : ''
    if (status === 'rejected' && !reason) { toast('拒绝时必须写明理由'); return }
    ui.busy = true
    try {
      const body = { status }
      if (status === 'rejected') body.reject_reason = reason
      await api('PATCH', `/admin/wishes/${encodeURIComponent(wishId)}`, body)
      ui.busy = false
      await afterAdminWrite('已保存愿望状态。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '操作失败') }
  }
  async function adminGenerateProgress(wishId) {
    if (ui.busy) return
    const w = findWish(wishId)
    if (!w) return
    ui.busy = true
    try {
      await api('PATCH', `/admin/wishes/${encodeURIComponent(wishId)}`, { status: w.status })
      ui.busy = false
      await afterAdminWrite('已生成/同步关联的进度项。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '操作失败') }
  }
  async function adminMergeConfirm(sourceId) {
    if (ui.busy) return
    const row = elModalHost.querySelector(`[data-admin-wish-row="${sourceId}"]`)
    const select = row ? row.querySelector(`[data-admin-merge-target="${sourceId}"]`) : null
    const into = select ? Number(select.value) : 0
    if (!into) { toast('请选择要合并到的愿望'); return }
    ui.busy = true
    try {
      await api('POST', `/admin/wishes/${encodeURIComponent(sourceId)}/merge`, { into_id: into })
      ui.busy = false
      ui.mergeFor = null
      await afterAdminWrite('已合并重复愿望；来源条目不再公开展示。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '合并失败') }
  }
  async function adminUnmerge(wishId) {
    if (ui.busy) return
    ui.busy = true
    try {
      await api('DELETE', `/admin/wishes/${encodeURIComponent(wishId)}/merge`)
      ui.busy = false
      await afterAdminWrite('已取消合并，愿望恢复公开展示。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '操作失败') }
  }
  async function adminAddProgress() {
    if (ui.busy) return
    const title = ui.newProgress.title.trim().replace(/\s+/g, ' ')
    const note = ui.newProgress.note.trim().replace(/\s+/g, ' ')
    if (charLen(title) < 2) { toast('请填写进度条目标题（至少 2 个字）'); return }
    if (charLen(title) > 60) { toast('标题最多 60 个字'); return }
    const parentId = ui.newProgress.parentId ? Number(ui.newProgress.parentId) : null
    ui.busy = true
    try {
      await api('POST', '/admin/progress', { title, note, status: ui.newProgress.status, parent_id: parentId })
      ui.busy = false
      ui.newProgress = { title: '', note: '', status: 'planned', parentId: '' }
      renderModal()
      await afterAdminWrite(parentId ? '已添加进度子项。' : '已添加进度条目。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '添加失败') }
  }
  async function adminSaveProgress(progressId) {
    if (ui.busy) return
    const row = elModalHost.querySelector(`[data-admin-progress-row="${progressId}"]`)
    if (!row) return
    const title = row.querySelector(`[data-admin-prog-title="${progressId}"]`).value.trim().replace(/\s+/g, ' ')
    const note = row.querySelector(`[data-admin-prog-note="${progressId}"]`).value.trim().replace(/\s+/g, ' ')
    const status = row.querySelector(`[data-admin-prog-status="${progressId}"]`).value
    if (charLen(title) < 2) { toast('标题至少 2 个字'); return }
    const parentSelect = row.querySelector(`[data-admin-prog-parent="${progressId}"]`)
    const body = { title, note, status }
    if (parentSelect) body.parent_id = parentSelect.value ? Number(parentSelect.value) : null
    ui.busy = true
    try {
      await api('PATCH', `/admin/progress/${encodeURIComponent(progressId)}`, body)
      ui.busy = false
      await afterAdminWrite('已保存进度项。')
    } catch (e) { ui.busy = false; toast((e && e.message) || '保存失败') }
  }
  async function adminDeleteProgress(progressId) {
    if (ui.busy) return
    ui.busy = true
    try {
      const res = await api('DELETE', `/admin/progress/${encodeURIComponent(progressId)}`)
      ui.busy = false
      const extra = res && res.deleted > 1 ? `（含 ${res.deleted - 1} 个子项）` : ''
      await afterAdminWrite(`已删除进度项${extra}${res && res.wishes_updated > 0 ? '，关联愿望退回「已采纳（计划中）」' : ''}。`)
    } catch (e) { ui.busy = false; toast((e && e.message) || '删除失败') }
  }

  function openWishFromProgress(wishId) {
    const w = findWish(wishId)
    if (!w || !isPublicWish(w)) return
    ui.wishOpen = true
    ui.wishGroupCollapsed.delete(w.status)
    ui.wishQuery = ''
    if (!MOBILE_MQ.matches) ui.wishPinned = true
    if (MOBILE_MQ.matches) ui.progressOpen = false
    renderWishBody()
    applyPanels()
    requestAnimationFrame(() => {
      const target = elWishPanel.querySelector(`[data-wish-id="${wishId}"]`)
      if (target) {
        try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }) } catch (e) { /* 忽略 */ }
        target.dataset.flash = 'true'
        setTimeout(() => { target.dataset.flash = 'false' }, 1600)
      }
    })
  }

  // —— 悬停 / 钉住逻辑（桌面悬浮；手机点按） ——————————————————
  let hoverTimer = null
  function clearHoverTimer() { if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null } }
  function scheduleWishClose() {
    if (MOBILE_MQ.matches) return
    clearHoverTimer()
    hoverTimer = setTimeout(() => {
      if (ui.wishPinned) return
      ui.wishOpen = false
      applyPanels()
    }, 260)
  }

  function attachEvents() {
    elWishTab.addEventListener('mouseenter', () => {
      if (MOBILE_MQ.matches) return
      clearHoverTimer()
      if (!ui.wishOpen) { ui.wishOpen = true; applyPanels() }
    })
    elWishTab.addEventListener('mouseleave', () => { if (!MOBILE_MQ.matches) scheduleWishClose() })
    elWishPanel.addEventListener('mouseenter', () => clearHoverTimer())
    elWishPanel.addEventListener('mouseleave', () => { if (!MOBILE_MQ.matches) scheduleWishClose() })
    elWishTab.addEventListener('click', () => {
      clearHoverTimer()
      if (MOBILE_MQ.matches) {
        ui.wishOpen = !ui.wishOpen
        if (!ui.wishOpen) ui.wishPinned = false
      } else if (ui.wishOpen && ui.wishPinned) {
        ui.wishOpen = false; ui.wishPinned = false
      } else {
        ui.wishOpen = true; ui.wishPinned = true
      }
      applyPanels()
      if (ui.wishOpen) renderWishBody()
    })
    elProgressTab.addEventListener('mouseenter', () => {
      if (MOBILE_MQ.matches) return
      if (!ui.progressOpen) { ui.progressOpen = true; applyPanels() }
    })
    elProgressTab.addEventListener('click', () => {
      ui.progressOpen = !ui.progressOpen
      applyPanels()
      if (ui.progressOpen) renderProgressBody()
    })
    elScrim.addEventListener('click', () => {
      ui.wishOpen = false; ui.wishPinned = false; ui.progressOpen = false
      applyPanels()
    })
    elWishPanel.addEventListener('click', (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('button, a, input, textarea, select, label')) return
      if (MOBILE_MQ.matches) return
      if (target.closest('[data-wp-open-wish]')) return
      ui.wishPinned = !ui.wishPinned
      applyPanels()
    })

    root.addEventListener('click', (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      // 进度树：展开 / 收起大类
      const progressToggle = target.closest('[data-progress-toggle]')
      if (progressToggle) {
        const nodeId = progressToggle.dataset.progressToggle
        if (ui.progressCollapsed.has(nodeId)) ui.progressCollapsed.delete(nodeId)
        else ui.progressCollapsed.add(nodeId)
        renderProgressBody(); applyPanels()
        const again = elProgressPanel.querySelector(`[data-progress-toggle="${nodeId}"]`)
        if (again) { try { again.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
        return
      }
      // 愿望清单：搜索 / 清空 / 分组折叠
      if (target.closest('[data-wp-toggle-search]')) {
        ui.wishSearchOpen = !ui.wishSearchOpen
        if (!ui.wishSearchOpen) ui.wishQuery = ''
        ui.wishFocusSearch = ui.wishSearchOpen
        ui.wishResetScroll = true
        renderWishBody(); applyPanels()
        return
      }
      if (target.closest('[data-wp-clear-search]')) {
        ui.wishQuery = ''
        ui.wishFocusSearch = ui.wishSearchOpen
        ui.wishResetScroll = true
        renderWishBody(); applyPanels()
        return
      }
      const wishGroupToggle = target.closest('[data-wish-group-toggle]')
      if (wishGroupToggle) {
        const groupKey = wishGroupToggle.dataset.wishGroupToggle
        if (ui.wishGroupCollapsed.has(groupKey)) ui.wishGroupCollapsed.delete(groupKey)
        else ui.wishGroupCollapsed.add(groupKey)
        renderWishBody(); applyPanels()
        const again = elWishPanel.querySelector(`[data-wish-group-toggle="${groupKey}"]`)
        if (again) { try { again.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
        return
      }
      const descToggle = target.closest('[data-wish-desc-toggle]')
      if (descToggle) {
        const wishId = descToggle.dataset.wishDescToggle
        if (ui.expandedWishes.has(wishId)) ui.expandedWishes.delete(wishId)
        else ui.expandedWishes.add(wishId)
        renderWishBody(); applyPanels()
        const again = elWishPanel.querySelector(`[data-wish-desc-toggle="${wishId}"]`)
        if (again) { try { again.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
        return
      }
      const progressGroupToggle = target.closest('[data-progress-group-toggle]')
      if (progressGroupToggle) {
        const gKey = progressGroupToggle.dataset.progressGroupToggle
        if (ui.progressGroupCollapsed.has(gKey)) ui.progressGroupCollapsed.delete(gKey)
        else ui.progressGroupCollapsed.add(gKey)
        renderProgressBody(); applyPanels()
        const again = elProgressPanel.querySelector(`[data-progress-group-toggle="${gKey}"]`)
        if (again) { try { again.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
        return
      }
      // 面板控制
      if (target.closest('[data-wp-collapse-progress]')) { ui.progressOpen = false; applyPanels(); return }
      if (target.closest('[data-wp-close-wish]')) { ui.wishOpen = false; ui.wishPinned = false; applyPanels(); return }
      if (target.closest('[data-wp-toggle-pin]')) {
        ui.wishPinned = !ui.wishPinned
        if (ui.wishPinned) ui.wishOpen = true
        applyPanels()
        return
      }
      const openWish = target.closest('[data-wp-open-wish]')
      if (openWish) { openWishFromProgress(openWish.dataset.wpOpenWish); return }
      const voteBtn = target.closest('[data-wp-vote]')
      if (voteBtn) { toggleVote(voteBtn.dataset.wpVote); return }
      // 弹窗关闭
      const overlay = target.closest('[data-wp-overlay]')
      if (overlay && target === overlay) { closeModal(); return }
      if (target.closest('[data-wp-close-modal]')) { closeModal(); return }
      // 提交愿望
      if (target.closest('[data-wp-action="open-submit"]')) { openSubmitModal(); return }
      if (target.closest('[data-wp-action="submit-wish"]')) { submitWish(); return }
      // 管理员入口
      if (target.closest('[data-wp-action="admin-open"]')) { openAdmin('pending'); return }
      if (target.closest('[data-wp-action="admin-pending"]')) { openAdmin('pending'); return }
      const adminTab = target.closest('[data-admin-tab]')
      if (adminTab) { ui.modal = { type: 'admin', tab: adminTab.dataset.adminTab }; ui.mergeFor = null; ui.resetModalScroll = true; renderModal(); return }
      const approve = target.closest('[data-admin-approve]')
      if (approve) { adminApprove(approve.dataset.adminApprove); return }
      const reject = target.closest('[data-admin-reject]')
      if (reject) { adminReject(reject.dataset.adminReject); return }
      const saveWish = target.closest('[data-admin-save-wish]')
      if (saveWish) { adminSaveWish(saveWish.dataset.adminSaveWish); return }
      const genProgress = target.closest('[data-admin-gen-progress]')
      if (genProgress) { adminGenerateProgress(genProgress.dataset.adminGenProgress); return }
      const mergeOpen = target.closest('[data-admin-merge-open]')
      if (mergeOpen) { ui.mergeFor = ui.mergeFor === mergeOpen.dataset.adminMergeOpen ? null : mergeOpen.dataset.adminMergeOpen; renderModal(); return }
      const mergeConfirm = target.closest('[data-admin-merge-confirm]')
      if (mergeConfirm) { adminMergeConfirm(mergeConfirm.dataset.adminMergeConfirm); return }
      if (target.closest('[data-admin-merge-cancel]')) { ui.mergeFor = null; renderModal(); return }
      const unmerge = target.closest('[data-admin-unmerge]')
      if (unmerge) { adminUnmerge(unmerge.dataset.adminUnmerge); return }
      const addChild = target.closest('[data-admin-add-child]')
      if (addChild) {
        ui.newProgress.parentId = addChild.dataset.adminAddChild
        renderModal()
        const form = elModalHost.querySelector('.wp-admin-form')
        if (form) form.scrollIntoView({ block: 'start', behavior: 'smooth' })
        const titleInput = elModalHost.querySelector('#wp-new-prog-title')
        if (titleInput) { try { titleInput.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
        return
      }
      if (target.closest('[data-admin-add-progress]')) { adminAddProgress(); return }
      const saveProgress = target.closest('[data-admin-save-progress]')
      if (saveProgress) { adminSaveProgress(saveProgress.dataset.adminSaveProgress); return }
      const deleteProgress = target.closest('[data-admin-delete-progress]')
      if (deleteProgress) { adminDeleteProgress(deleteProgress.dataset.adminDeleteProgress); return }
    })

    root.addEventListener('input', (event) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target.dataset.wpSubmitField) {
        const field = target.dataset.wpSubmitField
        ui.submitDraft[field] = target.value
        const counter = elModalHost.querySelector(`[data-wp-counter="${field}"]`)
        if (counter) counter.textContent = String(charLen(target.value))
        ui.submitError = ''
        const err = elModalHost.querySelector('[data-wp-submit-error]')
        if (err) { err.hidden = true; err.textContent = '' }
        return
      }
      if (target.dataset.adminRejectReason) {
        ui.rejectReasons[target.dataset.adminRejectReason] = target.value
        return
      }
      if (target.id === 'wp-wish-search') {
        ui.wishQuery = target.value
        ui.wishFocusSearch = true
        ui.wishResetScroll = true
        renderWishBody()
        applyPanels()
        return
      }
      if (target.dataset.wpNewProgress) {
        ui.newProgress[target.dataset.wpNewProgress] = target.value
      }
    })
    root.addEventListener('change', (event) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target.dataset.adminStatus) {
        const row = target.closest('[data-admin-wish-row]')
        const reasonInput = row ? row.querySelector(`[data-admin-wish-reason="${target.dataset.adminStatus}"]`) : null
        if (reasonInput) reasonInput.hidden = target.value !== 'rejected'
        return
      }
      if (target.dataset.wpNewProgress === 'status') { ui.newProgress.status = target.value }
      if (target.dataset.wpNewProgress === 'parentId') { ui.newProgress.parentId = target.value }
    })

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      if (ui.modal !== null) { closeModal(); return }
      if (ui.wishSearchOpen) {
        ui.wishSearchOpen = false
        ui.wishQuery = ''
        ui.wishFocusSearch = false
        renderWishBody(); applyPanels()
        return
      }
      if (ui.wishOpen || ui.progressOpen) {
        ui.wishOpen = false; ui.wishPinned = false
        if (MOBILE_MQ.matches) ui.progressOpen = false
        applyPanels()
      }
    })

    const onBreakpoint = () => {
      if (MOBILE_MQ.matches) {
        ui.progressOpen = false
        ui.wishOpen = false
        ui.wishPinned = false
      } else {
        ui.progressOpen = true
      }
      applyPanels()
    }
    if (typeof MOBILE_MQ.addEventListener === 'function') MOBILE_MQ.addEventListener('change', onBreakpoint)
    else if (typeof MOBILE_MQ.addListener === 'function') MOBILE_MQ.addListener(onBreakpoint)
  }

  // —— 启动 ————————————————————————————————————————————————
  function boot() {
    if (!mount()) return
    attachEvents()
    renderAll()
    refreshState().then(() => {
      renderAll()
      try {
        if (!sessionStorage.getItem('werden-wishes-hint-seen')) {
          sessionStorage.setItem('werden-wishes-hint-seen', '1')
          setTimeout(() => {
            if (!ui.wishOpen && !isGuest()) {
              toast(MOBILE_MQ.matches ? '点两侧签条可以展开「愿望清单」与「开发进度」' : '鼠标移到左侧签条展开「愿望清单」；右侧「开发进度」可收起', 3600)
            }
          }, 700)
        }
      } catch (e) { /* sessionStorage 不可用时忽略 */ }
    }).catch((e) => {
      state.loadError = true
      renderAll()
      toast((e && e.message) || '愿望清单加载失败，请刷新页面重试。', 3600)
    })
  }

  // 调试 / 验收钩子（只读）
  window.__werdenWishes = {
    get state() { return state },
    get ui() { return ui },
    refresh: () => refreshAll(),
    api,
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true })
  else boot()
})()
