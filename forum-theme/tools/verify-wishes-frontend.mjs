// Headless-Chrome verification for the v1.3.0 production frontend (extension/js/wishes-progress.js + assets/wishes-progress.css).
// Boots harness.html against an in-memory mock of /api/werden/... (same JSON contract as the PHP backend) and drives
// real mouse events through CDP. No Flarum / PHP needed.
// Usage: node forum-theme/tools/verify-wishes-frontend.mjs
// Optional: WISHES_SHOTS_DIR=<dir> to choose where screenshots + verify-live-report.json are written.
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const extDir = resolve(here, '..', 'extension')
const themeDir = resolve(here, '..', 'theme')
const outDir = resolve(process.env.WISHES_SHOTS_DIR || join(here, 'wishes-live-screenshots'))
mkdirSync(outDir, { recursive: true })
// W728: Flarum compiles extension CSS with LESS (less.php). Mixed-unit CSS min() must be Less-escaped
// as ~"min(...)" in the source; browsers only understand the compiled output, so the harness serves
// the LESS-unescaped form (what Flarum's compiled forum.css contains).
const lessUnescape = (css) => css.replace(/~"((?:[^"\\]|\\.)*)"/g, '$1')
const chromeLib = process.env.OIL_CHROME_LIB || 'C:/Users/26030/.agents/skills/oil-ui/scripts/chrome.mjs'
if (!existsSync(chromeLib)) throw new Error('OIL_CHROME_LIB not found: ' + chromeLib)

// ————————————————————————————————————————————————————————
// Mock backend (mirrors the PHP API contract)
// ————————————————————————————————————————————————————————
const USERS = {
  1: { name: 'Werden 团队', avatar: null, admin: true },
  10: { name: '陈予安', avatar: null, admin: false },
  11: { name: '林知远', avatar: null, admin: false },
  12: { name: '周以宁', avatar: null, admin: false },
}
const ROLES = {
  guest: { id: null, is_guest: true, can_manage: false, is_admin: false },
  member: { id: 10, is_guest: false, can_manage: false, is_admin: false },
  member2: { id: 11, is_guest: false, can_manage: false, is_admin: false },
  admin: { id: 1, is_guest: false, can_manage: true, is_admin: true },
}
const csrf = 'harness-csrf'
const stats = { writes: 0, csrfFailures: 0, lastBody: null, adminStateGets: 0, lastAiSettings: null }
// W729 mock of /api/werden/admin/ai-review/* (contract mirrors AiReviewStateController / AiReviewService::state()).
const AI_DEFAULT_PROMPT = '你是 Werden Science 科研社区的内容合规审查员。只输出 JSON：{"compliant": boolean, "category": string, "reason": string}。不要误拦正常学术讨论与科研用语。'
const aiSettings = { enabled: true, prompt: null, daily_limit: 300, timeout: 8 }
const aiLogs = [
  { id: 1, created_at: '2026-12-28T04:00:00Z', user_id: 12, username: '周以宁', discussion_id: 24, kind: 'reply', title: 'Windows 安装后 Desktop 插件页一直转圈', excerpt: '已定位到代理设置问题，更新后恢复。', result: 'passed', category: '无', reason: '内容合规', error_code: null, error: null, called: true, model: 'deepseek-chat', connection: 'deepseek', latency_ms: 812 },
  { id: 2, created_at: '2026-12-28T04:05:00Z', user_id: 10, username: '陈予安', discussion_id: null, kind: 'discussion', title: '低价代写论文与刷单兼职', excerpt: '加微信 abc123 代写论文包过，还有刷单返现。', result: 'rejected', category: '广告引流', reason: '包含站外联系方式与代写广告', error_code: null, error: null, called: true, model: 'deepseek-chat', connection: 'deepseek', latency_ms: 940 },
  { id: 3, created_at: '2026-12-28T04:10:00Z', user_id: 11, username: '林知远', discussion_id: 24, kind: 'reply', title: 'GPU 显存不够怎么办', excerpt: '跑 7B 模型时显存不够，想问问有没有量化方案。', result: 'error', category: null, reason: null, error_code: 'api_error', error: 'cURL error 28: Operation timed out', called: true, model: null, connection: 'deepseek', latency_ms: 8000 },
]
function aiStatePayload() {
  const results = { passed: '通过', rejected: '驳回', error: '错误放行', limit: '超限放行', unconfigured: '未配置放行' }
  const summary = { passed: 0, rejected: 0, error: 0, limit: 0, unconfigured: 0 }
  for (const l of aiLogs) summary[l.result] = (summary[l.result] || 0) + 1
  const calls = aiLogs.filter((l) => l.called).length
  const fmt = (l) => ({ ...l, result_label: results[l.result] || l.result, kind_label: l.kind === 'discussion' ? '新主题' : '回复' })
  return {
    feature_key: 'werden-science-theme.ai-review',
    settings: { enabled: aiSettings.enabled, prompt: aiSettings.prompt || AI_DEFAULT_PROMPT, default_prompt: AI_DEFAULT_PROMPT, prompt_is_custom: !!aiSettings.prompt, daily_limit: aiSettings.daily_limit, timeout: aiSettings.timeout, max_prompt_length: 4000, limits: { daily_limit: [1, 5000], timeout: [3, 30] } },
    today: { date: '2026-12-28', calls, limit: aiSettings.daily_limit, remaining: Math.max(0, aiSettings.daily_limit - calls), summary },
    ai: { available: false, feature_enabled: true, connection: null, model: null, reason: '尚未配置 AI 连接：请到 Flarum 后台 → AI → Connections 添加 DeepSeek 官方 API Key，并设置默认连接。' },
    logs: aiLogs.slice().reverse().map(fmt),
    recent_errors: aiLogs.slice().reverse().filter((l) => ['error', 'limit', 'unconfigured'].includes(l.result)).map(fmt),
    labels: { results, kinds: { discussion: '新主题', reply: '回复' } },
  }
}
let actorRole = 'member'
let nextWishId = 100
let nextProgressId = 20
const ts = '2026-12-28T03:00:00Z'
const progress = [
  { id: 1, title: '论坛主题「期刊目次」v1.2.8', note: '纸面卡片列表、纸底刊头、深色与高对比模式。', status: 'done', parent_id: null, wish_id: null, position: 1 },
  { id: 2, title: 'UI美化（第一批）', note: '', status: 'planned', parent_id: null, wish_id: null, position: 2 },
  { id: 3, title: '输入框UI美化', note: '', status: 'planned', parent_id: 2, wish_id: null, position: 3 },
  { id: 4, title: '能力目录、能力市场、工坊卡片的界面层级以及布局统一设计，以及卡片统一设计', note: '', status: 'planned', parent_id: 2, wish_id: null, position: 4 },
  { id: 5, title: '论坛无需重复显示LOGO', note: '', status: 'planned', parent_id: 2, wish_id: null, position: 5 },
  { id: 6, title: 'LOGO需要换成最新的（参考文件在用户本机 E:\\Download\\Logo-WerdenAI-横版-浅色底用.html；这只是条目备注，原型不用改 LOGO）', note: '', status: 'planned', parent_id: 2, wish_id: null, position: 6 },
  { id: 7, title: '其他待开发问题：各个子智能体可以使用本机Agent，并且设计好菜单选择UI', note: '', status: 'unscheduled', parent_id: null, wish_id: null, position: 7 },
  { id: 8, title: '在论坛里加一个愿望清单和开发进度', note: '想提的建议能公开看到进展，也清楚官方做没做。', status: 'in_progress', parent_id: null, wish_id: 13, position: 8 },
]
const wishes = [
  { id: 11, title: '帖子里的 PDF 附件能直接预览', description: '不用下载就能翻页看论文或补充材料，阅读体验会更顺畅。', status: 'observing', user_id: 11, reject_reason: null, merged_into_id: null, votes: [10], created_at: ts },
  { id: 12, title: '收藏帖子并按标签筛选', description: '收藏之后能按标签找回来，不用翻浏览记录。', status: 'observing', user_id: 12, reject_reason: null, merged_into_id: null, votes: [], created_at: ts },
  { id: 13, title: '在论坛里加一个愿望清单和开发进度', description: '想提的建议能公开看到进展，也清楚官方做没做。', status: 'in_progress', user_id: 10, reject_reason: null, merged_into_id: null, votes: [11, 12], created_at: ts },
  { id: 14, title: '在论坛内开放本地账号注册', description: '没有科研账号也能先注册一个论坛账号。', status: 'rejected', user_id: 11, reject_reason: '论坛只认科研账号（Keycloak），不提供本地注册或密码登录。', merged_into_id: null, votes: [12], created_at: ts },
  { id: 15, title: '愿望清单支持按热度排序', description: '票数高的愿望能排到前面，方便看大家最关心什么。', status: 'pending', user_id: 10, reject_reason: null, merged_into_id: null, votes: [], created_at: ts },
  { id: 16, title: '论坛支持帖子定时发布', description: '写好帖子可以约时间自动发布。', status: 'pending', user_id: 11, reject_reason: null, merged_into_id: null, votes: [], created_at: ts },
]
const today = { 10: 1, 11: 1, 12: 0, 1: 0 }

