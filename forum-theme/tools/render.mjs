// 用线上真实的 Flarum 2.1 前端脚本（live/actual-20261225/js）在本机渲染页面，
// 拦截 /api 请求返回示例数据（tools/sample-data.mjs），再把渲染好的 DOM 存成静态 HTML。
// 这样预览里的列表、标签、徽章、编辑器都是 Flarum 自己生成的真实 DOM。
//
// 用法：node tools/render.mjs [--site preview/site.json] [--out preview/pages] [--css ../../theme/forum.css] [--pages index,tags]
//   site.json 对应 Flarum 后台可配置项（欢迎标题/说明、Logo、主色、标签颜色），不写时用默认值。
//   --css 是写进输出页面的主题样式地址（相对输出目录）；--pages 只渲染列出的页面。
// 输出：<out>/*.html（静态，不含脚本），引用 Flarum 基础 CSS 与主题 CSS

import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join, extname, resolve, relative as require_relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildData, ACTOR_ID } from "./sample-data.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const live = join(root, "live/actual-20261225");

const chromeLib = process.env.OIL_CHROME_LIB;
if (!chromeLib) throw new Error("OIL_CHROME_LIB is required: set it to the absolute path of oil-ui's scripts/chrome.mjs");

const args = process.argv.slice(2);
const sitePath = args.includes("--site") ? resolve(args[args.indexOf("--site") + 1]) : join(root, "preview/site.json");
const site = existsSync(sitePath) ? JSON.parse(readFileSync(sitePath, "utf8")) : {};
const opt = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const outDir = resolve(opt("--out", join(root, "preview/pages")));
const themeCss = opt("--css", "../../theme/forum.css");
const onlyPages = opt("--pages", "") ? opt("--pages", "").split(",") : null;
const toUrl = (p) => p.replace(/\\/g, "/");
const rel = (from, to) => { const r = require_relative(from, to); return toUrl(r); };

const basePayload = JSON.parse(readFileSync(join(here, "base-payload.json"), "utf8"));
const revManifest = readFileSync(join(here, "rev-manifest.json"), "utf8");
const forumJs = readFileSync(join(live, "js/forum.js"), "utf8");
const localeJs = readFileSync(join(live, "js/forum-zh-Hans.js"), "utf8");

let ORIGIN = "";
const NOW = Date.parse("2026-12-25T10:00:00+08:00");

// —— 页面清单 ——
// guest：游客；empty：没有帖子；path：Flarum 路由；after：渲染后在页面里执行的动作
const PAGES = [
  { name: "index", path: "/", title: "全部讨论" },
  { name: "index-guest", path: "/", guest: true, title: "全部讨论" },
  { name: "index-empty", path: "/", empty: true, title: "全部讨论" },
  { name: "tags", path: "/tags", title: "标签" },
  { name: "tag-help", path: "/t/help", tag: "help", title: "问题求助" },
  { name: "detail", path: "/d/1", detail: true, title: "欢迎来到 Werden Science 社区：发帖前请先读这三件事" },
  { name: "composer", path: "/", title: "全部讨论", after: "composer" },
  { name: "login", path: "/", guest: true, title: "全部讨论", after: "login" },
];

// —— 讨论详情预览用的示例楼层（只用于 preview；线上由 Flarum 的帖子接口返回）——
const DETAIL_POSTS = (() => {
  const mk = (id, number, userId, agoMs, html) => ({
    type: "posts", id,
    attributes: {
      number, createdAt: new Date(NOW - agoMs).toISOString().replace(/\.\d{3}Z$/, "+00:00"), editedAt: null,
      contentType: "comment", contentHtml: html, canEdit: false, canHide: false, canDelete: false, canFlag: false,
      canReply: true, isHidden: false, isApproved: true, renderFailed: false,
    },
    relationships: { user: { data: { type: "users", id: userId } }, discussion: { data: { type: "discussions", id: "1" } } },
  });
  return [
    mk("9001", 1, "1", 6 * 24 * 3600e3,
      "<p>欢迎来到 Werden Science 社区。这里用来提问、分享使用经验与科研方法，也接收对产品的建议和官方公告。</p>"
      + "<p>发帖前，请先读下面三件事：</p>"
      + "<ul><li><strong>把上下文写清楚</strong>：环境、版本、你试过什么、期望的结果是什么。</li>"
      + "<li><strong>不要公开贴敏感信息</strong>：账号、邮箱、内网地址和未公开的数据都请打码。</li>"
      + "<li><strong>用同一个科研账号登录</strong>：登录后即可发帖、回复和接收通知。</li></ul>"
      + "<p>怎么写一个容易被回答的问题、哪些内容不要公开贴，以及怎样用同一个科研账号登录论坛——都在这三件事里。</p>"),
    mk("9002", 2, "3", 3 * 3600e3,
      "<p>补充一个常见问题：如果安装后插件页一直转圈，先检查系统代理是否接管了本机请求。</p>"
      + "<blockquote><p>我这边是关闭代理后重启客户端才恢复的；在那之前反复重装都没有用。</p></blockquote>"),
    mk("9003", 3, "2", 2 * 3600e3,
      "<p>谢谢，按这个思路定位到了，确实是代理设置的问题。建议把「先查代理」放到安装排查的最前面。</p>"),
  ];
})();

