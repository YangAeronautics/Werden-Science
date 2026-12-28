/* Werden 管理 · 愿望清单与开发进度（/admin/werden 页面脚本，v1.3.0 · W726）
 * 由 src/Wishes/Api/AdminPageController.php 内联到页面；数据走同源 /api/werden/admin/*（Flarum 会话 + X-CSRF-Token）。
 * 仅 Admin 组可访问本页与这些接口（服务端强制 isAdmin()）。
 */
(function () {
  'use strict'

  var cfg = window.__WERDEN_ADMIN__ || { api: '/api/werden', csrf: '', forumUrl: '/', adminUrl: '/admin#/' }
  var appEl = document.getElementById('wp-admin-app')
  var rootEl = document.getElementById('wp-root')
  var toastEl = document.getElementById('wp-toast')
  if (!appEl || !rootEl) return

  var ICON = {
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/></svg>',
  }
  var WISH_GROUPS = [
    { status: 'observing', label: '新提交（观察期）' },
    { status: 'planned', label: '已采纳（计划中）' },
    { status: 'in_progress', label: '开发中' },
    { status: 'shipped', label: '已上线' },
    { status: 'rejected', label: '暂不采纳' },
  ]
  var WISH_LABEL = { observing: '新提交（观察期）', planned: '已采纳（计划中）', in_progress: '开发中', shipped: '已上线', rejected: '暂不采纳', pending: '待审核' }
  var PROGRESS_GROUPS = [
    { status: 'done', label: '已完成' },
    { status: 'in_progress', label: '正在开发' },
    { status: 'planned', label: '计划开发' },
    { status: 'unscheduled', label: '还没排期' },
  ]
  var PROGRESS_ORDER = { done: 0, in_progress: 1, planned: 2, unscheduled: 3 }

  var TAB_KEYS = ['daily', 'pending', 'wishes', 'progress', 'ai']
  function tabFromLocation() {
    try {
      var q = new URLSearchParams(location.search).get('tab')
      if (q && TAB_KEYS.indexOf(q) >= 0) return q
      var h = String(location.hash || '').replace(/^#\/?/, '').split(/[?&/]/)[0]
      if (h.indexOf('tab=') === 0) h = h.slice(4)
      if (h && TAB_KEYS.indexOf(h) >= 0) return h
    } catch (e) { /* 忽略 */ }
    return 'daily'
  }

  var state = { pending: [], wishes: [], progress: [], loaded: false, error: '', forbidden: false, ai: null, aiError: '', aiLoading: false, actorName: '', daily: null, dailyRange: 'today', dailyError: '', dailyLoading: false }
  var ui = { tab: tabFromLocation(), busy: false, aiBusy: false, mergeFor: null, rejectReasons: {}, wishReasons: {}, newProgress: { title: '', note: '', status: 'planned', parentId: '' }, convert: null }
  var csrf = cfg.csrf || ''

  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  var charLen = function (s) { return Array.from(String(s || '')).length }
  var truncateChars = function (s, n) { var a = Array.from(String(s == null ? '' : s)); return a.length > n ? a.slice(0, Math.max(0, n - 1)).join('') + '…' : a.join('') }
  var fmtDay = function (iso) { var d = new Date(iso); if (isNaN(d.getTime())) return ''; return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日' }
  var shortTitle = function (t, n) { t = String(t || ''); n = n || 20; return t.length > n ? t.slice(0, n) + '…' : t }
  var findWish = function (id) { id = String(id); return state.wishes.concat(state.pending).filter(function (w) { return String(w.id) === id })[0] || null }
  var findProgress = function (id) { id = String(id); return state.progress.filter(function (p) { return String(p.id) === id })[0] || null }
  var progressChildren = function (id) { id = String(id); return state.progress.filter(function (p) { return p.parent_id != null && String(p.parent_id) === id }).sort(function (a, b) { return (a.position || 0) - (b.position || 0) || a.id - b.id }) }
  var topProgress = function () { return state.progress.filter(function (p) { return p.parent_id == null }).sort(function (a, b) { return (a.position || 0) - (b.position || 0) || a.id - b.id }) }
  var linkedProgress = function (wishId) { wishId = String(wishId); return state.progress.filter(function (p) { return p.wish_id != null && String(p.wish_id) === wishId })[0] || null }

  var toastTimer = null
  function toast(msg, ms) {
    if (!toastEl) return
    toastEl.textContent = msg
    toastEl.dataset.show = 'true'
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(function () { toastEl.dataset.show = 'false' }, ms || 2400)
  }

  function api(method, path, body) {
    var headers = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (csrf) headers['X-CSRF-Token'] = csrf
    var opts = { method: method, headers: headers, credentials: 'same-origin' }
    if (body !== undefined) opts.body = JSON.stringify(body)
    return fetch(cfg.api + path, opts).then(function (res) {
      var rotated = res.headers.get('X-CSRF-Token')
      if (rotated) csrf = rotated
      return res.json().catch(function () { return null }).then(function (data) {
        if (!res.ok) {
          var err = new Error((data && data.message) || '操作失败，请稍后重试。')
          err.status = res.status
          err.code = data && data.error
          throw err
        }
        return data || {}
      })
    }, function () { throw new Error('网络异常，请稍后重试。') })
  }

  function load() {
    return api('GET', '/admin/state').then(function (data) {
      state.pending = data.pending || []
      state.wishes = data.wishes || []
      state.progress = data.progress || []
      state.actorName = (data.meta && data.meta.actor && data.meta.actor.name) || ''
      state.loaded = true
      state.error = ''
      state.forbidden = false
      render()
    }, function (e) {
      state.loaded = false
      state.forbidden = e.status === 401 || e.status === 403
      state.error = state.forbidden ? '需要管理员（Admin 组）权限才能使用「Werden 管理」。' : (e.message || '加载失败，请稍后重试。')
      render()
    })
  }
  function reload(successMessage) {
    var jobs = [load()]
    if (state.daily || ui.tab === 'daily') jobs.push(loadDaily(state.dailyRange))
    return Promise.all(jobs).then(function () { if (successMessage) toast(successMessage) })
  }

  // ———————————————————————— W738 每日汇总 ————————————————————————
  function syncUrl() {
    try {
      if (!window.history || !history.replaceState) return
      var next = location.pathname + (ui.tab === 'daily' ? '' : '?tab=' + encodeURIComponent(ui.tab))
      if (location.search !== (ui.tab === 'daily' ? '' : '?tab=' + encodeURIComponent(ui.tab)) || location.hash) {
        history.replaceState(null, '', next)
      }
    } catch (e) { /* 忽略 */ }
  }

  function loadDaily(range) {
    range = range || state.dailyRange || 'today'
    state.dailyRange = range
    state.dailyLoading = true
    state.dailyError = ''
    if (ui.tab === 'daily' && (!state.daily || state.daily.range !== range)) render()
    return api('GET', '/admin/daily?range=' + encodeURIComponent(range)).then(function (data) {
      if (state.dailyRange !== range) return
      state.dailyLoading = false
      state.daily = data
      if (ui.tab === 'daily') render()
    }, function (e) {
      if (state.dailyRange !== range) return
      state.dailyLoading = false
      state.dailyError = (e && e.message) || '加载每日汇总失败'
      if (ui.tab === 'daily') render()
    })
  }
  function ensureDaily(force) {
    if (ui.tab !== 'daily') return
    if (state.dailyLoading) return
    if (state.daily && !force && state.daily.range === state.dailyRange && !state.dailyError) return
    loadDaily(state.dailyRange)
  }

  function selectTab(key) {
    if (TAB_KEYS.indexOf(key) < 0) return
    ui.tab = key
    ui.mergeFor = null
    ui.convert = null
    syncUrl()
    if (ui.tab === 'ai') ensureAi(false)
    if (ui.tab === 'daily') ensureDaily(false)
    render()
  }

  function fmtAge(hours) {
    var n = Number(hours || 0)
    if (n >= 72) return (Math.round(n / 24 * 10) / 10) + ' 天'
    return (Math.round(n * 10) / 10) + ' 小时'
  }

  function dailyRemindersHtml(reminders) {
    var list = (reminders || []).filter(function (r) { return r.count > 0 })
    if (list.length === 0) return '<div class="wp-daily-reminders"><span class="wp-daily-reminder wp-daily-reminder--ok">当前没有待处理提醒</span></div>'
    return '<div class="wp-daily-reminders" aria-label="待处理提醒">' + list.map(function (r) {
      var inner = esc(r.label) + ' <b>' + esc(r.count) + '</b>'
      if (r.target === 'pending' || r.target === 'ai' || r.target === 'wishes') {
        return '<button type="button" class="wp-daily-reminder wp-daily-reminder--warn" data-ap-goto-tab="' + esc(r.target) + '">' + inner + '</button>'
      }
      if (r.target === 'url' && r.url) {
        return '<a class="wp-daily-reminder wp-daily-reminder--warn" href="' + esc(r.url) + '" target="_blank" rel="noopener">' + inner + '</a>'
      }
      return '<span class="wp-daily-reminder wp-daily-reminder--warn">' + inner + '</span>'
    }).join('') + '</div>'
  }

  function dailyTrendHtml(trend) {
    var rows = trend || []
    var maxV = 1
    rows.forEach(function (r) {
      maxV = Math.max(maxV, Number(r.new_discussions || 0), Number(r.new_replies || 0), Number(r.new_users || 0))
    })
    var cell = function (v) {
      var n = Number(v || 0)
      var pct = Math.max(0, Math.min(100, Math.round(n / maxV * 100)))
      return '<div class="wp-daily-cell"><span class="wp-daily-cell-num">' + esc(n) + '</span><i class="wp-daily-bar' + (n > 0 ? ' wp-daily-bar--on' : '') + '" style="width:' + pct + '%" aria-hidden="true"></i></div>'
    }
    return '<table class="wp-daily-table wp-daily-trend"><thead><tr><th>日期</th><th>新主题</th><th>新回复</th><th>新用户</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr data-daily-trend="' + esc(r.date) + '"><th scope="row">' + esc(r.label || r.date) + '</th><td>' + cell(r.new_discussions) + '</td><td>' + cell(r.new_replies) + '</td><td>' + cell(r.new_users) + '</td></tr>'
      }).join('') + '</tbody></table>'
  }

  function dailyHtml() {
    var sw = state.dailyError
      ? '<div class="wp-ap-error">' + esc(state.dailyError) + '<button type="button" class="wp-btn wp-btn--small" data-ap-daily-retry>重试</button></div>'
      : ''
    if (!state.daily) {
      return sw + '<p class="wp-ap-loading">正在加载每日汇总…</p>'
    }
    var d = state.daily
    var o = d.overview || {}
    var w = d.window || {}
    var na = d.needs_attention || {}
    var zr = na.zero_reply || {}
    var flags = na.flags || {}
    var pend = na.pending_posts || {}
    var hidden = na.hidden || {}
    var ai = na.ai_review || {}
    var wishes = na.wishes || {}
    var aiSummary = ai.summary || {}
    var aiLabels = ai.labels || {}
    var ranges = [{ key: 'today', label: '今天' }, { key: 'yesterday', label: '昨天' }, { key: '7d', label: '近 7 天' }]
    var rangeBar = '<div class="wp-daily-ranges" role="group" aria-label="时间范围">' + ranges.map(function (r) {
      var on = d.range === r.key
      return '<button type="button" class="wp-btn wp-btn--small wp-daily-range' + (on ? ' wp-btn--primary' : '') + '" data-ap-daily-range="' + r.key + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + r.label + '</button>'
    }).join('') + '</div>'

    var stats = [
      { key: 'new_discussions', label: '新主题', value: o.new_discussions || 0, hint: '不含隐藏主题' },
      { key: 'new_replies', label: '新回复', value: o.new_replies || 0, hint: '仅 comment 类型，不含首帖' },
      { key: 'new_users', label: '新注册用户', value: o.new_users || 0, hint: 'Flarum 用户表 joined_at' },
      { key: 'active_authors', label: '活跃作者', value: o.active_authors || 0, hint: '发帖 + 回帖去重作者' },
    ]
    var statsHtml = '<div class="wp-daily-stats">' + stats.map(function (s) {
      return '<div class="wp-daily-stat" data-daily-stat="' + s.key + '"><span class="wp-daily-stat-label">' + s.label + '</span><b class="wp-daily-stat-num">' + esc(s.value) + '</b><span class="wp-daily-stat-hint">' + s.hint + '</span></div>'
    }).join('') + '</div>'

    var wishLine = '<div class="wp-daily-wishline" data-daily-wishes>' +
      '<span>愿望：</span>' +
      '<button type="button" class="wp-daily-reminder' + ((wishes.pending || 0) > 0 ? ' wp-daily-reminder--warn' : '') + '" data-ap-goto-tab="pending">待审核 <b>' + esc(wishes.pending || 0) + '</b></button>' +
      '<button type="button" class="wp-daily-reminder" data-ap-goto-tab="wishes">观察期 <b>' + esc(wishes.observing || 0) + '</b></button>' +
      '<span class="wp-daily-reminder">计划中 <b>' + esc(wishes.planned || 0) + '</b></span>' +
      '<span class="wp-daily-reminder">开发中 <b>' + esc(wishes.in_progress || 0) + '</b></span>' +
      '<span class="wp-daily-reminder">已上线 <b>' + esc(wishes.shipped || 0) + '</b></span>' +
      '<span class="wp-daily-reminder">暂不采纳 <b>' + esc(wishes.rejected || 0) + '</b></span>' +
      '<span class="wp-daily-reminder">今日新增 <b>' + esc(wishes.created_today || 0) + '</b></span>' +
      '</div>'

    // 新帖清单
    var discList = d.new_discussions || []
    var discHtml = discList.length === 0
      ? '<p class="wp-empty">这个时间范围内没有新主题。</p>'
      : '<div class="wp-daily-list">' + discList.map(function (x) {
        var tags = (x.tags || []).map(function (t) { return '<span class="wp-chip wp-chip--plain wp-daily-tag">' + esc(t) + '</span>' }).join('')
        return '<div class="wp-daily-row" data-daily-discussion="' + esc(x.id) + '">' +
          '<div class="wp-daily-row-main">' +
            '<div class="wp-daily-row-top"><a class="wp-daily-title" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' +
              (x.is_sticky ? '<span class="wp-chip wp-chip--pending">置顶</span>' : '') +
              (x.is_private ? '<span class="wp-chip wp-chip--plain">仅登录可见</span>' : '') +
              tags + '</div>' +
            '<p class="wp-daily-row-meta">' + esc(x.author_name || (x.author && x.author.name) || '') + ' · ' + esc(x.created_at_local || '') + ' · 回复 ' + esc(x.reply_count || 0) + '</p>' +
            (x.excerpt ? '<p class="wp-daily-row-excerpt">' + esc(x.excerpt) + '</p>' : '') +
          '</div>' +
          '<div class="wp-daily-row-actions"><button type="button" class="wp-btn wp-btn--small" data-ap-convert="' + esc(x.id) + '">转为愿望</button></div>' +
        '</div>'
      }).join('') + '</div>'
    if ((d.new_discussions_total || 0) > discList.length) {
      discHtml += '<p class="wp-note">共 ' + esc(d.new_discussions_total) + ' 条，仅列出最新 ' + esc(discList.length) + ' 条。</p>'
    }

    // 新回复摘要
    var replyList = d.new_replies || []
    var replyHtml = replyList.length === 0
      ? '<p class="wp-empty">这个时间范围内没有新回复。</p>'
      : '<div class="wp-daily-list">' + replyList.map(function (r) {
        return '<div class="wp-daily-row" data-daily-reply="' + esc(r.id) + '">' +
          '<div class="wp-daily-row-main">' +
            '<p class="wp-daily-row-meta"><b>' + esc(r.author_name || (r.author && r.author.name) || '') + '</b> 回复了 <a class="wp-daily-title" href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.discussion_title) + '</a> · ' + esc(r.created_at_local || '') + '</p>' +
            (r.excerpt ? '<p class="wp-daily-row-excerpt">' + esc(r.excerpt) + '</p>' : '') +
          '</div>' +
        '</div>'
      }).join('') + '</div>'

    // 各标签动态
    var tagRows = (d.tags || []).map(function (t) {
      var zero = !t.new_discussions && !t.new_replies
      return '<tr class="' + (zero ? 'wp-daily-zero' : '') + '" data-daily-tag="' + esc(t.name) + '"><th scope="row">' + esc(t.name) + '</th><td>' + esc(t.new_discussions || 0) + '</td><td>' + esc(t.new_replies || 0) + '</td></tr>'
    }).join('')
    var tagsHtml = tagRows === ''
      ? '<p class="wp-empty">未检测到标签扩展或暂无标签。</p>'
      : '<table class="wp-daily-table"><thead><tr><th>标签</th><th>新主题</th><th>新回复</th></tr></thead><tbody>' + tagRows + '</tbody></table>'

    // 需要关注：无回复帖
    var zrThreads = zr.threads || []
    var zrHtml = zrThreads.length === 0
      ? '<p class="wp-empty">当前没有无回复帖。</p>'
      : '<div class="wp-daily-list">' + zrThreads.map(function (t) {
        var tTags = (t.tags || []).join('、')
        return '<div class="wp-daily-row' + (t.needs_attention ? ' wp-daily-row--attention' : '') + '" data-daily-zero-reply="' + esc(t.id) + '">' +
          '<div class="wp-daily-row-main">' +
            '<div class="wp-daily-row-top"><a class="wp-daily-title" href="' + esc(t.url) + '" target="_blank" rel="noopener">' + esc(t.title) + '</a>' +
              (t.needs_attention ? '<span class="wp-chip wp-chip--pending">待关注</span>' : '<span class="wp-chip wp-chip--plain">未满 24 小时</span>') +
              (t.is_sticky ? '<span class="wp-chip wp-chip--plain">置顶</span>' : '') + '</div>' +
            '<p class="wp-daily-row-meta">' + esc(t.author_name || '') + ' · ' + esc(fmtAge(t.age_hours)) + '无回复 · ' + (tTags ? esc(tTags) : '无标签') + ' · ' + esc(t.attention_reason || '') + '</p>' +
          '</div>' +
        '</div>'
      }).join('') + '</div>'

    // 举报 / 待审
    var flagsHtml
    if (!flags.available) {
      flagsHtml = '<p class="wp-empty">未启用举报扩展（flarum/flags）或无法读取举报表。</p>'
    } else if ((flags.items || []).length === 0) {
      flagsHtml = '<p class="wp-empty">当前没有未处理举报。</p>'
    } else {
      flagsHtml = '<div class="wp-daily-list">' + flags.items.map(function (f) {
        var why = [f.reason, f.reason_detail].filter(function (x) { return x }).join('：')
        return '<div class="wp-daily-row" data-daily-flag="' + esc(f.id) + '"><div class="wp-daily-row-main">' +
          '<div class="wp-daily-row-top"><a class="wp-daily-title" href="' + esc(f.url || '/flags') + '" target="_blank" rel="noopener">' + esc(f.discussion_title || ('帖子 #' + f.post_id)) + '</a><span class="wp-chip wp-chip--pending">举报</span></div>' +
          '<p class="wp-daily-row-meta">' + esc(f.flagger || '') + ' · ' + esc(f.created_at_local || '') + (why ? ' · ' + esc(why) : '') + '</p>' +
          '</div></div>'
      }).join('') + '</div>'
    }
    var pendHtml
    if (!pend.available) {
      pendHtml = '<p class="wp-empty">未启用待审扩展（flarum/approval）或无法读取待审字段。</p>'
    } else if ((pend.posts || []).length === 0 && (pend.discussions || []).length === 0) {
      pendHtml = '<p class="wp-empty">当前没有待审内容。</p>'
    } else {
      pendHtml = '<div class="wp-daily-list">' + (pend.posts || []).map(function (p) {
        return '<div class="wp-daily-row" data-daily-pending="' + esc(p.id) + '"><div class="wp-daily-row-main">' +
          '<div class="wp-daily-row-top"><a class="wp-daily-title" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(p.discussion_title || ('帖子 #' + p.id)) + '</a><span class="wp-chip wp-chip--pending">待审</span></div>' +
          '<p class="wp-daily-row-meta">' + esc(p.author_name || '') + ' · ' + esc(p.created_at_local || '') + '</p>' +
          (p.excerpt ? '<p class="wp-daily-row-excerpt">' + esc(p.excerpt) + '</p>' : '') +
          '</div></div>'
      }).join('') + '</div>'
    }
    var flagsPendingHtml = '<div class="wp-daily-sub"><h4 class="wp-daily-h4">举报 / 待审内容 <span class="wp-daily-count">举报 ' + esc(flags.count || 0) + ' · 待审帖 ' + esc(pend.posts_count || 0) + ' · 待审主题 ' + esc(pend.discussions_count || 0) + '</span><a class="wp-daily-link" href="/flags" target="_blank" rel="noopener">到论坛 /flags 处理 →</a></h4>' + flagsHtml + '<p class="wp-daily-subh">待审队列</p>' + pendHtml + '</div>'

    // AI 审查
    var aiChips = Object.keys(aiLabels).map(function (k) {
      return '<span class="wp-ai-stat wp-ai-stat--' + esc(k) + '"><b>' + esc(aiSummary[k] || 0) + '</b>' + esc(aiLabels[k] || k) + '</span>'
    }).join('')
    var aiHtmlBlock
    if (!ai.available) {
      aiHtmlBlock = '<p class="wp-empty">尚无 AI 审查日志表。</p>'
    } else {
      var aiRowsHtml = ''
      if ((ai.recent_rejected || []).length > 0) {
        aiRowsHtml += '<div class="wp-daily-list">' + ai.recent_rejected.map(function (r) {
          return '<div class="wp-daily-row" data-daily-ai="' + esc(r.id) + '"><div class="wp-daily-row-main">' +
            '<p class="wp-daily-row-meta"><span class="wp-chip wp-ai-chip wp-ai-chip--rejected">驳回</span> <b>' + esc(r.username || '') + '</b> · ' + esc(r.kind_label || '') + ' · ' + esc(r.created_at_local || '') + '</p>' +
            '<p class="wp-daily-row-excerpt">' + esc(r.title || '（无标题）') + (r.category ? ' · ' + esc(r.category) : '') + (r.reason ? ' · ' + esc(r.reason) : '') + '</p>' +
            '</div></div>'
        }).join('') + '</div>'
      }
      if ((ai.recent_errors || []).length > 0) {
        aiRowsHtml += '<div class="wp-daily-list">' + ai.recent_errors.map(function (r) {
          return '<div class="wp-daily-row" data-daily-ai="' + esc(r.id) + '"><div class="wp-daily-row-main">' +
            '<p class="wp-daily-row-meta"><span class="wp-chip wp-ai-chip wp-ai-chip--' + esc(r.result) + '">' + esc(r.result_label || r.result) + '</span> <b>' + esc(r.username || '') + '</b> · ' + esc(r.kind_label || '') + ' · ' + esc(r.created_at_local || '') + '</p>' +
            '<p class="wp-daily-row-excerpt">' + esc(r.title || '（无标题）') + (r.error ? ' · ' + esc(r.error) : '') + '</p>' +
            '</div></div>'
        }).join('') + '</div>'
      }
      aiHtmlBlock = '<div class="wp-ai-stats">' + aiChips + '</div>' +
        '<p class="wp-daily-row-meta">实际调用 AI ' + esc(ai.called || 0) + ' 次；' + ((aiRowsHtml === '') ? '该时间窗内没有驳回或异常放行记录。' : '') + '</p>' + aiRowsHtml
    }
    var aiBlock = '<div class="wp-daily-sub"><h4 class="wp-daily-h4">AI 审查 <span class="wp-daily-count">' + esc(w.title || '') + '</span><button type="button" class="wp-btn wp-btn--small" data-ap-goto-tab="ai">查看 AI 审查详情 →</button></h4>' + aiHtmlBlock + '</div>'

    // 隐藏内容
    var hiddenItems = hidden.items || []
    var hiddenHtml = '<div class="wp-daily-sub"><h4 class="wp-daily-h4">隐藏的帖子 / 主题 <span class="wp-daily-count">帖子 ' + esc(hidden.posts || 0) + ' · 主题 ' + esc(hidden.discussions || 0) + '</span></h4>'
    if (!hidden.available) {
      hiddenHtml += '<p class="wp-empty">无法读取隐藏内容。</p>'
    } else if (hiddenItems.length === 0) {
      hiddenHtml += '<p class="wp-empty">时间窗内没有被隐藏的帖子或主题。</p>'
    } else {
      hiddenHtml += '<div class="wp-daily-list">' + hiddenItems.map(function (h, i) {
        return '<div class="wp-daily-row" data-daily-hidden="' + esc(h.kind) + '-' + esc(h.id) + '"><div class="wp-daily-row-main">' +
          '<div class="wp-daily-row-top"><span class="wp-chip wp-chip--plain">' + esc(h.kind_label || h.kind) + '</span><span class="wp-daily-title">' + esc(h.title || '') + '</span></div>' +
          '<p class="wp-daily-row-meta">' + esc(h.hidden_at_local || '') + (h.hidden_by ? ' · 操作人 ' + esc(h.hidden_by) : '') + '</p>' +
          (h.excerpt ? '<p class="wp-daily-row-excerpt">' + esc(h.excerpt) + '</p>' : '') +
          '</div></div>'
      }).join('') + '</div>'
    }
    hiddenHtml += '<p class="wp-note">' + esc(hidden.note || '') + '</p></div>'

    var modal = ui.convert ? convertModalHtml() : ''

    return sw +
      '<div class="wp-daily-toolbar">' + rangeBar +
        '<span class="wp-daily-window" data-daily-window>' + esc(w.title || '') + ' · 按 Asia/Shanghai 自然日 · 生成于 ' + esc(d.generated_at_local || '') + '</span>' +
        (state.dailyLoading ? '<span class="wp-daily-loading">刷新中…</span>' : '') +
      '</div>' +
      dailyRemindersHtml(d.reminders) +
      statsHtml +
      wishLine +
      '<div class="wp-daily-grid">' +
        '<section class="wp-daily-card wp-daily-card--wide"><h3 class="wp-ai-h">新帖清单 <span class="wp-ai-count">共 ' + esc(d.new_discussions_total || 0) + ' 个新主题</span></h3>' + discHtml + '</section>' +
        '<section class="wp-daily-card"><h3 class="wp-ai-h">新回复摘要 <span class="wp-ai-count">共 ' + esc(d.new_replies_total || 0) + ' 条新回复</span></h3>' + replyHtml + '</section>' +
        '<section class="wp-daily-card"><h3 class="wp-ai-h">各标签动态</h3>' + tagsHtml + '</section>' +
      '</div>' +
      '<section class="wp-daily-card wp-daily-attention"><h3 class="wp-ai-h">需要关注</h3>' +
        '<div class="wp-daily-sub"><h4 class="wp-daily-h4">无回复帖 <span class="wp-daily-count">待关注 ' + esc(zr.attention_count || 0) + ' / 共 ' + esc(zr.total || 0) + '</span></h4>' + zrHtml + '<p class="wp-note">' + esc(zr.note || '') + '</p></div>' +
        flagsPendingHtml + aiBlock + hiddenHtml +
        '<div class="wp-daily-sub"><h4 class="wp-daily-h4">愿望提醒 <span class="wp-daily-count">待审核 ' + esc(wishes.pending || 0) + ' · 今日新增 ' + esc(wishes.created_today || 0) + '</span></h4>' +
          '<div class="wp-admin-row-controls"><button type="button" class="wp-btn wp-btn--small" data-ap-goto-tab="pending">去审核愿望 →</button><button type="button" class="wp-btn wp-btn--small" data-ap-goto-tab="wishes">愿望管理 →</button><button type="button" class="wp-btn wp-btn--small" data-ap-goto-tab="progress">开发进度 →</button></div>' +
        '</div>' +
      '</section>' +
      '<section class="wp-daily-card"><h3 class="wp-ai-h">近 7 天趋势 <span class="wp-ai-count">' + esc((d.trend || []).length) + ' 天 · 每天新主题 / 新回复 / 新用户</span></h3>' + dailyTrendHtml(d.trend) + '</section>' +
      '<p class="wp-note">口径：按 Asia/Shanghai 自然日划分，数据库按 UTC 比较；新主题/新回复只计未隐藏内容，新回复只计 comment 类型且不含首帖；活跃作者 = 新主题作者 + 评论作者去重；标签动态按主题所挂标签分别计数；彻底删除的记录不保留，未计入「隐藏内容」。仅 Admin 组可见。</p>' +
      modal
  }

  function convertModalHtml() {
    var c = ui.convert || {}
    return '<div class="wp-daily-modal-scrim" data-ap-convert-cancel></div>' +
      '<div class="wp-daily-modal" role="dialog" aria-modal="true" aria-labelledby="wp-daily-convert-title" data-daily-convert-modal>' +
        '<div class="wp-daily-modal-head"><h3 id="wp-daily-convert-title" class="wp-ai-h">转为愿望</h3><button type="button" class="wp-btn wp-btn--small" data-ap-convert-cancel>取消</button></div>' +
        '<p class="wp-note">来源帖子：<a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.source_title || '') + '</a> · 原帖作者 ' + esc(c.author_name || '') + '</p>' +
        '<div class="wp-field"><label class="wp-label" for="wp-daily-convert-title-input">愿望名<small>2–40 字</small></label><input class="wp-input" id="wp-daily-convert-title-input" type="text" maxlength="40" value="' + esc(c.title || '') + '" data-ap-convert-field="title"></div>' +
        '<div class="wp-field"><label class="wp-label" for="wp-daily-convert-desc">一句话说明<small>4–80 字；来源链接会自动保存到愿望的「来源」字段</small></label><textarea class="wp-input wp-daily-textarea" id="wp-daily-convert-desc" rows="3" maxlength="80" data-ap-convert-field="description">' + esc(c.description || '') + '</textarea></div>' +
        '<div class="wp-field"><label class="wp-label" for="wp-daily-convert-status">创建后的状态</label><select class="wp-select" id="wp-daily-convert-status" data-ap-convert-field="status">' +
          '<option value="observing"' + (c.status !== 'planned' ? ' selected' : '') + '>新提交（观察期）— 先公开展示收集投票，不生成进度项</option>' +
          '<option value="planned"' + (c.status === 'planned' ? ' selected' : '') + '>已采纳（计划中）— 同时生成关联的开发进度项</option>' +
        '</select></div>' +
        '<p class="wp-daily-convert-meta">提交人：管理员（' + esc(c.adminName || '') + '） · 原帖作者：' + esc(c.author_name || '') + ' · 来源：<code>' + esc(c.url || '') + '</code></p>' +
        '<div class="wp-admin-row-controls"><button type="button" class="wp-btn wp-btn--primary" data-ap-convert-confirm>确认创建愿望</button><button type="button" class="wp-btn" data-ap-convert-cancel>取消</button></div>' +
      '</div>'
  }

  function openConvert(id) {
    var list = (state.daily && state.daily.new_discussions) || []
    var item = list.filter(function (x) { return String(x.id) === String(id) })[0]
    if (!item) return
    var raw = String(item.excerpt || '').trim()
    var description = charLen(raw) > 80 ? truncateChars(raw, 80) : raw
    if (charLen(description) < 4) description = truncateChars(item.title || '', 80)
    ui.convert = {
      discussion_id: item.id,
      title: truncateChars(item.title || '', 40),
      description: description,
      status: 'observing',
      url: item.url || ('/d/' + item.id),
      source_title: item.title || '',
      author_name: item.author_name || (item.author && item.author.name) || '',
      adminName: state.actorName || '管理员',
    }
    render()
    var input = document.getElementById('wp-daily-convert-title-input')
    if (input) { try { input.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
  }

  function convertConfirm() {
    if (ui.busy || !ui.convert) return
    var titleEl = document.getElementById('wp-daily-convert-title-input')
    var descEl = document.getElementById('wp-daily-convert-desc')
    var statusEl = document.getElementById('wp-daily-convert-status')
    var title = String(titleEl ? titleEl.value : '').trim()
    var description = String(descEl ? descEl.value : '').trim()
    var status = statusEl ? statusEl.value : 'observing'
    if (charLen(title) < 2) { toast('请填写愿望名（至少 2 个字）'); return }
    if (charLen(title) > 40) { toast('愿望名最多 40 个字'); return }
    if (charLen(description) < 4) { toast('请用一句话说明这个愿望（至少 4 个字）'); return }
    if (charLen(description) > 80) { toast('一句话说明最多 80 个字'); return }
    ui.busy = true
    api('POST', '/admin/daily/convert', { discussion_id: ui.convert.discussion_id, title: title, description: description, status: status }).then(function () {
      ui.busy = false
      ui.convert = null
      return reload('已创建愿望：' + title + '。')
    }, function (e) {
      ui.busy = false
      toast((e && e.message) || '转为愿望失败')
    })
  }

  // ———————————————————————— HTML templates ————————————————————————
  function pendingHtml() {
    var pending = state.pending.slice().sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id })
    if (pending.length === 0) return '<p class="wp-empty">现在没有待审核的愿望。</p>'
    return '<p class="wp-note">审核只做合规检查，不做内容筛选。通过后公开展示为「新提交（观察期）」；拒绝时请写明理由，条目会保留在「暂不采纳」并展示理由，不会悄悄删除。待审内容只有提交者本人与管理员可见。</p>' +
      '<div class="wp-admin-list">' + pending.map(function (w) {
        var reason = ui.rejectReasons[String(w.id)] || ''
        return '<div class="wp-admin-row" data-ap-pending-row="' + esc(w.id) + '">' +
          '<div class="wp-admin-row-top"><div class="wp-admin-row-title">' + esc(w.title) + '</div><span class="wp-chip wp-chip--pending">待审核</span></div>' +
          '<p class="wp-admin-row-meta">' + esc(w.submitter_name) + ' 提交于 ' + fmtDay(w.created_at) + '</p>' +
          '<p class="wp-admin-row-desc">' + esc(w.description) + '</p>' +
          '<div class="wp-admin-row-controls"><button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-ap-approve="' + esc(w.id) + '">通过 · 公开展示为观察期</button></div>' +
          '<div class="wp-admin-row-controls"><input class="wp-input" type="text" maxlength="120" placeholder="拒绝理由（必填），会展示在「暂不采纳」条目下" data-ap-reject-reason="' + esc(w.id) + '" value="' + esc(reason) + '" aria-label="拒绝理由：' + esc(w.title) + '"><button type="button" class="wp-btn wp-btn--danger wp-btn--small" data-ap-reject="' + esc(w.id) + '">拒绝</button></div>' +
          '</div>'
      }).join('') + '</div>'
  }

  function wishesHtml() {
    var list = state.wishes.slice().sort(function (a, b) {
      var am = a.merged_into_id ? 1 : 0, bm = b.merged_into_id ? 1 : 0
      if (am !== bm) return am - bm
      return String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id
    })
    if (list.length === 0) return '<p class="wp-empty">还没有愿望。</p>'
    var options = function (current) { return WISH_GROUPS.map(function (g) { return '<option value="' + g.status + '"' + (current === g.status ? ' selected' : '') + '>' + g.label + '</option>' }).join('') }
    return '<p class="wp-note">调整愿望状态会自动维护它的开发进度项：已采纳 → 计划开发、开发中 → 正在开发、已上线 → 已完成；改为观察期或暂不采纳会移除对应进度项。重复愿望可合并到另一条（合并后不再公开展示，票数不转移；不删除原数据，可取消合并）。</p>' +
      '<div class="wp-admin-list">' + list.map(function (w) {
        var id = String(w.id)
        var merged = !!w.merged_into_id
        var target = merged ? findWish(w.merged_into_id) : null
        var linked = linkedProgress(id)
        var rejectMode = w.status === 'rejected'
        var mergeOpen = ui.mergeFor === id
        var others = state.wishes.filter(function (o) { return String(o.id) !== id && !o.merged_into_id && o.status !== 'pending' })
        var chipClass = merged ? 'wp-chip--plain' : w.status === 'shipped' ? 'wp-chip--ok' : w.status === 'rejected' ? 'wp-chip--plain' : w.status === 'in_progress' ? 'wp-chip--go' : 'wp-chip--pending'
        var html = '<div class="wp-admin-row" data-ap-wish-row="' + esc(id) + '" data-merged="' + (merged ? 'true' : 'false') + '">' +
          '<div class="wp-admin-row-top"><div class="wp-admin-row-title">' + esc(w.title) + '</div><span class="wp-chip ' + chipClass + '">' + (merged ? '已合并' : (WISH_LABEL[w.status] || w.status)) + '</span></div>' +
          '<p class="wp-admin-row-meta">' + esc(w.submitter_name) + (w.submitter_is_admin ? '（管理员）' : '') + ' · ' + (w.votes || 0) + ' 票 · ' + (linked ? '关联进度项：' + esc(linked.title) : '未关联进度项') + (w.source_url ? ' · 来源：<a href="' + esc(w.source_url) + '" target="_blank" rel="noopener">原帖 ' + esc(w.source_url) + '</a>' : '') + '</p>' +
          '<p class="wp-admin-row-desc">' + esc(w.description) + '</p>'
        if (merged) {
          html += '<p class="wp-merged-note">已合并至「' + esc(target ? target.title : '（已删除）') + '」。该条目不再出现在公开清单中。</p>' +
            '<div class="wp-admin-row-controls"><button type="button" class="wp-btn wp-btn--small" data-ap-unmerge="' + esc(id) + '">取消合并</button></div>'
        } else {
          html += '<div class="wp-admin-row-controls">' +
            '<select class="wp-select" data-ap-status="' + esc(id) + '" aria-label="愿望状态：' + esc(w.title) + '">' + options(w.status) + '</select>' +
            '<input class="wp-input" type="text" maxlength="120" placeholder="暂不采纳时必填理由" data-ap-wish-reason="' + esc(id) + '" value="' + esc(ui.wishReasons[id] != null ? ui.wishReasons[id] : (w.reject_reason || '')) + '" aria-label="未采纳理由：' + esc(w.title) + '"' + (rejectMode ? '' : ' hidden') + '>' +
            '<button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-ap-save-wish="' + esc(id) + '">保存</button>' +
            (w.status !== 'rejected' && w.status !== 'observing' && !linked ? '<button type="button" class="wp-btn wp-btn--small" data-ap-gen-progress="' + esc(id) + '">生成进度项</button>' : '') +
            '<button type="button" class="wp-btn wp-btn--small" data-ap-merge-open="' + esc(id) + '"' + (others.length === 0 ? ' disabled' : '') + '>合并到…</button>' +
            '</div>'
          if (mergeOpen && others.length > 0) {
            html += '<div class="wp-admin-row-controls">' +
              '<select class="wp-select" data-ap-merge-target="' + esc(id) + '" aria-label="合并目标">' + others.map(function (o) { return '<option value="' + esc(o.id) + '">' + esc(o.title) + '</option>' }).join('') + '</select>' +
              '<button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-ap-merge-confirm="' + esc(id) + '">确认合并</button>' +
              '<button type="button" class="wp-btn wp-btn--small" data-ap-merge-cancel>取消</button>' +
              '</div>'
          }
        }
        html += '</div>'
        return html
      }).join('') + '</div>'
  }

  function progressHtml() {
    var top = topProgress()
    var parents = top.map(function (p) { return '<option value="' + esc(p.id) + '"' + (String(ui.newProgress.parentId) === String(p.id) ? ' selected' : '') + '>' + esc(shortTitle(p.title, 24)) + '</option>' }).join('')
    var rowHtml = function (p, depth) {
      var id = String(p.id)
      var wish = p.wish_id != null ? findWish(p.wish_id) : null
      var kids = progressChildren(id)
      var parent = p.parent_id != null ? findProgress(p.parent_id) : null
      var leaf = kids.length === 0
      var chip = wish ? '来自愿望：' + esc(wish.title) : kids.length > 0 ? '大类 · ' + kids.length + ' 个子项' : parent ? '子项 · 父项：' + esc(shortTitle(parent.title, 14)) : '官方自定项'
      var parentOpts = '<option value="">顶级（无父项）</option>' + top.filter(function (t) { return String(t.id) !== id }).map(function (t) { return '<option value="' + esc(t.id) + '"' + (p.parent_id != null && String(p.parent_id) === String(t.id) ? ' selected' : '') + '>' + esc(shortTitle(t.title, 24)) + '</option>' }).join('')
      return '<div class="wp-admin-row' + (depth ? ' wp-admin-row--child' : '') + '" data-ap-progress-row="' + esc(id) + '" data-depth="' + depth + '">' +
        '<div class="wp-admin-row-top"><div class="wp-admin-row-title">' + (depth ? '<span class="wp-tree-indent-mark" aria-hidden="true"></span>' : '') + esc(p.title) + '</div><span class="wp-chip ' + (p.wish_id ? 'wp-chip--go' : kids.length ? 'wp-chip--pending' : 'wp-chip--plain') + '">' + chip + '</span></div>' +
        '<div class="wp-admin-row-controls">' +
          '<input class="wp-input" type="text" maxlength="160" value="' + esc(p.title) + '" data-ap-prog-title="' + esc(id) + '" aria-label="进度标题">' +
          '<select class="wp-select" data-ap-prog-status="' + esc(id) + '" aria-label="进度状态">' + PROGRESS_GROUPS.map(function (g) { return '<option value="' + g.status + '"' + (p.status === g.status ? ' selected' : '') + '>' + g.label + '</option>' }).join('') + '</select>' +
        '</div>' +
        '<div class="wp-admin-row-controls"><input class="wp-input" type="text" maxlength="120" value="' + esc(p.note || '') + '" placeholder="一句话说明（可选）" data-ap-prog-note="' + esc(id) + '" aria-label="进度说明"></div>' +
        '<div class="wp-admin-row-controls">' +
          (leaf ? '<select class="wp-select" data-ap-prog-parent="' + esc(id) + '" aria-label="父项">' + parentOpts + '</select>' : '<span class="wp-merged-note">父项（含子项，保持顶级）</span>') +
          '<button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-ap-save-progress="' + esc(id) + '">保存</button>' +
          (p.parent_id == null ? '<button type="button" class="wp-btn wp-btn--small" data-ap-add-child="' + esc(id) + '">＋ 子项</button>' : '') +
          '<button type="button" class="wp-btn wp-btn--danger wp-btn--small" data-ap-delete-progress="' + esc(id) + '">删除</button>' +
        '</div>' +
        '</div>'
    }
    var sortedTop = top.slice().sort(function (a, b) { return (PROGRESS_ORDER[a.status] || 0) - (PROGRESS_ORDER[b.status] || 0) || (a.position || 0) - (b.position || 0) })
    var rows = sortedTop.map(function (p) { return rowHtml(p, 0) + progressChildren(p.id).map(function (c) { return rowHtml(c, 1) }).join('') }).join('')
    return '<div class="wp-admin-form">' +
        '<p class="wp-admin-section-title">新增进度条目（官方计划 / 大类或子项）</p>' +
        '<div class="wp-form-row">' +
          '<div class="wp-field"><label class="wp-label" for="wp-new-prog-title">标题</label><input class="wp-input" id="wp-new-prog-title" data-ap-new-progress="title" type="text" maxlength="60" placeholder="例如：输入框UI美化" value="' + esc(ui.newProgress.title) + '"></div>' +
          '<div class="wp-field"><label class="wp-label" for="wp-new-prog-status">状态</label><select class="wp-select" id="wp-new-prog-status" data-ap-new-progress="status">' + PROGRESS_GROUPS.map(function (g) { return '<option value="' + g.status + '"' + (ui.newProgress.status === g.status ? ' selected' : '') + '>' + g.label + '</option>' }).join('') + '</select></div>' +
        '</div>' +
        '<div class="wp-form-row">' +
          '<div class="wp-field"><label class="wp-label" for="wp-new-prog-parent">父项<small>可选；选了就作为该大类的子项</small></label><select class="wp-select" id="wp-new-prog-parent" data-ap-new-progress="parentId"><option value="">顶级（无父项）</option>' + parents + '</select></div>' +
          '<div class="wp-field"><label class="wp-label" for="wp-new-prog-note">一句话说明<small>可选</small></label><input class="wp-input" id="wp-new-prog-note" data-ap-new-progress="note" type="text" maxlength="100" placeholder="做的是什么、解决什么问题" value="' + esc(ui.newProgress.note) + '"></div>' +
        '</div>' +
        '<button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-ap-add-progress>' + ICON.plus + '添加进度条目</button>' +
      '</div>' +
      '<p class="wp-note">这里手动添加的是官方自定项；由愿望着生成的条目在「愿望管理」里随愿望状态自动维护。在「父项」里选一个大类可建为子项（也可点大类行的「＋ 子项」预选）；子项可改回顶级；删除大类会连同它的子项一起删除。最多两级。</p>' +
      '<div class="wp-admin-list">' + rows + '</div>'
  }

  function fmtLogTime(iso) {
    if (!iso) return ''
    var d = new Date(iso)
    if (isNaN(d.getTime())) return String(iso)
    var p = function (n) { return String(n).padStart(2, '0') }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  }

  function aiLogsHtml(items, compact) {
    if (!items || items.length === 0) return '<p class="wp-empty">' + (compact ? '暂无错误记录。' : '还没有审查记录。') + '</p>'
    return '<div class="wp-ai-logs' + (compact ? ' wp-ai-logs--errors' : '') + '">' + items.map(function (r) {
      var res = String(r.result || '')
      var reasonBits = []
      if (r.category) reasonBits.push('分类：' + esc(r.category))
      if (r.reason) reasonBits.push('理由：' + esc(r.reason))
      if (r.error) reasonBits.push('说明：' + esc(r.error))
      var meta = []
      if (r.model) meta.push('模型：' + esc(r.model))
      if (r.connection) meta.push('连接：' + esc(r.connection))
      if (r.latency_ms != null) meta.push('耗时：' + esc(r.latency_ms) + ' ms')
      meta.push(r.called ? '已调用 AI' : '未调用 AI')
      var html = '<div class="wp-ai-log" data-ap-ai-log="' + esc(r.id) + '" data-result="' + esc(res) + '">' +
        '<div class="wp-ai-log-head">' +
          '<span class="wp-chip wp-ai-chip wp-ai-chip--' + esc(res) + '">' + esc(r.result_label || res) + '</span>' +
          '<span class="wp-ai-kind">' + esc(r.kind_label || r.kind || '') + '</span>' +
          '<span class="wp-ai-log-title">' + esc(r.title || '（无标题）') + '</span>' +
          '<span class="wp-ai-log-time">' + esc(fmtLogTime(r.created_at)) + '</span>' +
        '</div>' +
        '<p class="wp-ai-log-meta">@' + esc(r.username || '已删除用户') + (reasonBits.length ? ' · ' + reasonBits.join(' · ') : '') + '</p>' +
        '<p class="wp-ai-log-meta wp-ai-log-meta--quiet">' + meta.join(' · ') + '</p>'
      if (!compact && r.excerpt) {
        html += '<details class="wp-ai-excerpt"><summary>查看原文摘要</summary><pre>' + esc(r.excerpt) + '</pre></details>'
      }
      return html + '</div>'
    }).join('') + '</div>'
  }

  function aiHtml() {
    if (state.aiError) {
      return '<div class="wp-ap-error">' + esc(state.aiError) + '<button type="button" class="wp-btn wp-btn--small" data-ap-ai-retry>重试</button></div>'
    }
    if (!state.ai) {
      return '<p class="wp-ap-loading">正在加载 AI 审查设置…</p>'
    }
    var s = state.ai.settings || {}
    var t = state.ai.today || {}
    var ai = state.ai.ai || {}
    var summary = t.summary || {}
    var labels = state.ai.labels || {}
    var results = labels.results || {}
    var limits = s.limits || {}
    var dl = limits.daily_limit || [1, 5000]
    var to = limits.timeout || [3, 30]
    var promptLen = charLen(s.prompt || '')
    var chips = Object.keys(results).map(function (k) {
      return '<span class="wp-ai-stat wp-ai-stat--' + esc(k) + '"><b>' + esc(summary[k] || 0) + '</b>' + esc(results[k] || k) + '</span>'
    }).join('')
    var aiStatus = ai.available
      ? '<span class="wp-ai-ok">可用</span> <code>' + esc(ai.connection || '默认连接') + '</code> · ' + esc(ai.model || '连接默认模型')
      : '<span class="wp-ai-bad">不可用</span> ' + esc(ai.reason || '请检查官方 AI 配置')
    var enabledChip = s.enabled ? '<span class="wp-chip wp-chip--ok">已开启</span>' : '<span class="wp-chip wp-chip--plain">已关闭</span>'
    var featureChip = ai.feature_enabled ? '<span class="wp-chip wp-chip--ok">已启用</span>' : '<span class="wp-chip wp-chip--pending">未启用</span>'
    var officialUrl = String(cfg.adminUrl || '/admin#/') + 'extension/flarum-ai'
    var logs = state.ai.logs || []
    var errs = state.ai.recent_errors || []

    return '<div class="wp-ai-grid">' +
        '<section class="wp-ai-card">' +
          '<h3 class="wp-ai-h">运行状态</h3>' +
          '<ul class="wp-ai-status">' +
            '<li><span>总开关</span>' + enabledChip + '</li>' +
            '<li><span>官方 AI 功能（systemFeature）</span>' + featureChip + '</li>' +
            '<li><span>连接 / 模型</span><span class="wp-ai-status-val">' + aiStatus + '</span></li>' +
            '<li><span>今日调用（' + esc(t.date || '') + '）</span><b>' + esc(t.calls != null ? t.calls : 0) + ' / ' + esc(t.limit != null ? t.limit : s.daily_limit) + '</b></li>' +
          '</ul>' +
          '<p class="wp-note">AI 审查复用官方 <code>flarum/ai</code>：API Key 不保存在本页，也不会回显。请到 Flarum 后台「AI → Connections」添加 <b>DeepSeek 官方 API Key</b> 并设置默认连接；连接、模型与官方用量限额也在官方 AI 页面调整。保存本页「总开关」会同步官方 AI 里本审查功能的启用状态。</p>' +
          '<p><a class="wp-btn wp-btn--small" href="' + esc(officialUrl) + '">打开官方 AI 设置（Connections / 模型 / 用量）</a></p>' +
        '</section>' +
        '<section class="wp-ai-card">' +
          '<h3 class="wp-ai-h">今日审查结果</h3>' +
          '<div class="wp-ai-stats">' + chips + '</div>' +
          '<p class="wp-note">按 Asia/Shanghai 自然日统计；「错误放行 / 超限放行 / 未配置放行」都只记录、不拦截发帖；只有明确「驳回」才会阻止内容保存。管理员与有隐藏帖子权限的版主豁免审查；编辑已发布帖子不重审。</p>' +
        '</section>' +
      '</div>' +
      '<div class="wp-admin-form">' +
        '<p class="wp-admin-section-title">审查设置</p>' +
        '<div class="wp-form-row">' +
          '<div class="wp-field"><label class="wp-label">总开关</label><label class="wp-ai-check"><input type="checkbox" id="wp-ai-enabled"' + (s.enabled ? ' checked' : '') + '> 开启 AI 自动审查（新主题首帖与回复保存前审查；不合规直接驳回）</label></div>' +
          '<div class="wp-field"><label class="wp-label" for="wp-ai-daily-limit">本地每日调用上限<small>' + esc(dl[0]) + '–' + esc(dl[1]) + ' 次；超出后放行并记录</small></label><input class="wp-input" id="wp-ai-daily-limit" type="number" min="' + esc(dl[0]) + '" max="' + esc(dl[1]) + '" step="1" value="' + esc(s.daily_limit) + '"></div>' +
          '<div class="wp-field"><label class="wp-label" for="wp-ai-timeout">调用超时（秒）<small>' + esc(to[0]) + '–' + esc(to[1]) + ' 秒；失败最多重试 1 次</small></label><input class="wp-input" id="wp-ai-timeout" type="number" min="' + esc(to[0]) + '" max="' + esc(to[1]) + '" step="1" value="' + esc(s.timeout) + '"></div>' +
        '</div>' +
        '<div class="wp-field"><label class="wp-label" for="wp-ai-prompt">合规审查提示词（系统提示）<small>' + (s.prompt_is_custom ? '已自定义' : '当前为默认提示词') + ' · ' + promptLen + '/' + esc(s.max_prompt_length || 4000) + '</small></label>' +
          '<textarea class="wp-textarea wp-ai-textarea" id="wp-ai-prompt" rows="12" maxlength="' + esc(s.max_prompt_length || 4000) + '">' + esc(s.prompt || '') + '</textarea></div>' +
        '<div class="wp-admin-row-controls">' +
          '<button type="button" class="wp-btn wp-btn--primary wp-btn--small" data-ap-ai-save>保存设置</button>' +
          '<button type="button" class="wp-btn wp-btn--small" data-ap-ai-reset-prompt>恢复默认提示词</button>' +
          '<span class="wp-merged-note">提示词请保留「只输出 JSON」要求与 compliant / category / reason 字段，否则模型输出可能无法解析（解析失败会按错误放行并记录）。</span>' +
        '</div>' +
      '</div>' +
      '<h3 class="wp-ai-h wp-ai-h--section">最近错误</h3>' +
      aiLogsHtml(errs, true) +
      '<h3 class="wp-ai-h wp-ai-h--section">最近审查记录 <span class="wp-ai-count">最近 ' + logs.length + ' 条</span></h3>' +
      '<p class="wp-note">仅管理员可见；日志保存在独立表 forum_ai_review_log；原文摘要最多展示前 500 字。</p>' +
      aiLogsHtml(logs, false)
  }

  function render() {
    if (!state.loaded) {
      appEl.innerHTML = '<div class="wp-ap-head"><div><h1 class="wp-ap-title">Werden 管理</h1><p class="wp-ap-sub">每日汇总 · 愿望清单与开发进度 · 仅 Admin 组可见</p></div></div>' +
        (state.error ? '<div class="wp-ap-error">' + esc(state.error) + (state.forbidden ? '' : '<button type="button" class="wp-btn wp-btn--small" data-ap-retry>重试</button>') + '</div>' : '<p class="wp-ap-loading">正在加载…</p>')
      return
    }
    var tabs = [
      { key: 'daily', label: '每日汇总', count: null },
      { key: 'pending', label: '待审核', count: state.pending.length },
      { key: 'wishes', label: '愿望管理', count: null },
      { key: 'progress', label: '开发进度条目', count: state.progress.length },
      { key: 'ai', label: 'AI 审查', count: null },
    ]
    var body = ui.tab === 'daily' ? dailyHtml() : ui.tab === 'ai' ? aiHtml() : ui.tab === 'wishes' ? wishesHtml() : ui.tab === 'progress' ? progressHtml() : pendingHtml()
    appEl.innerHTML = '<div class="wp-ap-head"><div><h1 class="wp-ap-title">Werden 管理</h1><p class="wp-ap-sub">每日帖子情况 → 愿望管理 → 开发进度 · 仅 Admin 组可见 · 不涉及帖子删除</p></div></div>' +
      '<div class="wp-ap-card">' +
        '<div class="wp-tabs" role="tablist" aria-label="Werden 管理分区">' + tabs.map(function (t) {
          return '<button type="button" class="wp-tab" role="tab" aria-selected="' + (ui.tab === t.key ? 'true' : 'false') + '" data-ap-tab="' + t.key + '">' + t.label + (t.count != null ? '<span class="wp-count-pill">' + t.count + '</span>' : '') + '</button>'
        }).join('') + '</div>' +
        '<div class="wp-ap-panel">' + body + '</div>' +
      '</div>'
  }

  // ———————————————————————— actions ————————————————————————
  function withBusy(fn) {
    if (ui.busy) return
    ui.busy = true
    Promise.resolve().then(fn).catch(function (e) { toast((e && e.message) || '操作失败') }).then(function () { ui.busy = false })
  }

  function approve(id) {
    withBusy(function () {
      return api('POST', '/admin/wishes/' + encodeURIComponent(id) + '/approve').then(function () { return reload('已通过，公开展示为「观察期」。') })
    })
  }
  function reject(id) {
    var row = appEl.querySelector('[data-ap-pending-row="' + id + '"]')
    var input = row ? row.querySelector('[data-ap-reject-reason="' + id + '"]') : null
    var reason = String((input ? input.value : (ui.rejectReasons[id] || '')) || '').trim()
    if (!reason) { toast('拒绝时必须写明理由'); return }
    withBusy(function () {
      return api('POST', '/admin/wishes/' + encodeURIComponent(id) + '/reject', { reason: reason }).then(function () {
        delete ui.rejectReasons[id]
        return reload('已拒绝，条目保留在「暂不采纳」并展示理由。')
      })
    })
  }
  function saveWish(id) {
    var row = appEl.querySelector('[data-ap-wish-row="' + id + '"]')
    if (!row) return
    var status = row.querySelector('[data-ap-status="' + id + '"]').value
    var reasonInput = row.querySelector('[data-ap-wish-reason="' + id + '"]')
    var reason = String((reasonInput ? reasonInput.value : '') || '').trim()
    if (status === 'rejected' && !reason) { toast('拒绝时必须写明理由'); return }
    var body = { status: status }
    if (status === 'rejected') body.reject_reason = reason
    withBusy(function () {
      return api('PATCH', '/admin/wishes/' + encodeURIComponent(id), body).then(function () {
        delete ui.wishReasons[id]
        return reload('已保存愿望状态。')
      })
    })
  }
  function genProgress(id) {
    var w = findWish(id)
    if (!w) return
    withBusy(function () { return api('PATCH', '/admin/wishes/' + encodeURIComponent(id), { status: w.status }).then(function () { return reload('已生成/同步关联的进度项。') }) })
  }
  function mergeConfirm(id) {
    var row = appEl.querySelector('[data-ap-wish-row="' + id + '"]')
    var sel = row ? row.querySelector('[data-ap-merge-target="' + id + '"]') : null
    var into = sel ? Number(sel.value) : 0
    if (!into) { toast('请选择要合并到的愿望'); return }
    withBusy(function () {
      return api('POST', '/admin/wishes/' + encodeURIComponent(id) + '/merge', { into_id: into }).then(function () {
        ui.mergeFor = null
        return reload('已合并重复愿望；来源条目不再公开展示。')
      })
    })
  }
  function unmerge(id) {
    withBusy(function () { return api('DELETE', '/admin/wishes/' + encodeURIComponent(id) + '/merge').then(function () { return reload('已取消合并，愿望恢复公开展示。') }) })
  }
  function addProgress() {
    var title = String(ui.newProgress.title || '').trim().replace(/\s+/g, ' ')
    var note = String(ui.newProgress.note || '').trim().replace(/\s+/g, ' ')
    if (charLen(title) < 2) { toast('请填写进度条目标题（至少 2 个字）'); return }
    if (charLen(title) > 60) { toast('标题最多 60 个字'); return }
    var parentId = ui.newProgress.parentId ? Number(ui.newProgress.parentId) : null
    withBusy(function () {
      return api('POST', '/admin/progress', { title: title, note: note, status: ui.newProgress.status, parent_id: parentId }).then(function () {
        ui.newProgress = { title: '', note: '', status: 'planned', parentId: '' }
        return reload(parentId ? '已添加进度子项。' : '已添加进度条目。')
      })
    })
  }
  function saveProgress(id) {
    var row = appEl.querySelector('[data-ap-progress-row="' + id + '"]')
    if (!row) return
    var title = row.querySelector('[data-ap-prog-title="' + id + '"]').value.trim().replace(/\s+/g, ' ')
    var note = row.querySelector('[data-ap-prog-note="' + id + '"]').value.trim().replace(/\s+/g, ' ')
    var status = row.querySelector('[data-ap-prog-status="' + id + '"]').value
    if (charLen(title) < 2) { toast('标题至少 2 个字'); return }
    var parentSelect = row.querySelector('[data-ap-prog-parent="' + id + '"]')
    var body = { title: title, note: note, status: status }
    if (parentSelect) body.parent_id = parentSelect.value ? Number(parentSelect.value) : null
    withBusy(function () { return api('PATCH', '/admin/progress/' + encodeURIComponent(id), body).then(function () { return reload('已保存进度项。') }) })
  }
  function deleteProgress(id) {
    withBusy(function () {
      return api('DELETE', '/admin/progress/' + encodeURIComponent(id)).then(function (res) {
        var extra = res && res.deleted > 1 ? '（含 ' + (res.deleted - 1) + ' 个子项）' : ''
        return reload('已删除进度项' + extra + (res && res.wishes_updated > 0 ? '，关联愿望退回「已采纳（计划中）」' : '') + '。')
      })
    })
  }

  // ———————————————————————— AI 审查（W729） ————————————————————————
  function ensureAi(force) {
    if (state.aiLoading) return
    if (state.ai && !force) return
    state.aiLoading = true
    state.aiError = ''
    if (ui.tab === 'ai') render()
    api('GET', '/admin/ai-review/state').then(function (data) {
      state.aiLoading = false
      state.ai = data
      if (ui.tab === 'ai') render()
    }, function (e) {
      state.aiLoading = false
      state.aiError = (e && e.message) || '加载 AI 审查设置失败'
      if (ui.tab === 'ai') render()
    })
  }
  function aiSave() {
    if (ui.aiBusy || !state.ai) return
    var s = state.ai.settings || {}
    var limits = s.limits || {}
    var dl = limits.daily_limit || [1, 5000]
    var to = limits.timeout || [3, 30]
    var enabledEl = document.getElementById('wp-ai-enabled')
    var limitEl = document.getElementById('wp-ai-daily-limit')
    var timeoutEl = document.getElementById('wp-ai-timeout')
    var promptEl = document.getElementById('wp-ai-prompt')
    var enabled = !!(enabledEl && enabledEl.checked)
    var limit = Number(limitEl ? limitEl.value : NaN)
    var timeout = Number(timeoutEl ? timeoutEl.value : NaN)
    var prompt = promptEl ? String(promptEl.value || '') : ''
    if (!Number.isInteger(limit) || limit < dl[0] || limit > dl[1]) { toast('本地每日调用上限必须是 ' + dl[0] + '–' + dl[1] + ' 之间的整数。'); return }
    if (!Number.isInteger(timeout) || timeout < to[0] || timeout > to[1]) { toast('调用超时必须是 ' + to[0] + '–' + to[1] + ' 秒之间的整数。'); return }
    if (prompt.trim().length === 0) { toast('审查提示词不能为空；如需恢复默认请点「恢复默认提示词」。'); return }
    ui.aiBusy = true
    api('PATCH', '/admin/ai-review/settings', { enabled: enabled, daily_limit: limit, timeout: timeout, prompt: prompt }).then(function (data) {
      ui.aiBusy = false
      state.ai = data
      render()
      toast('已保存 AI 审查设置。')
    }, function (e) {
      ui.aiBusy = false
      toast((e && e.message) || '保存 AI 审查设置失败')
    })
  }
  function aiResetPrompt() {
    if (ui.aiBusy) return
    ui.aiBusy = true
    api('POST', '/admin/ai-review/reset-prompt').then(function (data) {
      ui.aiBusy = false
      state.ai = data
      render()
      toast('已恢复默认审查提示词。')
    }, function (e) {
      ui.aiBusy = false
      toast((e && e.message) || '恢复默认提示词失败')
    })
  }

  // ———————————————————————— events ————————————————————————
  rootEl.addEventListener('click', function (ev) {
    var t = ev.target
    if (!(t instanceof Element)) return
    if (t.closest('[data-ap-retry]')) { load(); return }
    var tab = t.closest('[data-ap-tab]')
    if (tab) { selectTab(tab.dataset.apTab); return }
    var goto = t.closest('[data-ap-goto-tab]')
    if (goto) { selectTab(goto.dataset.apGotoTab); return }
    var rangeBtn = t.closest('[data-ap-daily-range]')
    if (rangeBtn) {
      var range = rangeBtn.dataset.apDailyRange
      if (range && range !== state.dailyRange) { state.dailyRange = range; loadDaily(range) }
      return
    }
    if (t.closest('[data-ap-daily-retry]')) { loadDaily(state.dailyRange); return }
    var conv = t.closest('[data-ap-convert]')
    if (conv) { openConvert(conv.dataset.apConvert); return }
    if (t.closest('[data-ap-convert-cancel]')) { if (ui.convert) { ui.convert = null; render() } return }
    if (t.closest('[data-ap-convert-confirm]')) { convertConfirm(); return }
    if (t.closest('[data-ap-ai-retry]')) { ensureAi(true); return }
    if (t.closest('[data-ap-ai-save]')) { aiSave(); return }
    if (t.closest('[data-ap-ai-reset-prompt]')) { aiResetPrompt(); return }
    var a
    if ((a = t.closest('[data-ap-approve]'))) { approve(a.dataset.apApprove); return }
    if ((a = t.closest('[data-ap-reject]'))) { reject(a.dataset.apReject); return }
    if ((a = t.closest('[data-ap-save-wish]'))) { saveWish(a.dataset.apSaveWish); return }
    if ((a = t.closest('[data-ap-gen-progress]'))) { genProgress(a.dataset.apGenProgress); return }
    if ((a = t.closest('[data-ap-merge-open]'))) { ui.mergeFor = ui.mergeFor === a.dataset.apMergeOpen ? null : a.dataset.apMergeOpen; render(); return }
    if ((a = t.closest('[data-ap-merge-confirm]'))) { mergeConfirm(a.dataset.apMergeConfirm); return }
    if (t.closest('[data-ap-merge-cancel]')) { ui.mergeFor = null; render(); return }
    if ((a = t.closest('[data-ap-unmerge]'))) { unmerge(a.dataset.apUnmerge); return }
    if ((a = t.closest('[data-ap-add-child]'))) {
      ui.newProgress.parentId = String(a.dataset.apAddChild)
      render()
      var form = appEl.querySelector('.wp-admin-form')
      if (form && form.scrollIntoView) form.scrollIntoView({ block: 'start', behavior: 'smooth' })
      var input = document.getElementById('wp-new-prog-title')
      if (input) { try { input.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
      return
    }
    if (t.closest('[data-ap-add-progress]')) { addProgress(); return }
    if ((a = t.closest('[data-ap-save-progress]'))) { saveProgress(a.dataset.apSaveProgress); return }
    if ((a = t.closest('[data-ap-delete-progress]'))) { deleteProgress(a.dataset.apDeleteProgress); return }
  })

  rootEl.addEventListener('input', function (ev) {
    var t = ev.target
    if (!(t instanceof HTMLElement)) return
    if (t.dataset.apRejectReason) { ui.rejectReasons[t.dataset.apRejectReason] = t.value; return }
    if (t.dataset.apWishReason) { ui.wishReasons[t.dataset.apWishReason] = t.value; return }
    if (t.dataset.apNewProgress) { ui.newProgress[t.dataset.apNewProgress] = t.value }
    if (t.dataset.apConvertField && ui.convert) { ui.convert[t.dataset.apConvertField] = t.value }
  })
  rootEl.addEventListener('change', function (ev) {
    var t = ev.target
    if (!(t instanceof HTMLElement)) return
    if (t.dataset.apStatus) {
      var row = t.closest('[data-ap-wish-row]')
      var reasonInput = row ? row.querySelector('[data-ap-wish-reason="' + t.dataset.apStatus + '"]') : null
      if (reasonInput) reasonInput.hidden = t.value !== 'rejected'
      return
    }
    if (t.dataset.apNewProgress === 'status' || t.dataset.apNewProgress === 'parentId') ui.newProgress[t.dataset.apNewProgress] = t.value
    if (t.dataset.apConvertField && ui.convert) ui.convert[t.dataset.apConvertField] = t.value
  })
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && ui.convert) { ui.convert = null; render() }
  })
  window.addEventListener('hashchange', function () {
    var key = String(location.hash || '').replace(/^#\/?/, '').split(/[?&/]/)[0]
    if (key.indexOf('tab=') === 0) key = key.slice(4)
    if (TAB_KEYS.indexOf(key) >= 0 && key !== ui.tab) selectTab(key)
  })

  // Debug / verification hook (read-only)
  window.__werdenAdminPage = { get state() { return state }, get ui() { return ui }, reload: load, reloadDaily: function () { return loadDaily(state.dailyRange) } }

  render()
  load()
  if (ui.tab === 'daily') loadDaily(state.dailyRange)
})()