const role = () => ROLES[actorRole]
const findWish = (id) => wishes.find((w) => w.id === Number(id))
const findProgress = (id) => progress.find((p) => p.id === Number(id))
const iso = (s) => s
const wishDto = (w) => {
  const r = role()
  const counts = Array.isArray(w.votes) ? w.votes.length : Number(w.votes) || 0
  return {
    id: w.id, title: w.title, description: w.description, status: w.status, reject_reason: w.reject_reason || null,
    merged_into_id: w.merged_into_id || null, submitter_id: w.user_id, submitter_name: USERS[w.user_id]?.name || '用户',
    submitter_avatar: USERS[w.user_id]?.avatar || null, submitter_is_admin: !!USERS[w.user_id]?.admin,
    votes: counts, voted: r.id != null && Array.isArray(w.votes) && w.votes.includes(r.id), created_at: w.created_at || ts, updated_at: w.created_at || ts,
  }
}
const progressDto = (p) => ({ id: p.id, title: p.title, note: p.note || '', status: p.status, parent_id: p.parent_id ?? null, wish_id: p.wish_id ?? null, position: p.position ?? 0, created_at: ts, updated_at: ts })
const meta = () => {
  const r = role()
  const u = r.id != null ? USERS[r.id] : null
  return {
    meta: {
      actor: { id: r.id, name: u ? u.name : '', avatar: null, is_guest: !!r.is_guest, is_admin: !!r.is_admin, can_manage: !!r.can_manage },
      today_count: r.id != null ? (today[r.id] || 0) : 0, day_limit: 3,
    },
  }
}
const ensureLinked = (w) => {
  const map = { planned: 'planned', in_progress: 'in_progress', shipped: 'done' }
  const target = map[w.status]
  const existing = progress.find((p) => p.wish_id === w.id)
  if (!target) {
    if (existing) { for (const p of progress.filter((x) => x.parent_id === existing.id)) progress.splice(progress.indexOf(p), 1); progress.splice(progress.indexOf(existing), 1) }
    return
  }
  if (existing) { existing.status = target; return }
  progress.push({ id: nextProgressId++, title: w.title, note: w.description, status: target, parent_id: null, wish_id: w.id, position: progress.length + 1 })
}
const json = (res, status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)) }

function handleApi(req, res, pathname, body) {
  const r = role()
  const method = req.method
  if (method !== 'GET' && req.headers['x-csrf-token'] !== csrf) { stats.csrfFailures++; return json(res, 403, { error: 'CSRF_MISMATCH', message: 'CSRF token did not match' }) }
  if (method !== 'GET') { stats.writes++; stats.lastBody = body }
  let m
  // public reads
  if (method === 'GET' && pathname === '/api/werden/wishes') {
    const pub = wishes.filter((w) => w.status !== 'pending' && !w.merged_into_id)
    const mine = r.id != null ? wishes.filter((w) => w.status === 'pending' && w.user_id === r.id) : []
    return json(res, 200, { ...meta(), wishes: pub.map(wishDto), mine: mine.map(wishDto) })
  }
  if (method === 'GET' && pathname === '/api/werden/progress') {
    return json(res, 200, { progress: [...progress].sort((a, b) => a.position - b.position || a.id - b.id).map(progressDto) })
  }
  // member writes
  if (method === 'POST' && pathname === '/api/werden/wishes') {
    if (r.is_guest) return json(res, 401, { error: 'AUTH_REQUIRED', message: '登录科研账号后才能提交愿望。' })
    const title = String(body.title || '').trim()
    const desc = String(body.description || '').trim()
    if ([...title].length < 2 || [...title].length > 40) return json(res, 422, { error: 'INVALID_TITLE', message: [...title].length < 2 ? '请填写愿望名（至少 2 个字）。' : '愿望名最多 40 个字。' })
    if ([...desc].length < 4 || [...desc].length > 80) return json(res, 422, { error: 'INVALID_DESCRIPTION', message: [...desc].length < 4 ? '请用一句话说明这个愿望（至少 4 个字）。' : '一句话说明最多 80 个字。' })
    if ((today[r.id] || 0) >= 3) return json(res, 422, { error: 'DAILY_LIMIT', message: '今天已提交 3 条愿望，明天再来。' })
    const w = { id: nextWishId++, title, description: desc, status: 'pending', user_id: r.id, reject_reason: null, merged_into_id: null, votes: [], created_at: new Date().toISOString() }
    wishes.push(w); today[r.id] = (today[r.id] || 0) + 1
    return json(res, 200, { wish: wishDto(w), ...meta() })
  }
  if ((m = pathname.match(/^\/api\/werden\/wishes\/(\d+)\/vote$/)) && (method === 'POST' || method === 'DELETE')) {
    if (r.is_guest) return json(res, 401, { error: 'AUTH_REQUIRED', message: '登录科研账号后才能投票' })
    const w = findWish(m[1]); if (!w || w.status === 'pending' || w.merged_into_id) return json(res, 404, { error: 'WISH_NOT_FOUND', message: '愿望不存在或已不可见。' })
    if (!Array.isArray(w.votes)) w.votes = []
    if (method === 'POST') { if (!w.votes.includes(r.id)) w.votes.push(r.id) } else { w.votes = w.votes.filter((x) => x !== r.id) }
    return json(res, 200, { id: w.id, votes: w.votes.length, voted: w.votes.includes(r.id) })
  }
  // admin
  if (pathname.startsWith('/api/werden/admin')) {
    if (r.is_guest) return json(res, 401, { error: 'AUTH_REQUIRED', message: '请先登录科研账号。' })
    if (!r.can_manage) return json(res, 403, { error: 'FORBIDDEN', message: '需要管理员权限。' })
  }
  if (method === 'GET' && pathname === '/api/werden/admin/state') {
    stats.adminStateGets++
    return json(res, 200, { ...meta(), pending: wishes.filter((w) => w.status === 'pending').map(wishDto), wishes: wishes.filter((w) => w.status !== 'pending').map(wishDto), progress: progress.map(progressDto) })
  }
  if ((m = pathname.match(/^\/api\/werden\/admin\/wishes\/(\d+)\/approve$/)) && method === 'POST') {
    const w = findWish(m[1]); if (!w || w.status !== 'pending') return json(res, 422, { error: 'INVALID_STATUS', message: '只有待审核的愿望可以通过。' })
    w.status = 'observing'; return json(res, 200, { wish: wishDto(w) })
  }
  if ((m = pathname.match(/^\/api\/werden\/admin\/wishes\/(\d+)\/reject$/)) && method === 'POST') {
    const w = findWish(m[1]); if (!w || w.status !== 'pending') return json(res, 422, { error: 'INVALID_STATUS', message: '只有待审核的愿望可以拒绝。' })
    if (!String(body.reason || '').trim()) return json(res, 422, { error: 'INVALID_REASON', message: '拒绝时必须写明理由。' })
    w.status = 'rejected'; w.reject_reason = String(body.reason).trim(); return json(res, 200, { wish: wishDto(w) })
  }
  if ((m = pathname.match(/^\/api\/werden\/admin\/wishes\/(\d+)$/)) && method === 'PATCH') {
    const w = findWish(m[1]); if (!w || w.status === 'pending' || w.merged_into_id) return json(res, 422, { error: 'INVALID_STATUS', message: '状态不能修改。' })
    if (!['observing', 'planned', 'in_progress', 'shipped', 'rejected'].includes(body.status)) return json(res, 422, { error: 'INVALID_STATUS', message: '无效的愿望状态。' })
    if (body.status === 'rejected' && !String(body.reject_reason || '').trim()) return json(res, 422, { error: 'INVALID_REASON', message: '拒绝时必须写明理由。' })
    w.status = body.status; w.reject_reason = body.status === 'rejected' ? String(body.reject_reason).trim() : null; ensureLinked(w)
    return json(res, 200, { wish: wishDto(w) })
  }
  if ((m = pathname.match(/^\/api\/werden\/admin\/wishes\/(\d+)\/merge$/))) {
    const w = findWish(m[1]); if (!w) return json(res, 404, { error: 'WISH_NOT_FOUND', message: '愿望不存在或已不可见。' })
    if (method === 'POST') { const target = findWish(body.into_id); if (!target || target.id === w.id || target.merged_into_id) return json(res, 422, { error: 'INVALID_MERGE', message: '不能合并到该愿望。' }); w.merged_into_id = target.id }
    if (method === 'DELETE') w.merged_into_id = null
    return json(res, 200, { wish: wishDto(w) })
  }
  if (method === 'POST' && pathname === '/api/werden/admin/progress') {
    const title = String(body.title || '').trim(); if ([...title].length < 2) return json(res, 422, { error: 'INVALID_TITLE', message: '请填写进度条目标题（至少 2 个字）。' })
    const parentId = body.parent_id != null ? Number(body.parent_id) : null
    if (parentId != null) { const parent = findProgress(parentId); if (!parent || parent.parent_id != null) return json(res, 422, { error: 'INVALID_PARENT', message: '最多支持两级：只能挂在顶级大类下。' }) }
    const p = { id: nextProgressId++, title, note: String(body.note || '').trim(), status: body.status || 'planned', parent_id: parentId, wish_id: null, position: progress.length + 1 }
    progress.push(p); return json(res, 200, { item: progressDto(p) })
  }
  if ((m = pathname.match(/^\/api\/werden\/admin\/progress\/(\d+)$/))) {
    const p = findProgress(m[1]); if (!p) return json(res, 404, { error: 'PROGRESS_NOT_FOUND', message: '进度条目不存在。' })
    if (method === 'PATCH') {
      if (body.title !== undefined) p.title = String(body.title).trim()
      if (body.note !== undefined) p.note = String(body.note).trim()
      if (body.status !== undefined) p.status = body.status
      if (body.parent_id !== undefined) p.parent_id = body.parent_id != null ? Number(body.parent_id) : null
      if (p.wish_id) { const w = findWish(p.wish_id); const map = { done: 'shipped', in_progress: 'in_progress', planned: 'planned', unscheduled: 'planned' }; if (w && map[p.status]) w.status = map[p.status] }
      return json(res, 200, { item: progressDto(p), progress: progress.map(progressDto) })
    }
    if (method === 'DELETE') {
      const ids = [p.id, ...progress.filter((x) => x.parent_id === p.id).map((x) => x.id)]
      for (const id of ids) { const rel = progress.find((x) => x.id === id); if (rel && rel.wish_id) { const w = findWish(rel.wish_id); if (w && ['in_progress', 'shipped'].includes(w.status)) w.status = 'planned' } }
      for (const id of ids) { const idx = progress.findIndex((x) => x.id === id); if (idx >= 0) progress.splice(idx, 1) }
      return json(res, 200, { deleted: ids.length, wishes_updated: 0, progress: progress.map(progressDto) })
    }
  }
  // W729 AI review admin endpoints (admin guard above already enforced 401/403)
  if (method === 'GET' && pathname === '/api/werden/admin/ai-review/state') {
    return json(res, 200, aiStatePayload())
  }
  if (method === 'PATCH' && pathname === '/api/werden/admin/ai-review/settings') {
    const b = body || {}
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean') return json(res, 422, { error: 'INVALID_SETTINGS', message: '总开关必须是布尔值。' })
    if (b.daily_limit !== undefined) { const n = Number(b.daily_limit); if (!Number.isInteger(n) || n < 1 || n > 5000) return json(res, 422, { error: 'INVALID_SETTINGS', message: '每日调用上限必须是 1–5000 之间的整数。' }); aiSettings.daily_limit = n }
    if (b.timeout !== undefined) { const n = Number(b.timeout); if (!Number.isInteger(n) || n < 3 || n > 30) return json(res, 422, { error: 'INVALID_SETTINGS', message: '调用超时必须是 3–30 秒之间的整数。' }); aiSettings.timeout = n }
    if (b.prompt !== undefined) { if (typeof b.prompt !== 'string' || !b.prompt.trim()) return json(res, 422, { error: 'INVALID_SETTINGS', message: '审查提示词不能为空。' }); const p = b.prompt.trim(); if ([...p].length > 4000) return json(res, 422, { error: 'INVALID_SETTINGS', message: '审查提示词最多 4000 个字符。' }); aiSettings.prompt = p === AI_DEFAULT_PROMPT ? null : p }
    if (b.enabled !== undefined) aiSettings.enabled = b.enabled
    stats.lastAiSettings = b
    return json(res, 200, aiStatePayload())
  }
  if (method === 'POST' && pathname === '/api/werden/admin/ai-review/reset-prompt') {
    aiSettings.prompt = null
    return json(res, 200, aiStatePayload())
  }
  return json(res, 404, { error: 'NOT_FOUND', message: '接口不存在。' })
}