function payloadFor(page, data) {
  const p = structuredClone(basePayload);
  const forum = p.resources.find((r) => r.type === "forums");
  Object.assign(forum.attributes, {
    welcomeTitle: site.welcomeTitle ?? forum.attributes.welcomeTitle,
    welcomeMessage: site.welcomeMessage ?? forum.attributes.welcomeMessage,
    themePrimaryColor: site.primaryColor ?? forum.attributes.themePrimaryColor,
    themeSecondaryColor: site.secondaryColor ?? site.primaryColor ?? forum.attributes.themeSecondaryColor,
    logoUrl: site.logoUrl ?? null,
    logoDarkModeUrl: site.logoDarkModeUrl ?? null,
    excerptDisplayEnabled: true,
    baseUrl: ORIGIN, basePath: "", baseOrigin: ORIGIN, apiUrl: ORIGIN + "/api",
    assetsBaseUrl: ORIGIN + "/assets", jsChunksBaseUrl: ORIGIN + "/assets/js",
    canStartDiscussion: true,
    allowSignUp: true,
  });
  if (site.oidcButton) {
    // 对应 floxum-oidc 扩展后台的按钮底色 / 文字色 / 标题设置
    const prov = JSON.parse(forum.attributes["floxum-oidc.providers"]);
    Object.assign(prov.werden, { btn_bg: site.oidcButton.bg, btn_text: site.oidcButton.text, button_title: site.oidcButton.title ?? prov.werden.button_title, icon: site.oidcButton.icon ?? prov.werden.icon });
    forum.attributes["floxum-oidc.providers"] = JSON.stringify(prov);
  }
  if (site.allowSignUp === false) forum.attributes.allowSignUp = false;
  forum.relationships.tags = { data: data.tags.map((t) => ({ type: "tags", id: t.id })) };
  // 用户：示例用户替换线上测试账号
  p.resources = p.resources.filter((r) => r.type !== "users" && r.type !== "tags");
  if (page.guest) {
    p.session = { userId: 0, csrfToken: "local-preview" };
    forum.relationships.actor = { data: null };
  } else {
    const me = data.users.find((u) => u.id === ACTOR_ID);
    const actor = structuredClone(me);
    actor.attributes = { ...basePayload.resources.find((r) => r.type === "users").attributes, ...me.attributes,
      email: "demo@example.com", unreadNotificationCount: 2, newNotificationCount: 1, preferences: { ...basePayload.resources.find((r) => r.type === "users").attributes.preferences, colorScheme: "auto" } };
    p.resources.push(actor);
    p.session = { userId: Number(ACTOR_ID), csrfToken: "local-preview" };
    forum.relationships.actor = { data: { type: "users", id: ACTOR_ID } };
  }
  p.resources.push(...data.tags);
  // 首屏预载文档：首页/标签页由 Flarum 自己请求 /api，这里留空让它走 API
  p.apiDocument = null;
  return p;
}

function apiResponse(url, page, data) {
  const u = new URL(url, "http://x");
  const included = [...data.users, ...data.tags, ...data.groups];
  if (u.pathname === "/api/discussions/1") {
    const d = structuredClone(data.allDiscussions.find((x) => x.id === "1"));
    d.relationships.posts = { data: DETAIL_POSTS.map((p) => ({ type: "posts", id: p.id })) };
    return { data: d, included: [...data.users, ...data.tags, ...data.groups], meta: {} };
  }
  if (u.pathname === "/api/posts") {
    const filtered = u.searchParams.get("filter[discussion]");
    if (filtered === "1") {
      return { data: DETAIL_POSTS, included: data.users, meta: { page: { total: DETAIL_POSTS.length, limit: DETAIL_POSTS.length, offset: 0 } }, links: {} };
    }
    return { data: [], included: [], meta: { page: { total: 0, limit: 20, offset: 0 } }, links: {} };
  }
  if (u.pathname === "/api/discussions") {
    const tag = u.searchParams.get("filter[tag]");
    const list = tag ? buildData({ now: NOW, guest: page.guest, empty: page.empty, tagColors: site.tagColors, filterTag: tag }).discussions : data.discussions;
    return { data: list, included, meta: { page: { total: list.length, offset: 0, limit: 20 } }, links: { first: "/api/discussions" } };
  }
  if (u.pathname === "/api/tags") {
    return { data: data.tags, included: [...data.allDiscussions, ...data.users] };
  }
  if (u.pathname.startsWith("/api/notifications")) return { data: [], included: [] };
  return { data: [], included: [] };
}