// ————————————————————————————————————————————————————————
// Static + mock server
// ————————————————————————————————————————————————————————
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' }
const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://x')
    const pathname = decodeURIComponent(url.pathname)
    if (pathname === '/api/test/actor' && req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => { try { const b = JSON.parse(raw || '{}'); if (!ROLES[b.role]) return json(res, 400, { error: 'BAD_ROLE' }); actorRole = b.role; json(res, 200, { role: actorRole }) } catch (e) { json(res, 400, { error: 'BAD_JSON' }) } })
      return
    }
    if (pathname.startsWith('/api/werden/')) {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        let body = {}
        try { body = raw ? JSON.parse(raw) : {} } catch (e) { return json(res, 400, { error: 'BAD_JSON', message: '请求格式错误' }) }
        try { handleApi(req, res, pathname, body) } catch (e) { json(res, 500, { error: 'MOCK_ERROR', message: String(e && e.message) }) }
      })
      return
    }
    if (pathname === '/admin-harness.html') {
      // Mirror AdminPageController::handle(): substitute the same placeholders with the real template + assets.
      const read = (rel) => readFileSync(join(extDir, rel), 'utf8')
      const config = JSON.stringify({ api: '/api/werden', csrf, forumUrl: '/', adminUrl: '/admin#/', pageUrl: '/admin/werden' }).replace(/</g, '\\u003c')
      const html = read('views/admin-page.html')
        .replace('{{css}}', () => lessUnescape(read('assets/wishes-progress.css')))
        .replace('{{adminCss}}', () => read('assets/wishes-admin-page.css'))
        .replace('{{config}}', () => config)
        .replace('{{js}}', () => read('js/wishes-admin-page.js'))
        .replace(/\{\{forumUrl\}\}/g, '/')
        .replace(/\{\{adminUrl\}\}/g, '/admin#/')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(html)
      return
    }
    const map = {
      '/': ['harness.html', join(extDir, 'tests/frontend/harness.html')],
      '/harness.html': ['harness.html', join(extDir, 'tests/frontend/harness.html')],
      '/wishes-progress.css': ['wishes-progress.css', join(extDir, 'assets/wishes-progress.css')],
      '/wishes-progress.js': ['wishes-progress.js', join(extDir, 'js/wishes-progress.js')],
      '/forum-tokens.css': ['forum-tokens.css', join(themeDir, 'forum-tokens.css')],
    }
    const hit = map[pathname]
    if (!hit || !existsSync(hit[1])) { res.writeHead(404); res.end('not found'); return }
    res.writeHead(200, { 'content-type': mime[extname(hit[0])] || 'application/octet-stream', 'cache-control': 'no-store' })
    const body = readFileSync(hit[1])
    res.end(pathname === '/wishes-progress.css' ? lessUnescape(body.toString('utf8')) : body)
  } catch (e) { res.writeHead(500); res.end(String(e)) }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const origin = `http://127.0.0.1:${server.address().port}`