function htmlShell(page, payload) {
  const lang = "zh-Hans";
  return `<!doctype html>
<html dir="ltr" lang="${lang}" class="${page.guest ? "guest-user" : "logged-in"}" data-theme="light" data-colored-header="false">
<head>
<meta charset="utf-8">
<title>${page.title} - Werden Science 社区</title>
<link rel="stylesheet" href="/forum.css">
<meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body>
<div id="app" class="App">
  <a href="#content" class="sr-only sr-only-focusable-custom">跳至主要内容</a>
  <div id="app-navigation" class="App-navigation"></div>
  <div id="drawer" class="App-drawer">
    <header id="header" class="App-header">
      <div id="header-navigation" class="Header-navigation"></div>
      <div class="container">
        <div class="Header-title">
          <a href="/" id="home-link">${payload.resources[0].attributes.logoUrl
            ? `<img src="${payload.resources[0].attributes.logoUrl}" alt="Werden Science 社区" class="Header-logo">${payload.resources[0].attributes.logoDarkModeUrl ? `<img src="${payload.resources[0].attributes.logoDarkModeUrl}" alt="Werden Science 社区" class="Header-logo Header-logo--dark-mode">` : ""}`
            : "Werden Science 社区"}</a>
        </div>
        <div id="header-primary" class="Header-primary"></div>
        <div id="header-secondary" class="Header-secondary"></div>
      </div>
    </header>
  </div>
  <main class="App-content">
    <div id="notices"></div>
    <div id="content"></div>
    <div class="App-composer"><div class="container"><div id="composer"></div></div></div>
  </main>
  <footer class="App-footer" id="footer"></footer>
</div>
<div id="modal"></div>
<div id="alerts"></div>
<div id="flarum-loading" style="display:none"></div>
<div id="flarum-loading-error" style="display:none"></div>
<noscript id="flarum-content"></noscript>
<script>var flarum = {extensions: {}, debug: false};</script>
<script src="/forum.js"></script>
<script src="/forum-zh-Hans.js"></script>
<script id="flarum-rev-manifest" type="application/json">${revManifest}</script>
<script id="flarum-json-payload" type="application/json">${JSON.stringify(payload).replace(/</g, "\\u003c")}</script>
<script>
  try { localStorage.removeItem('welcomeHidden'); } catch (e) {}
  const data = JSON.parse(document.getElementById('flarum-json-payload').textContent);
  app.load(data); app.bootExtensions(flarum.extensions); app.boot();
</script>
</body></html>`;
}

// —— 本地服务：页面外壳、Flarum 资源、/api 示例数据 ——
let current = null;
const server = createServer((req, res) => {
  const url = req.url;
  const send = (code, type, body) => { res.writeHead(code, { "content-type": type, "access-control-allow-origin": "*" }); res.end(body); };
  if (url.startsWith("/api/")) {
    if (req.method !== "GET") return send(200, "application/vnd.api+json", JSON.stringify({ data: [] }));
    return send(200, "application/vnd.api+json", JSON.stringify(apiResponse(url, current.page, current.data)));
  }
  if (url.startsWith("/forum.js")) return send(200, "text/javascript", forumJs);
  if (url.startsWith("/forum-zh-Hans.js")) return send(200, "text/javascript", localeJs);
  if (url.startsWith("/forum.css")) return send(200, "text/css", readFileSync(join(root, "preview/assets/forum.css")));
  if (url.startsWith("/fonts/")) {
    const f = join(root, "preview/assets", url.split("?")[0]);
    if (existsSync(f)) return send(200, "font/woff2", readFileSync(f));
  }
  if (url.startsWith("/theme-assets/")) {
    const f = join(root, "theme/assets", url.slice("/theme-assets/".length).split("?")[0]);
    if (existsSync(f)) return send(200, extname(f) === ".png" ? "image/png" : "image/svg+xml", readFileSync(f));
  }
  if (url.startsWith("/assets/js/")) {
    // Flarum 按需加载的分块（编辑器等）：从线上取一次后缓存在 live/actual-20261225/js/chunks
    const rel = url.split("?")[0].slice("/assets/js/".length);
    const cache = join(live, "js/chunks", rel);
    if (existsSync(cache)) return send(200, "text/javascript", readFileSync(cache));
    fetch("https://community.werdenai.com/assets/js/" + rel).then(async (r) => {
      if (!r.ok) return send(404, "text/plain", "");
      const body = Buffer.from(await r.arrayBuffer());
      mkdirSync(dirname(cache), { recursive: true }); writeFileSync(cache, body);
      send(200, "text/javascript", body);
    }, () => send(502, "text/plain", ""));
    return;
  }
  // 任何 Flarum 路由都返回当前页面外壳
  return send(200, "text/html; charset=utf-8", htmlShell(current.page, current.payload));
});