const { createChrome } = await import(new URL(`file:///${chromeLib}`).href)
const browser = createChrome({ prefix: 'wishes-live-' })
const wsUrl = await browser.launch()
let ws; let seq = 0
const pending = new Map()
await new Promise((ok, no) => { ws = new WebSocket(wsUrl); ws.onopen = ok; ws.onerror = no })
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
  const id = ++seq
  const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); no(new Error(`${method}: CDP timeout`)) } }, 20000)
  pending.set(id, (m) => { clearTimeout(timer); return m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result) })
  ws.send(JSON.stringify({ id, method, params, sessionId }))
})
const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
const S = (m, p) => send(m, p, sessionId)
await S('Page.enable'); await S('Runtime.enable')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const evaluate = async (expr) => {
  const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600))
  return r.result.value
}
const waitFor = async (expr, ms = 8000) => { const t = Date.now(); let last; while (Date.now() - t < ms) { try { if (await evaluate(expr)) return true } catch (e) { last = e } await sleep(80) } throw new Error('timeout: ' + expr + (last ? ' (' + last.message.slice(0, 80) + ')' : '')) }
const setViewport = async (width, height, mobile = false, dpr = 1) => { await S('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile }); await sleep(200) }
const report = { generatedAt: new Date().toISOString(), steps: {}, screenshots: [] }
const check = (name, okBool, detail) => { report.steps[name] = { ok: Boolean(okBool), ...(detail === undefined ? {} : { detail }) }; console.log(`${okBool ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : '  ' + JSON.stringify(detail)}`) }
const shot = async (name) => { const { data } = await S('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(outDir, name), Buffer.from(data, 'base64')); report.screenshots.push(name) }
const rectOf = (sel) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`)
const hover = async (sel) => { const r = await rectOf(sel); if (!r) throw new Error('no element ' + sel); await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y }); await sleep(150) }
const moveAway = async () => { await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 420 }); await sleep(120) }
const click = async (sel) => { const r = await rectOf(sel); if (!r) throw new Error('no element to click: ' + sel); await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y }); await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 }); await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 }); await sleep(220) }
const clickPoint = async (x, y) => { await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await S('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); await sleep(200) }
const fill = async (sel, value) => { await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no field ' + ${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`); await sleep(80) }
const setSelect = async (sel, value) => { await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no select ' + ${JSON.stringify(sel)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`); await sleep(80) }
const text = (sel) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return el ? el.textContent.trim() : null })()`)

await setViewport(1440, 900, false, 1)
await S('Page.navigate', { url: origin + '/harness.html' })
await waitFor(`!!(window.__werdenWishes && window.__werdenWishes.state.loaded && document.querySelector('#wp-progress-panel .wp-title'))`)
await evaluate(`localStorage.clear(); true`)
await sleep(500)

// ——— 1. CSS LESS compatibility (W728) + boot / progress panel / layering ———
{
  const cssSrc = readFileSync(join(extDir, 'assets/wishes-progress.css'), 'utf8')
  // Ignore comments when scanning for Less-evaluated functions (keep line numbers for diagnostics).
  const stripped = cssSrc.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const escapedMin = (stripped.match(/~"min\(/g) || []).length
  const bareMin = stripped.split('\n').map((l, i) => ({ line: i + 1, text: l.replace(/~"(?:[^"\\]|\\.)*"/g, '') })).filter((x) => /\b(min|max|clamp)\s*\(/.test(x.text))
  const compiled = lessUnescape(stripped)
  const compiledHasPanelMin = compiled.includes('--wp-panel-w: min(400px, 25vw);')
  check('live-css-less-escaped-min', escapedMin === 5 && bareMin.length === 0 && compiledHasPanelMin && !compiled.includes('~"'), { escapedMin, bareMin, compiledHasPanelMin })
}
const boot = await evaluate(`(() => {
  const panel = document.querySelector('#wp-progress-panel');
  const tab = document.querySelector('#wp-progress-tab');
  const wt = document.querySelector('#wp-wish-tab');
  const tr = tab.getBoundingClientRect(), pr = panel.getBoundingClientRect(), wr = wt.getBoundingClientRect();
  const hit = document.elementFromPoint(tr.left + tr.width / 2, tr.top + tr.height / 2);
  const whit = document.elementFromPoint(wr.left + wr.width / 2, wr.top + wr.height / 2);
  const cs = (el) => getComputedStyle(el);
  return {
    progressOpen: panel.dataset.open, wishOpen: document.querySelector('#wp-wish-panel').dataset.open,
    panelZ: parseInt(cs(panel).zIndex, 10), tabZ: parseInt(cs(tab).zIndex, 10),
    coversTab: pr.left <= tr.left + 0.5 && pr.right >= tr.right - 0.5 && pr.top <= tr.top + 0.5 && pr.bottom >= tr.bottom - 0.5,
    hitInPanel: !!(hit && panel.contains(hit)), wishTabHit: !!(whit && (whit === wt || wt.contains(whit))),
    tabCentered: Math.abs((tr.top + tr.bottom) / 2 - window.innerHeight / 2) <= 1.5,
    width: Math.round(pr.width), vw: window.innerWidth,
    summary: (panel.querySelector('[data-wp-progress-total]') || {}).textContent.replace(/\s+/g, ''),
    subtitle: (panel.querySelector('[data-wp-progress-subtitle]') || {}).textContent,
    segs: Array.from(panel.querySelectorAll('[data-progress-seg]')).map(s => ({ key: s.dataset.progressSeg, count: s.dataset.count, w: +s.getBoundingClientRect().width.toFixed(1), bg: cs(s).backgroundColor })),
    legend: Array.from(panel.querySelectorAll('[data-progress-legend]')).map(l => l.textContent.trim()),
    groups: Array.from(panel.querySelectorAll('[data-progress-group]')).map(g => g.dataset.progressGroup + ':' + g.querySelector('.wp-group-count').textContent),
  };
})()`)
check('live-boot-progress-auto-open-and-covers-tab', boot.progressOpen === 'true' && boot.wishOpen === 'false' && boot.panelZ > boot.tabZ && boot.coversTab && boot.hitInPanel && boot.wishTabHit && boot.tabCentered, { ...boot, segs: undefined })
check('live-progress-summary-multibar-legend', boot.summary === '1/8' && boot.subtitle === '已完成 1 · 共 8 项' && boot.segs.length === 4 && JSON.stringify(boot.segs.map(s => s.key)) === JSON.stringify(['done', 'in_progress', 'planned', 'unscheduled']) && JSON.stringify(boot.segs.map(s => s.count)) === JSON.stringify(['1', '1', '5', '1']) && new Set(boot.segs.map(s => s.bg)).size === 4 && JSON.stringify(boot.legend) === JSON.stringify(['已完成1', '正在开发1', '计划开发5', '还没排期1']) && JSON.stringify(boot.groups) === JSON.stringify(['done:1', 'in_progress:1', 'planned:5', 'unscheduled:1']), { summary: boot.summary, subtitle: boot.subtitle, segs: boot.segs, legend: boot.legend, groups: boot.groups })
check('live-panel-width-quarter-screen', boot.width === 360 && boot.vw === 1440, { width: boot.width, vw: boot.vw })

// tree: parent id=2 with 4 children, collapse/expand
const tree = await evaluate(`(() => { const t = document.querySelector('#wp-progress-panel [data-progress-toggle="2"]'); const kids = Array.from(document.querySelectorAll('#wp-progress-panel [data-progress-children="2"] .wp-item-title')).map(x => x.textContent); return { expanded: t ? t.getAttribute('aria-expanded') : null, kids, count: (t ? t.querySelector('.wp-tree-count').textContent : '') }; })()`)
check('live-progress-tree-parent-children', tree.expanded === 'true' && tree.kids.length === 4 && tree.kids[0] === '输入框UI美化' && tree.kids[3].includes('E:\\Download\\Logo-WerdenAI-横版-浅色底用.html') && tree.count.includes('4'), tree)
await click('[data-progress-toggle="2"]'); await sleep(380)
const treeCollapsed = await evaluate(`(() => { const t = document.querySelector('[data-progress-toggle="2"]'); const f = document.querySelector('[data-progress-children="2"]'); return { expanded: t.getAttribute('aria-expanded'), h: Math.round(f.getBoundingClientRect().height) }; })()`)
check('live-progress-tree-collapse', treeCollapsed.expanded === 'false' && treeCollapsed.h < 2, treeCollapsed)
await click('[data-progress-toggle="2"]'); await sleep(380)
const treeExpanded = await evaluate(`(() => { const t = document.querySelector('[data-progress-toggle="2"]'); const f = document.querySelector('[data-progress-children="2"]'); return { expanded: t.getAttribute('aria-expanded'), h: Math.round(f.getBoundingClientRect().height), kids: f.querySelectorAll('[data-progress-node]').length }; })()`)
check('live-progress-tree-expand', treeExpanded.expanded === 'true' && treeExpanded.h > 60 && treeExpanded.kids === 4, treeExpanded)
await click('[data-progress-group-toggle="done"]'); await sleep(380)
check('live-progress-group-collapse', (await evaluate(`document.querySelector('[data-progress-group-toggle="done"]').getAttribute('aria-expanded') === 'false' && document.querySelector('[data-progress-group-body="done"]').getBoundingClientRect().height < 2`)) === true)
await click('[data-progress-group-toggle="done"]'); await sleep(380)
await evaluate(`(() => { const b = document.querySelector('#wp-progress-panel .wp-body'); if (b) b.scrollTop = 0; return true })()`)
await moveAway(); await sleep(200)
await shot('live-01-desktop-initial.png')

// ——— 2. wishlist hover / pin / compact cards ———
await hover('#wp-wish-tab'); await sleep(380)
check('live-wishlist-hover-opens-and-covers-tab', (await evaluate(`(() => { const p = document.querySelector('#wp-wish-panel'); const t = document.querySelector('#wp-wish-tab'); const pr = p.getBoundingClientRect(), tr = t.getBoundingClientRect(); const hit = document.elementFromPoint(tr.left + tr.width / 2, tr.top + tr.height / 2); return p.dataset.open === 'true' && pr.left <= tr.left + 0.5 && pr.top <= tr.top + 0.5 && pr.bottom >= tr.bottom - 0.5 && !!(hit && p.contains(hit)) })()`)) === true)
await click('#wp-wish-panel .wp-title'); await sleep(220)
const wishUi = await evaluate(`(() => {
  const panel = document.querySelector('#wp-wish-panel');
  const cards = Array.from(panel.querySelectorAll('.wp-wish[data-wish-id]'));
  const c = (id) => cards.find(x => x.dataset.wishId === id);
  const cs = (el) => getComputedStyle(el);
  const w11 = c('11'), w12 = c('12');
  const metrics = (el) => { if (!el) return null; const d = el.querySelector('.wp-wish-desc'); const v = el.querySelector('.wp-vote'); const t = el.querySelector('.wp-wish-title'); return { h: +el.getBoundingClientRect().height.toFixed(1), titleSize: parseFloat(cs(t).fontSize), descWS: d ? cs(d).whiteSpace : '', descH: d ? +d.getBoundingClientRect().height.toFixed(1) : 0, descClipped: d ? d.scrollWidth > d.clientWidth + 1 : false, voteW: v ? +v.getBoundingClientRect().width.toFixed(1) : 0, avatar: +el.querySelector('.wp-wish-avatar').getBoundingClientRect().width.toFixed(1), pressed: v ? v.getAttribute('aria-pressed') : null, count: v && v.querySelector('[data-wp-vote-count]') ? v.querySelector('[data-wp-vote-count]').textContent : null }; };
  const grp = (k) => { const g = panel.querySelector('[data-wish-group="' + k + '"]'); return g ? g.querySelectorAll('.wp-wish[data-wish-id]').length : null; };
  return {
    pinned: panel.querySelector('[data-wp-toggle-pin]').dataset.pinned,
    stats: (panel.querySelector('[data-wp-wish-stats]') || {}).textContent,
    groups: { pending: grp('pending'), observing: grp('observing'), in_progress: grp('in_progress'), rejected: grp('rejected') },
    cards: cards.length, w11: metrics(w11), w12: metrics(w12),
    zPanel: parseInt(cs(panel).zIndex, 10), zTab: parseInt(cs(document.querySelector('#wp-wish-tab')).zIndex, 10),
  };
})()`)
check('live-wishlist-pinned-and-stats', wishUi.pinned === 'true' && wishUi.stats === '共 5 项 · 已投 1 项' && wishUi.groups.pending === 1 && wishUi.groups.observing === 2 && wishUi.groups.in_progress === 1 && wishUi.groups.rejected === 1 && wishUi.zPanel > wishUi.zTab, { pinned: wishUi.pinned, stats: wishUi.stats, groups: wishUi.groups, z: [wishUi.zPanel, wishUi.zTab] })
check('live-wishlist-cards-compact', wishUi.w11 && wishUi.w11.h >= 56 && wishUi.w11.h <= 74 && wishUi.w11.titleSize === 14 && wishUi.w11.avatar === 30 && wishUi.w11.descWS === 'nowrap' && wishUi.w11.descH <= 20 && wishUi.w11.descClipped === true && wishUi.w11.voteW === 36 && wishUi.w11.pressed === 'true' && wishUi.w12.pressed === 'false' && wishUi.w12.count === '0', { w11: wishUi.w11, w12: wishUi.w12 })
await evaluate(`(() => { const b = document.querySelector('#wp-wish-panel .wp-body'); const g = document.querySelector('#wp-wish-panel [data-wish-group="observing"]'); if (b && g) b.scrollTop = Math.max(0, b.scrollTop + g.getBoundingClientRect().top - b.getBoundingClientRect().top - 4); return true })()`); await sleep(250)
await shot('live-02-desktop-wishlist-pinned.png')

// desc expand / collapse
await click('#wp-wish-panel .wp-wish[data-wish-id="11"] [data-wish-desc-toggle]'); await sleep(260)
const expanded = await evaluate(`(() => { const el = document.querySelector('#wp-wish-panel .wp-wish[data-wish-id="11"]'); const d = el.querySelector('.wp-wish-desc'); return { expanded: el.classList.contains('is-expanded'), aria: d.getAttribute('aria-expanded'), h: +el.getBoundingClientRect().height.toFixed(1), descH: +d.getBoundingClientRect().height.toFixed(1) }; })()`)
check('live-wish-desc-click-expands', expanded.expanded && expanded.aria === 'true' && expanded.descH > 28 && expanded.h > 78, expanded)
await click('#wp-wish-panel .wp-wish[data-wish-id="11"] [data-wish-desc-toggle]'); await sleep(260)
const collapsed = await evaluate(`(() => { const el = document.querySelector('#wp-wish-panel .wp-wish[data-wish-id="11"]'); return { expanded: el.classList.contains('is-expanded'), h: +el.getBoundingClientRect().height.toFixed(1) }; })()`)
check('live-wish-desc-click-collapses', !collapsed.expanded && collapsed.h <= 74, collapsed)

// ——— 3. vote POST/DELETE with CSRF ———
await click('#wp-wish-panel [data-wp-vote="12"]')
let afterVote = await evaluate(`(() => { const b = document.querySelector('#wp-wish-panel [data-wp-vote="12"]'); return { pressed: b.getAttribute('aria-pressed'), count: b.querySelector('[data-wp-vote-count]').textContent, votes: window.__werdenWishes.state.wishes.find(w => w.id === '12').votes.length } })()`)
check('live-vote-cast', afterVote.pressed === 'true' && afterVote.count === '1' && afterVote.votes === 1 && stats.writes >= 1 && stats.csrfFailures === 0, { ...afterVote, writes: stats.writes, csrfFailures: stats.csrfFailures })
await click('#wp-wish-panel [data-wp-vote="12"]'); await sleep(200)
afterVote = await evaluate(`(() => { const b = document.querySelector('#wp-wish-panel [data-wp-vote="12"]'); return { pressed: b.getAttribute('aria-pressed'), count: b.querySelector('[data-wp-vote-count]').textContent } })()`)
check('live-vote-cancel', afterVote.pressed === 'false' && afterVote.count === '0', afterVote)
check('live-csrf-header-always-sent', stats.csrfFailures === 0 && stats.writes >= 2, { writes: stats.writes, csrfFailures: stats.csrfFailures })

// ——— 4. search ———
await click('[data-wp-toggle-search]'); await sleep(250)
await fill('#wp-wish-search', 'PDF'); await sleep(300)
const filtered = await evaluate(`({ groups: Array.from(document.querySelectorAll('#wp-wish-panel [data-wish-group]')).map(g => g.dataset.wishGroup), cards: Array.from(document.querySelectorAll('#wp-wish-panel .wp-wish[data-wish-id]')).map(c => c.dataset.wishId), focused: document.activeElement === document.querySelector('#wp-wish-search') })`)
check('live-search-filters', JSON.stringify(filtered.groups) === JSON.stringify(['observing']) && JSON.stringify(filtered.cards) === JSON.stringify(['11']) && filtered.focused, filtered)
await click('#wp-wish-panel .wp-search-row [data-wp-clear-search]'); await sleep(220)
await click('#wp-wish-panel [data-wp-toggle-search]'); await sleep(220)

// ——— 5. submit modal ———
await click('[data-wp-action="open-submit"]'); await sleep(280)
check('live-submit-modal-opens', (await evaluate(`!!document.querySelector('.wp-modal') && document.querySelector('#wp-submit-title').textContent === '提交愿望'`)) === true)
await click('[data-wp-action="submit-wish"]'); await sleep(220)
check('live-submit-empty-validation', /请填写愿望名/.test(await text('[data-wp-submit-error]')) === true)
await fill('#wp-submit-name', '帖子支持导出为 Markdown'); await fill('#wp-submit-desc', '把自己写过的长帖存下来，方便整理进笔记。')
await click('[data-wp-action="submit-wish"]'); await sleep(700)
const afterSubmit = await evaluate(`(() => ({ modalGone: !document.querySelector('.wp-modal'), toast: document.querySelector('#wp-toast').textContent, pending: window.__werdenWishes.state.wishes.filter(w => w.status === 'pending' && w.submitterId === '10').length, stats: (document.querySelector('[data-wp-wish-stats]') || {}).textContent, lastBody: true }))()`)
check('live-submit-creates-pending', afterSubmit.modalGone && afterSubmit.pending === 2 && afterSubmit.stats === '共 6 项 · 已投 1 项' && /已提交/.test(afterSubmit.toast), afterSubmit)
check('live-submit-body-sanitized', stats.lastBody && stats.lastBody.title === '帖子支持导出为 Markdown' && stats.lastBody.description.length >= 4, stats.lastBody)

// ——— 6. guest read-only ———
await evaluate(`(async () => { await fetch('/api/test/actor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'guest' }) }); await window.__werdenWishes.refresh(); return true })()`)
await sleep(350)
const guestUi = await evaluate(`({ stats: (document.querySelector('[data-wp-wish-stats]') || {}).textContent, pendingSection: !!document.querySelector('#wp-wish-panel [data-wish-group="pending"]'), adminEntry: !!document.querySelector('#wp-wish-panel [data-wp-action="admin-open"]'), hint: (document.querySelector('#wp-wish-panel .wp-hint') || {}).textContent })`)
check('live-guest-readonly', guestUi.stats === '共 4 项 · 已投 0 项' && !guestUi.pendingSection && !guestUi.adminEntry && /登录科研账号/.test(guestUi.hint), guestUi)
await click('#wp-wish-panel [data-wp-vote="12"]'); await sleep(200)
check('live-guest-vote-blocked', /登录科研账号后才能投票/.test(await text('#wp-toast')) === true, { toast: await text('#wp-toast') })
await click('#wp-wish-panel [data-wp-action="open-submit"]'); await sleep(200)
check('live-guest-submit-blocked', (await evaluate(`!document.querySelector('.wp-modal')`)) === true && /登录科研账号后才能提交愿望/.test(await text('#wp-toast')) === true)

// ——— 7. forum admin shortcut + native /admin "Werden 管理" page (W726) ———
await evaluate(`(async () => { await fetch('/api/test/actor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'admin' }) }); await window.__werdenWishes.refresh(); return true })()`)
await sleep(350)
const forumAdmin = await evaluate(`(() => { const link = document.querySelector('#wp-wish-panel a.wp-admin-entry'); const p = document.querySelector('#wp-wish-panel'); return { link: !!link, href: link ? link.getAttribute('href') : null, text: link ? link.textContent.trim() : null, adminModals: document.querySelectorAll('.wp-modal--wide, [data-admin-tab], [data-admin-approve], [data-admin-progress-row]').length, pendingLabel: (p.querySelector('[data-wish-group="pending"] .wp-wish-group-label') || {}).textContent || null, stats: (p.querySelector('[data-wp-wish-stats]') || {}).textContent }; })()`)
check('live-forum-admin-shortcut-only', forumAdmin.link && forumAdmin.href === '/admin/werden' && /Werden 管理/.test(forumAdmin.text || '') && forumAdmin.adminModals === 0 && forumAdmin.pendingLabel === null && forumAdmin.stats === '共 4 项 · 已投 0 项' && stats.adminStateGets === 0, { ...forumAdmin, adminStateGets: stats.adminStateGets })

await S('Page.navigate', { url: origin + '/admin-harness.html' })
await waitFor(`!!(window.__werdenAdminPage && window.__werdenAdminPage.state.loaded && document.querySelector('#wp-admin-app .wp-tabs'))`)
await sleep(300)
const apShell = await evaluate(`(() => ({ title: (document.querySelector('.wp-ap-title') || {}).textContent, tabs: Array.from(document.querySelectorAll('[data-ap-tab]')).map(t => t.dataset.apTab), pendingRows: Array.from(document.querySelectorAll('[data-ap-pending-row]')).map(r => r.dataset.apPendingRow), forumTabs: document.querySelectorAll('#wp-wish-tab, #wp-progress-tab').length, back: Array.from(document.querySelectorAll('.wp-ap-back')).map(a => a.getAttribute('href')), adminGets: 1 }))()`)
check('live-admin-page-shell', apShell.title === 'Werden 管理' && JSON.stringify(apShell.tabs) === JSON.stringify(['pending', 'wishes', 'progress', 'ai']) && apShell.pendingRows.length === 3 && apShell.forumTabs === 0 && JSON.stringify(apShell.back) === JSON.stringify(['/admin#/', '/']), apShell)
await shot('live-05-desktop-admin-pending.png')
await click('[data-ap-reject="15"]'); await sleep(250)
check('live-admin-reject-requires-reason', /拒绝时必须写明理由/.test(await text('#wp-toast')) === true && (await evaluate(`document.querySelectorAll('[data-ap-pending-row]').length`)) === 3, { toast: await text('#wp-toast') })
await fill('[data-ap-reject-reason="15"]', '与既有公告重复，暂不单独排期。'); await click('[data-ap-reject="15"]')
await waitFor(`document.querySelectorAll('[data-ap-pending-row]').length === 2`)
const rejected = await evaluate(`(() => { const w = window.__werdenAdminPage.state.wishes.find(x => String(x.id) === '15'); return w ? { status: w.status, reason: w.reject_reason } : null })()`)
check('live-admin-reject-with-reason', rejected && rejected.status === 'rejected' && rejected.reason === '与既有公告重复，暂不单独排期。', rejected)
await click('[data-ap-approve="16"]'); await waitFor(`document.querySelectorAll('[data-ap-pending-row]').length === 1`)
const approved = await evaluate(`(() => { const w = window.__werdenAdminPage.state.wishes.find(x => String(x.id) === '16'); return w ? w.status : null })()`)
check('live-admin-approve', approved === 'observing', { approved })

await click('[data-ap-tab="wishes"]'); await sleep(250)
const wishRows = await evaluate(`({ rows: document.querySelectorAll('[data-ap-wish-row]').length, hasStatus: !!document.querySelector('[data-ap-status="11"]'), hasMerge: !!document.querySelector('[data-ap-merge-open="12"]') })`)
check('live-admin-wishes-tab', wishRows.rows === 6 && wishRows.hasStatus && wishRows.hasMerge, wishRows)
await setSelect('[data-ap-status="11"]', 'planned'); await click('[data-ap-save-wish="11"]')
await waitFor(`(() => { const s = window.__werdenAdminPage.state; const w = s.wishes.find(x => String(x.id) === '11'); return w && w.status === 'planned' && s.progress.some(p => String(p.wish_id) === '11'); })()`)
const synced = await evaluate(`(() => { const s = window.__werdenAdminPage.state; return { wishStatus: s.wishes.find(x => String(x.id) === '11').status, linked: s.progress.filter(p => String(p.wish_id) === '11').map(p => p.status), progressCount: s.progress.length }; })()`)
check('live-admin-status-syncs-progress', synced.wishStatus === 'planned' && synced.linked.length === 1 && synced.linked[0] === 'planned' && synced.progressCount === 9, synced)
await click('[data-ap-merge-open="12"]'); await sleep(200)
await click('[data-ap-merge-confirm="12"]')
await waitFor(`(() => { const w = window.__werdenAdminPage.state.wishes.find(x => String(x.id) === '12'); return w && String(w.merged_into_id) === '11'; })()`)
const mergedUi = await evaluate(`(() => { const r = document.querySelector('[data-ap-wish-row="12"]'); return { merged: r ? r.dataset.merged : null, chip: r ? r.querySelector('.wp-chip').textContent : null }; })()`)
check('live-admin-merge', mergedUi.merged === 'true' && mergedUi.chip === '已合并', mergedUi)
await click('[data-ap-unmerge="12"]'); await waitFor(`(() => { const w = window.__werdenAdminPage.state.wishes.find(x => String(x.id) === '12'); return w && w.merged_into_id == null; })()`)
check('live-admin-unmerge', (await evaluate(`document.querySelector('[data-ap-wish-row="12"]').dataset.merged === 'false'`)) === true)

await click('[data-ap-tab="progress"]'); await sleep(300)
const progAdmin = await evaluate(`({ rows: document.querySelectorAll('[data-ap-progress-row]').length, hasParentSelect: !!document.querySelector('[data-ap-prog-parent]'), hasAddChild: !!document.querySelector('[data-ap-add-child]'), treeRows: document.querySelectorAll('.wp-admin-row--child').length, formParent: !!document.querySelector('#wp-new-prog-parent') })`)
check('live-admin-progress-tree-editor', progAdmin.rows >= 9 && progAdmin.hasParentSelect && progAdmin.hasAddChild && progAdmin.treeRows === 4 && progAdmin.formParent, progAdmin)
await setSelect('#wp-new-prog-parent', '2'); await fill('#wp-new-prog-title', '输入框聚焦态颜色统一'); await setSelect('#wp-new-prog-status', 'planned')
await click('[data-ap-add-progress]')
await waitFor(`window.__werdenAdminPage.state.progress.some(p => p.title === '输入框聚焦态颜色统一')`)
const addedChild = await evaluate(`(() => { const p = window.__werdenAdminPage.state.progress.find(x => x.title === '输入框聚焦态颜色统一'); return p ? { id: String(p.id), parentId: String(p.parent_id) } : null })()`)
check('live-admin-add-child', Boolean(addedChild) && addedChild.parentId === '2', addedChild)
await fill(`[data-ap-prog-title="${addedChild.id}"]`, '输入框聚焦态颜色统一 v2'); await setSelect(`[data-ap-prog-status="${addedChild.id}"]`, 'done'); await click(`[data-ap-save-progress="${addedChild.id}"]`)
await waitFor(`(() => { const p = window.__werdenAdminPage.state.progress.find(x => String(x.id) === '${addedChild.id}'); return p && p.status === 'done' && p.title === '输入框聚焦态颜色统一 v2'; })()`)
check('live-admin-edit-progress', true, { id: addedChild.id, status: 'done' })
await evaluate(`(() => { const el = document.querySelector('#wp-admin-app'); window.scrollTo(0, 0); return true })()`); await sleep(250)
await shot('live-06-desktop-admin-progress.png')
await click(`[data-ap-delete-progress="${addedChild.id}"]`)
await waitFor(`!window.__werdenAdminPage.state.progress.some(x => String(x.id) === '${addedChild.id}')`)
check('live-admin-delete-progress', true)

// native /admin sidebar link injection (js/admin-nav.js, wrapped like Flarum's extension JS module)
const navJsSource = readFileSync(join(extDir, 'js/admin-nav.js'), 'utf8')
await evaluate(`(() => { const nav = document.createElement('div'); nav.id = 'admin-navigation'; const dd = document.createElement('div'); dd.className = 'Dropdown-menu'; for (let i = 0; i < 12; i++) { const li = document.createElement('li'); li.className = 'item-native'; const b = document.createElement('a'); b.className = 'LinkButton'; b.textContent = 'native-' + i; li.appendChild(b); dd.appendChild(li); } nav.appendChild(dd); document.body.appendChild(nav); return true })()`)
const navExpr = `(function () { var module = {}; ${navJsSource}\n; var a = document.getElementById('werden-admin-nav-link'); var item = document.getElementById('werden-admin-nav-item'); var dd = document.querySelector('#admin-navigation .Dropdown-menu'); return { exists: !!a, href: a ? a.getAttribute('href') : null, text: a ? a.textContent.trim() : null, itemExists: !!item, itemIsLi: !!(item && item.tagName === 'LI'), itemClass: item ? item.className : null, linkParentIsItem: !!(a && item && a.parentNode === item), itemParentOk: !!(item && item.parentNode === dd), atTop: !!(item && dd.firstElementChild === item), position: a ? a.getAttribute('data-werden-admin-position') : null, children: dd.children.length, extend: Array.isArray(module.exports && module.exports.extend) }; })()`
const navTest = await evaluate(navExpr)
check('live-admin-nav-link-injected-at-top', navTest.exists && navTest.href === '/admin/werden' && /Werden 管理/.test(navTest.text || '') && navTest.itemExists && navTest.itemIsLi && /(^|\s)item-werden-admin(\s|$)/.test(navTest.itemClass || '') && navTest.linkParentIsItem && navTest.itemParentOk && navTest.atTop && navTest.position === 'top' && navTest.children === 13 && navTest.extend, navTest)
// Simulate a Mithril redraw wiping our injected node: the MutationObserver must re-insert it at the top.
await evaluate(`(() => { var item = document.getElementById('werden-admin-nav-item'); if (item) item.parentNode.removeChild(item); return true })()`)
await sleep(250)
const navTest2 = await evaluate(`(() => { var a = document.getElementById('werden-admin-nav-link'); var item = document.getElementById('werden-admin-nav-item'); var dd = document.querySelector('#admin-navigation .Dropdown-menu'); return { exists: !!a, itemTop: !!(item && dd.firstElementChild === item), linkInItem: !!(a && item && a.parentNode === item), children: dd.children.length }; })()`)
check('live-admin-nav-link-reinserted-at-top', navTest2.exists && navTest2.itemTop && navTest2.linkInItem && navTest2.children === 13, navTest2)

// ——— 7b. AI review tab (W729) ———
await click('[data-ap-tab="ai"]')
await waitFor(`!!(window.__werdenAdminPage.state.ai && document.querySelector('#wp-ai-prompt') && document.querySelector('[data-ap-ai-save]'))`)
await sleep(250)
const aiUi = await evaluate(`(() => { const s = window.__werdenAdminPage.state.ai; const tabs = Array.from(document.querySelectorAll('[data-ap-tab]')).map(t => t.dataset.apTab); const panel = document.querySelector('.wp-ap-panel'); const txt = panel ? panel.textContent : ''; return { tabs, promptMatches: (document.querySelector('#wp-ai-prompt') || {}).value === s.settings.default_prompt, limit: (document.querySelector('#wp-ai-daily-limit') || {}).value, timeout: (document.querySelector('#wp-ai-timeout') || {}).value, logs: document.querySelectorAll('.wp-ai-logs:not(.wp-ai-logs--errors) .wp-ai-log').length, errorRows: document.querySelectorAll('.wp-ai-logs--errors .wp-ai-log').length, chipCount: document.querySelectorAll('.wp-ai-stat').length, hasConnectionsHint: /Connections/.test(txt) && /DeepSeek/.test(txt), hasOfficialLink: !!document.querySelector('.wp-ai-card a[href="/admin#/extension/flarum-ai"]'), errorsShown: /cURL error 28/.test(txt), hasExcerptDetails: !!(panel.querySelector('.wp-ai-logs:not(.wp-ai-logs--errors)') && panel.querySelector('.wp-ai-logs:not(.wp-ai-logs--errors) details.wp-ai-excerpt')), calls: s.today.calls, summary: s.today.summary, aiAvailable: s.ai.available }; })()`)
check('live-admin-ai-tab-shell', JSON.stringify(aiUi.tabs) === JSON.stringify(['pending', 'wishes', 'progress', 'ai']) && aiUi.promptMatches && aiUi.limit === '300' && aiUi.timeout === '8' && aiUi.logs === 3 && aiUi.errorRows === 1 && aiUi.chipCount === 5 && aiUi.hasConnectionsHint && aiUi.hasOfficialLink && aiUi.errorsShown && aiUi.hasExcerptDetails && aiUi.calls === 3 && aiUi.summary.rejected === 1 && aiUi.summary.error === 1 && aiUi.summary.passed === 1 && aiUi.aiAvailable === false, aiUi)
await evaluate(`window.scrollTo(0, 0); true`); await sleep(200)
await shot('live-07-desktop-admin-ai-review.png')
await fill('#wp-ai-daily-limit', '0'); await click('[data-ap-ai-save]'); await sleep(220)
check('live-admin-ai-client-validation', /每日调用上限必须是 1–5000/.test(await text('#wp-toast')) === true && stats.lastAiSettings === null, { toast: await text('#wp-toast') })
await fill('#wp-ai-daily-limit', '500'); await fill('#wp-ai-timeout', '10'); await fill('#wp-ai-prompt', '自定义审查提示词：只输出 JSON，字段 compliant/category/reason，不要误拦学术讨论与科研用语。')
await click('[data-ap-ai-save]')
await waitFor(`(() => { const s = window.__werdenAdminPage.state.ai.settings; return s.daily_limit === 500 && s.timeout === 10 && s.prompt_is_custom === true; })()`)
const aiSaved = await evaluate(`(() => { const s = window.__werdenAdminPage.state.ai.settings; return { enabled: s.enabled, prompt: s.prompt, limit: s.daily_limit, timeout: s.timeout, custom: s.prompt_is_custom, toast: (document.querySelector('#wp-toast') || {}).textContent, mock: window.__werdenAiMock === undefined ? null : window.__werdenAiMock }; })()`)
check('live-admin-ai-save-custom-prompt', aiSaved.prompt.startsWith('自定义审查提示词') && aiSaved.limit === 500 && aiSaved.timeout === 10 && aiSaved.custom === true && aiSaved.enabled === true, { ...aiSaved, prompt: aiSaved.prompt.slice(0, 24) + '…' })
await click('[data-ap-ai-reset-prompt]')
await waitFor(`window.__werdenAdminPage.state.ai.settings.prompt_is_custom === false`)
const aiReset = await evaluate(`(() => { const s = window.__werdenAdminPage.state.ai.settings; return { custom: s.prompt_is_custom, promptMatches: (document.querySelector('#wp-ai-prompt') || {}).value === s.default_prompt && s.prompt === s.default_prompt, toast: (document.querySelector('#wp-toast') || {}).textContent }; })()`)
check('live-admin-ai-reset-default-prompt', aiReset.custom === false && aiReset.promptMatches && /已恢复默认审查提示词/.test(aiReset.toast || ''), aiReset)
await evaluate(`(() => { const el = document.getElementById('wp-ai-enabled'); el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
await click('[data-ap-ai-save]')
await waitFor(`window.__werdenAdminPage.state.ai.settings.enabled === false`)
const aiOff = await evaluate(`(() => ({ enabled: window.__werdenAdminPage.state.ai.settings.enabled, chip: Array.from(document.querySelectorAll('.wp-ai-status .wp-chip')).map(x => x.textContent).join('|') }))()`)
check('live-admin-ai-toggle-off', aiOff.enabled === false && /已关闭/.test(aiOff.chip || ''), aiOff)
await evaluate(`(() => { const el = document.getElementById('wp-ai-enabled'); el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
await click('[data-ap-ai-save]')
await waitFor(`window.__werdenAdminPage.state.ai.settings.enabled === true`)
check('live-admin-ai-toggle-on-and-csrf', (await evaluate(`window.__werdenAdminPage.state.ai.settings.enabled === true`)) === true && stats.csrfFailures === 0, { writes: stats.writes, csrfFailures: stats.csrfFailures })

// ——— 7c. W735: wishes/progress only on the forum homepage discussion list (SPA route changes) ———
await setViewport(1440, 900, false, 1)
await S('Page.navigate', { url: origin + '/harness.html' })
await waitFor(`!!(window.__werdenWishes && window.__werdenWishes.state.loaded && document.querySelector('#wp-progress-panel .wp-title') && window.__werdenWishes.home === true)`)
await evaluate(`(async () => { await fetch('/api/test/actor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'member' }) }); await window.__werdenWishes.refresh(); return true })()`)
await sleep(350)
const homeInit = await evaluate(`(() => { const r = document.querySelector('#wp-root'), pp = document.querySelector('#wp-progress-panel'), wp = document.querySelector('#wp-wish-panel'); const cs = getComputedStyle(r); const tb = document.querySelector('#wp-progress-tab').getBoundingClientRect(); return { home: window.__werdenWishes.home, data: r.dataset.wpHome, hidden: r.hidden, display: cs.display, progressOpen: pp.dataset.open, wishOpen: wp.dataset.open, progressTabVisible: tb.width > 0 && tb.height > 0, path: location.pathname }; })()`)
check('live-home-panels-visible-by-default', homeInit.home === true && homeInit.data === 'true' && !homeInit.hidden && homeInit.display !== 'none' && homeInit.progressOpen === 'true' && homeInit.wishOpen === 'false' && homeInit.progressTabVisible, homeInit)
// open + pin wishlist, open the submit modal; then SPA-navigate to /d/24 without reloading
await click('#wp-wish-tab'); await sleep(250)
await click('[data-wp-action="open-submit"]'); await sleep(200)
const beforeLeave = await evaluate(`(() => { const r = document.querySelector('#wp-root'); return { wishOpen: window.__werdenWishes.ui.wishOpen, pinned: window.__werdenWishes.ui.wishPinned, modal: !!document.querySelector('.wp-modal'), modalClass: document.documentElement.classList.contains('wp-modal-open'), hasIndex: !!document.querySelector('#content .IndexPage') }; })()`)
check('live-home-panels-and-modal-open-before-leaving', beforeLeave.wishOpen === true && beforeLeave.pinned === true && beforeLeave.modal === true && beforeLeave.modalClass === true && beforeLeave.hasIndex === true, beforeLeave)
await evaluate(`window.__harnessGo('/d/24'); true`)
await sleep(350)
const onDiscussion = await evaluate(`(() => { const r = document.querySelector('#wp-root'); const cs = getComputedStyle(r); const rr = r.getBoundingClientRect(); const wt = document.querySelector('#wp-wish-tab'), pt = document.querySelector('#wp-progress-tab'), wp = document.querySelector('#wp-wish-panel'), pp = document.querySelector('#wp-progress-panel'); const rect0 = (el) => { const b = el.getBoundingClientRect(); return b.width === 0 && b.height === 0; }; const ui = window.__werdenWishes.ui; return { path: location.pathname, page: !!document.querySelector('#content .DiscussionPage'), home: window.__werdenWishes.home, data: r.dataset.wpHome, hidden: r.hidden, display: cs.display, rootW: Math.round(rr.width), rootH: Math.round(rr.height), wishTabZero: rect0(wt), progressTabZero: rect0(pt), wishPanelZero: rect0(wp), progressPanelZero: rect0(pp), tabOffsetParentNull: wt.offsetParent === null && pt.offsetParent === null, modalGone: !document.querySelector('.wp-modal'), modalClass: document.documentElement.classList.contains('wp-modal-open'), scrimHidden: document.querySelector('[data-wp-scrim]').hidden, sheet: r.dataset.wpSheet, uiModal: ui.modal, wishOpen: ui.wishOpen, pinned: ui.wishPinned, progressOpen: ui.progressOpen, overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`)
check('live-discussion-page-hides-buttons-panels-modal', onDiscussion.path === '/d/24' && onDiscussion.page && onDiscussion.home === false && onDiscussion.data === 'false' && onDiscussion.hidden === true && onDiscussion.display === 'none' && onDiscussion.rootW === 0 && onDiscussion.rootH === 0 && onDiscussion.wishTabZero && onDiscussion.progressTabZero && onDiscussion.wishPanelZero && onDiscussion.progressPanelZero && onDiscussion.tabOffsetParentNull && onDiscussion.modalGone && onDiscussion.modalClass === false && onDiscussion.scrimHidden === true && onDiscussion.sheet === 'false' && onDiscussion.uiModal === null && onDiscussion.wishOpen === false && onDiscussion.pinned === false && onDiscussion.progressOpen === false && onDiscussion.overflow <= 0, onDiscussion)
await shot('live-08-desktop-discussion-hidden.png')
await evaluate(`window.history.back(); true`)
await waitFor(`!!(document.querySelector('#content .IndexPage') && document.querySelector('#wp-root').dataset.wpHome === 'true' && window.__werdenWishes.home === true)`)
await sleep(350)
const backHome = await evaluate(`(() => { const r = document.querySelector('#wp-root'), cs = getComputedStyle(r); const pp = document.querySelector('#wp-progress-panel'), wp = document.querySelector('#wp-wish-panel'); const ui = window.__werdenWishes.ui; const pr = document.querySelector('#wp-progress-tab').getBoundingClientRect(); return { path: location.pathname, home: window.__werdenWishes.home, data: r.dataset.wpHome, hidden: r.hidden, display: cs.display, progressOpen: pp.dataset.open, progressTabVisible: pr.width > 0 && pr.height > 0, wishOpen: wp.dataset.open, uiProgress: ui.progressOpen, uiWish: ui.wishOpen, pinned: ui.wishPinned, searchOpen: ui.wishSearchOpen, groups: ui.wishGroupCollapsed.size, expanded: ui.expandedWishes.size, modal: ui.modal, modalGone: !document.querySelector('.wp-modal'), modalClass: document.documentElement.classList.contains('wp-modal-open'), scrimHidden: document.querySelector('[data-wp-scrim]').hidden, sheet: r.dataset.wpSheet, overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`)
check('live-back-to-home-restores-defaults', backHome.home === true && backHome.data === 'true' && backHome.hidden === false && backHome.display !== 'none' && backHome.progressOpen === 'true' && backHome.progressTabVisible && backHome.wishOpen === 'false' && backHome.uiProgress === true && backHome.uiWish === false && backHome.pinned === false && backHome.searchOpen === false && backHome.groups === 0 && backHome.expanded === 0 && backHome.modal === null && backHome.modalGone && backHome.modalClass === false && backHome.scrimHidden === true && backHome.sheet === 'false' && backHome.overflow <= 0, backHome)
await shot('live-09-desktop-return-home.png')
// tag filter list (/t/:tags) is still the IndexPage discussion list → stays visible
await evaluate(`window.__harnessGo('/t/help'); true`)
await sleep(300)
const onTag = await evaluate(`(() => { const r = document.querySelector('#wp-root'), cs = getComputedStyle(r), pp = document.querySelector('#wp-progress-panel'); return { path: location.pathname, page: !!document.querySelector('#content .IndexPage'), home: window.__werdenWishes.home, data: r.dataset.wpHome, display: cs.display, progressOpen: pp.dataset.open, tabVisible: (() => { const b = document.querySelector('#wp-progress-tab').getBoundingClientRect(); return b.width > 0 && b.height > 0 })(), overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`)
check('live-tag-filter-list-keeps-panels', onTag.path === '/t/help' && onTag.page && onTag.home === true && onTag.data === 'true' && onTag.display !== 'none' && onTag.progressOpen === 'true' && onTag.tabVisible && onTag.overflow <= 0, onTag)
// other non-home pages hide; returning to '/' shows defaults again
const otherPages = []
for (const [p, cls] of [['/tags', 'TagsPage'], ['/u/alice', 'UserPage'], ['/settings', 'SettingsPage']]) {
  await evaluate(`window.__harnessGo(${JSON.stringify(p)}); true`); await sleep(250)
  const st = await evaluate(`(() => { const r = document.querySelector('#wp-root'), cs = getComputedStyle(r); return { path: location.pathname, cls: (document.querySelector('#content > div') || {}).className || '', home: window.__werdenWishes.home, data: r.dataset.wpHome, display: cs.display, hidden: r.hidden, tabZero: document.querySelector('#wp-progress-tab').getBoundingClientRect().width === 0, overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`)
  otherPages.push({ expected: cls, ...st })
}
check('live-other-non-home-pages-hidden', otherPages.length === 3 && otherPages.every((x) => x.cls === x.expected && x.home === false && x.data === 'false' && x.display === 'none' && x.hidden === true && x.tabZero && x.overflow <= 0), otherPages)
await evaluate(`window.__harnessGo('/'); true`)
await waitFor(`!!(document.querySelector('#content .IndexPage') && window.__werdenWishes.home === true && document.querySelector('#wp-root').dataset.wpHome === 'true')`)
await sleep(300)
const homeAgain = await evaluate(`(() => { const r = document.querySelector('#wp-root'); return { path: location.pathname, home: window.__werdenWishes.home, display: getComputedStyle(r).display, progressOpen: document.querySelector('#wp-progress-panel').dataset.open, wishOpen: document.querySelector('#wp-wish-panel').dataset.open, overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`)
check('live-root-home-shows-defaults-again', homeAgain.path === '/' && homeAgain.home === true && homeAgain.display !== 'none' && homeAgain.progressOpen === 'true' && homeAgain.wishOpen === 'false' && homeAgain.overflow <= 0, homeAgain)

// ——— 8. breakpoint: mobile drawer ———
await setViewport(390, 844, true, 2)
await S('Page.navigate', { url: origin + '/harness.html' }); await waitFor(`!!(window.__werdenWishes && window.__werdenWishes.state.loaded && document.querySelector('#wp-progress-panel .wp-title'))`)
await sleep(400)
// emulate a logged-in member on mobile (reload resets mock actor? server actor is still admin; switch to member then refresh)
await evaluate(`(async () => { await fetch('/api/test/actor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'member' }) }); await window.__werdenWishes.refresh(); return true })()`)
await sleep(350)
const mobileInit = await evaluate(`(() => { const wp = document.querySelector('#wp-wish-panel'), pp = document.querySelector('#wp-progress-panel'); return { wishOpen: wp.dataset.open, progressOpen: pp.dataset.open, overflow: document.documentElement.scrollWidth - window.innerWidth, pinVisible: getComputedStyle(document.querySelector('#wp-wish-panel [data-wp-toggle-pin]')).display, width: Math.round(wp.getBoundingClientRect().width) }; })()`)
check('live-mobile-both-collapsed-no-overflow', mobileInit.wishOpen === 'false' && mobileInit.progressOpen === 'false' && mobileInit.overflow <= 0 && mobileInit.pinVisible === 'none', mobileInit)
await click('#wp-wish-tab'); await sleep(420)
const mobileOpen = await evaluate(`(() => { const p = document.querySelector('#wp-wish-panel'), t = document.querySelector('#wp-wish-tab'); const b = p.getBoundingClientRect(); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + 30); return { open: p.dataset.open, scrim: !document.querySelector('[data-wp-scrim]').hidden, zPanel: parseInt(getComputedStyle(p).zIndex, 10), zTab: parseInt(getComputedStyle(t).zIndex, 10), tabOpacity: getComputedStyle(t).opacity, hitInPanel: !!(hit && p.contains(hit)), width: Math.round(b.width), vw: window.innerWidth, bottom: Math.round(b.bottom), vh: window.innerHeight }; })()`)
check('live-mobile-drawer-above-tab', mobileOpen.open === 'true' && mobileOpen.scrim && mobileOpen.zPanel > mobileOpen.zTab && mobileOpen.tabOpacity === '0' && mobileOpen.hitInPanel && mobileOpen.width >= mobileOpen.vw - 30 && mobileOpen.bottom <= mobileOpen.vh && mobileOpen.bottom >= mobileOpen.vh - 20, mobileOpen)
await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 195, y: 60 }); await sleep(250)
await shot('live-04-mobile-wishlist.png')

// W735 mobile: from home with wish drawer open → /d/24 hides everything; history.back → home default collapsed
await evaluate(`window.__harnessGo('/d/24'); true`); await sleep(350)
const mOnDiscussion = await evaluate(`(() => { const r = document.querySelector('#wp-root'), cs = getComputedStyle(r), rr = r.getBoundingClientRect(); const ui = window.__werdenWishes.ui; return { path: location.pathname, page: !!document.querySelector('#content .DiscussionPage'), home: window.__werdenWishes.home, data: r.dataset.wpHome, hidden: r.hidden, display: cs.display, rootW: Math.round(rr.width), rootH: Math.round(rr.height), tabZero: document.querySelector('#wp-wish-tab').getBoundingClientRect().width === 0 && document.querySelector('#wp-progress-tab').getBoundingClientRect().width === 0, panelZero: document.querySelector('#wp-wish-panel').getBoundingClientRect().width === 0, modalGone: !document.querySelector('.wp-modal'), modalClass: document.documentElement.classList.contains('wp-modal-open'), scrimHidden: document.querySelector('[data-wp-scrim]').hidden, sheet: r.dataset.wpSheet, uiWish: ui.wishOpen, uiProgress: ui.progressOpen, pinned: ui.wishPinned, overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`)
check('live-mobile-discussion-hides-buttons-panels-drawer', mOnDiscussion.path === '/d/24' && mOnDiscussion.page && mOnDiscussion.home === false && mOnDiscussion.data === 'false' && mOnDiscussion.hidden === true && mOnDiscussion.display === 'none' && mOnDiscussion.rootW === 0 && mOnDiscussion.rootH === 0 && mOnDiscussion.tabZero && mOnDiscussion.panelZero && mOnDiscussion.modalGone && mOnDiscussion.modalClass === false && mOnDiscussion.scrimHidden === true && mOnDiscussion.sheet === 'false' && mOnDiscussion.uiWish === false && mOnDiscussion.uiProgress === false && mOnDiscussion.pinned === false && mOnDiscussion.overflow <= 0, mOnDiscussion)
await shot('live-10-mobile-discussion-hidden.png')
await evaluate(`window.history.back(); true`)
await waitFor(`!!(document.querySelector('#content .IndexPage') && window.__werdenWishes.home === true && document.querySelector('#wp-root').dataset.wpHome === 'true')`)
await sleep(350)
const mBackHome = await evaluate(`(() => { const r = document.querySelector('#wp-root'), cs = getComputedStyle(r), wp = document.querySelector('#wp-wish-panel'), pp = document.querySelector('#wp-progress-panel'); const wt = document.querySelector('#wp-wish-tab'), pt = document.querySelector('#wp-progress-tab'); return { home: window.__werdenWishes.home, data: r.dataset.wpHome, hidden: r.hidden, display: cs.display, progressOpen: pp.dataset.open, wishOpen: wp.dataset.open, uiProgress: window.__werdenWishes.ui.progressOpen, uiWish: window.__werdenWishes.ui.wishOpen, tabsVisible: wt.getBoundingClientRect().width > 0 && wt.getBoundingClientRect().height > 0 && pt.getBoundingClientRect().width > 0 && pt.getBoundingClientRect().height > 0, scrimHidden: document.querySelector('[data-wp-scrim]').hidden, overflow: document.documentElement.scrollWidth - window.innerWidth }; })()`)
check('live-mobile-return-home-defaults-collapsed', mBackHome.home === true && mBackHome.data === 'true' && mBackHome.hidden === false && mBackHome.display !== 'none' && mBackHome.progressOpen === 'false' && mBackHome.wishOpen === 'false' && mBackHome.uiProgress === false && mBackHome.uiWish === false && mBackHome.tabsVisible && mBackHome.scrimHidden === true && mBackHome.overflow <= 0, mBackHome)
await evaluate(`window.scrollTo(0, 0); true`); await sleep(200)
await shot('live-11-mobile-return-home.png')

report.allOk = Object.values(report.steps).every((s) => s.ok)
report.failed = Object.keys(report.steps).filter((k) => !report.steps[k].ok)
writeFileSync(join(outDir, 'verify-live-report.json'), JSON.stringify(report, null, 2))
console.log('\nscreenshots: ' + report.screenshots.join(', '))
console.log('allOk:', report.allOk, ' steps:', Object.keys(report.steps).length, ' failed:', report.failed.length)
try { await ws.close() } catch (e) { /* 忽略 */ }
try { browser.kill && browser.kill() } catch (e) { /* 忽略 */ }
server.close()
process.exit(report.allOk ? 0 : 2)