await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;
ORIGIN = origin;

// —— 用无头浏览器（CDP）渲染 ——
const { createChrome } = await import(new URL(`file:///${chromeLib.replace(/\\/g, "/")}`).href);
const browser = createChrome({ prefix: "ws-forum-render-" });
const wsUrl = await browser.launch();

let ws, seq = 0;
const pending = new Map();
await new Promise((ok, no) => { ws = new WebSocket(wsUrl); ws.onopen = ok; ws.onerror = no; });
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
  const id = ++seq; pending.set(id, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);
await S("Page.enable"); await S("Runtime.enable");
await S("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
// 固定「现在」的时间，相对时间（2 小时前）稳定
await S("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const T=${NOW}; const R=Date; const o=R.now(); class D extends R { constructor(...a){ super(...(a.length?a:[T + (R.now()-o)])); } static now(){ return T + (R.now()-o); } } window.Date = D; })();` });

const evaluate = async (expr) => (await S("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(expr, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await evaluate(expr)) return true; await sleep(100); }
  throw new Error(`等待超时：${expr}`);
}

mkdirSync(outDir, { recursive: true });

for (const page of PAGES.filter((p) => !onlyPages || onlyPages.includes(p.name))) {
  const data = buildData({ now: NOW, guest: page.guest, empty: page.empty, tagColors: site.tagColors, filterTag: page.tag });
  current = { page, data, payload: payloadFor(page, data) };
  await S("Page.navigate", { url: origin + page.path });
  if (page.detail) {
    await waitFor(`!!document.querySelector('.DiscussionPage .DiscussionHero .DiscussionHero-title')`, 15000);
    await waitFor(`!!document.querySelector('.PostStream-item .Post')`, 15000);
  } else {
    await waitFor(`!!document.querySelector('.IndexPage, .TagsPage')`);
    if (page.name.startsWith("tags")) await waitFor(`document.querySelectorAll('.TagTile').length > 0`);
    else await waitFor(`!!document.querySelector('.DiscussionList-discussions li, .DiscussionList .Placeholder')`);
  }
  if (page.after === "login") {
    await evaluate(`document.querySelector('.IndexPage-newDiscussion').click()`);
    await waitFor(`!!document.querySelector('.Modal .LogInButtons, .LogInModal')`, 10000);
    await sleep(700);
  }
  if (page.after === "composer") {
    await evaluate(`document.querySelector('.IndexPage-newDiscussion').click()`);
    await waitFor(`!!document.querySelector('.Composer.visible .TextEditor-editor')`, 10000);
    await sleep(600);
  }
  await sleep(400);
  const html = await evaluate(`(() => {
    const doc = document.documentElement.cloneNode(true);
    doc.querySelectorAll('script, noscript, #flarum-loading, #flarum-loading-error').forEach(n => n.remove());
    doc.querySelectorAll('link[rel=stylesheet]').forEach(n => n.remove());
    doc.querySelectorAll('[data-original-title]').forEach(n => n.removeAttribute('data-original-title'));
    doc.querySelectorAll('.tooltip').forEach(n => n.remove());
    const al = doc.querySelector('#alerts'); if (al) al.innerHTML = '';
    const app = doc.querySelector('#app'); if (app) app.removeAttribute('style');
    doc.setAttribute('data-theme', 'light');
    return '<!doctype html>\\n' + doc.outerHTML;
  })()`);
  const out = html
    .replace("</head>", `<link rel="stylesheet" href="${rel(outDir, join(root, "preview/assets/forum.css"))}">\n<link rel="stylesheet" href="${themeCss}">\n<script src="${rel(outDir, join(root, "preview/preview-switch.js"))}"></script>\n</head>`)
    .replace(/(href|src)="\/theme-assets\//g, `$1="${rel(outDir, join(root, "theme/assets"))}/`)
    .replaceAll(origin, "https://community.werdenai.com")
    .replace(/href="\/(?!\/)/g, 'href="https://community.werdenai.com/')
    .replace(/<title>(.*?)<\/title>/, "<title>$1 · 本地预览</title>");
  writeFileSync(join(outDir, `${page.name}.html`), out, "utf8");
  console.log("rendered", page.name, out.length);
}

await browser.stop(ws);
server.close();
