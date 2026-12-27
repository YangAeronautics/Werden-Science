// 主题 v1.2 本地预览截图 + 自查：静态服务 forum-theme/，无头 Chrome 打开 preview/pages/*，
// 依次截取首页卡片列表、讨论详情顶部、登录弹窗（浅色 / 深色 / 高对比 / 窄屏），并记录计算样式。
// 用法：node capture-v12-previews.mjs [--out <dir>] [--only home|detail|login|tag|mobile|hc]
import { createServer } from "node:http";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { join, extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const forumRoot = resolve(here, "..");
const argv = process.argv.slice(2);
const arg = (name, dflt) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const outDir = resolve(arg("--out", join(forumRoot, "preview", "screenshots")));
const only = arg("--only", "");
const chromeLib = process.env.OIL_CHROME_LIB;
if (!chromeLib) throw new Error("OIL_CHROME_LIB is required: set it to the absolute path of oil-ui's scripts/chrome.mjs");
const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json; charset=utf-8" };
await mkdir(outDir, { recursive: true });

const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = normalize(join(forumRoot, pathname));
    if (!file.startsWith(forumRoot) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
    res.end(await readFile(file));
  } catch (e) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end(String(e));
  }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const port = server.address().port;

const { createChrome } = await import(new URL(`file:///${chromeLib}`).href);
const browser = createChrome({ prefix: "ws-v12-shots-" });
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
const evaluate = async (expr) => {
  const r = await S("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const viewport = (w, h, dpr = 1, mobile = false) => S("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile });

const SHOTS = [
  { name: "v12-home-light", page: "index", theme: "light", vp: [1440, 1000] },
  { name: "v12-home-dark", page: "index", theme: "dark", vp: [1440, 1000] },
  { name: "v12-home-light-hc", page: "index", theme: "light-hc", vp: [1440, 1000] },
  { name: "v12-home-dark-hc", page: "index", theme: "dark-hc", vp: [1440, 1000] },
  { name: "v12-home-guest-light", page: "index-guest", theme: "light", vp: [1440, 1000] },
  { name: "v12-home-full-light", page: "index", theme: "light", vp: [1440, 1000], full: true },
  { name: "v12-home-full-dark", page: "index", theme: "dark", vp: [1440, 1000], full: true },
  { name: "v12-tag-help-light", page: "tag-help", theme: "light", vp: [1440, 1000] },
  { name: "v12-tag-help-dark", page: "tag-help", theme: "dark", vp: [1440, 1000] },
  { name: "v12-detail-light", page: "detail", theme: "light", vp: [1440, 1000] },
  { name: "v12-detail-dark", page: "detail", theme: "dark", vp: [1440, 1000] },
  { name: "v12-login-light", page: "login", theme: "light", vp: [1280, 900], dpr: 2 },
  { name: "v12-login-dark", page: "login", theme: "dark", vp: [1280, 900], dpr: 2 },
  { name: "v12-home-mobile-light", page: "index", theme: "light", vp: [390, 844], dpr: 2, mobile: true },
  { name: "v12-home-mobile-dark", page: "index", theme: "dark", vp: [390, 844], dpr: 2, mobile: true },
  { name: "v12-detail-mobile-light", page: "detail", theme: "light", vp: [390, 844], dpr: 2, mobile: true },
  { name: "v12-detail-mobile-dark", page: "detail", theme: "dark", vp: [390, 844], dpr: 2, mobile: true },
  { name: "v12-login-mobile-light", page: "login", theme: "light", vp: [390, 844], dpr: 2, mobile: true },
];

const measure = async (page) => evaluate(`(() => {
  const out = { page: ${JSON.stringify(page)}, themeAttr: document.documentElement.getAttribute('data-theme'), title: document.title, viewportW: innerWidth, overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  const hero = document.querySelector('.DiscussionHero');
  if (hero) {
    const hcs = getComputedStyle(hero);
    const t = hero.querySelector('.DiscussionHero-title');
    const labs = [...hero.querySelectorAll('.TagsLabel .TagLabel')];
    out.hero = {
      bg: hcs.backgroundColor, color: hcs.color, borderBottom: hcs.borderBottomWidth + ' ' + hcs.borderBottomStyle,
      titleFont: t ? getComputedStyle(t).fontFamily : null, titleSize: t ? getComputedStyle(t).fontSize : null,
      tags: labs.map(a => ({ text: a.textContent.trim(), radius: getComputedStyle(a).borderRadius, bg: getComputedStyle(a).backgroundColor, border: getComputedStyle(a).borderTopWidth + ' ' + getComputedStyle(a).borderTopStyle })),
      heroBgVar: hcs.getPropertyValue('--hero-bg').trim(),
    };
  }
  const cards = [...document.querySelectorAll('.DiscussionList:not(.DiscussionList--searchResults) .DiscussionListItem')];
  if (cards.length) {
    const c = cards[0], content = c.querySelector('.DiscussionListItem-content');
    const cs = getComputedStyle(c), ccs = getComputedStyle(content);
    const r = c.getBoundingClientRect();
    const pick = (sel) => { const e = c.querySelector(sel); if (!e) return null; const er = e.getBoundingClientRect(); const s = getComputedStyle(e); return { w: +er.width.toFixed(1), h: +er.height.toFixed(1), x: +(er.left - r.left).toFixed(1), y: +(er.top - r.top).toFixed(1), font: s.fontSize, weight: s.fontWeight, color: s.color, display: s.display }; };
    const avatar = c.querySelector('.DiscussionListItem-author-avatar .Avatar');
    const meta = getComputedStyle(c.querySelector('.DiscussionListItem-author-avatar'), '::after');
    const excerpt = c.querySelector('.item-excerpt');
    const tags = c.querySelector('.item-tags');
    const stats = c.querySelector('.DiscussionListItem-stats');
    const tagR = tags?.getBoundingClientRect(), statsR = stats?.getBoundingClientRect();
    out.card = {
      count: cards.length, width: +r.width.toFixed(1), height: +r.height.toFixed(1), bg: cs.backgroundColor, border: cs.borderTopWidth + ' ' + cs.borderTopColor, radius: cs.borderRadius,
      contentDisplay: ccs.display, columns: ccs.gridTemplateColumns,
      avatar: avatar ? { w: +avatar.getBoundingClientRect().width.toFixed(1), radius: getComputedStyle(avatar).borderRadius } : null,
      badge: pick('.DiscussionListItem-badges .Badge'),
      title: pick('.DiscussionListItem-title'),
      meta: { content: meta.content, w: meta.width, font: meta.fontSize, color: meta.color, display: meta.display },
      excerpt: excerpt ? { lines: Math.round(excerpt.getBoundingClientRect().height / parseFloat(getComputedStyle(excerpt).lineHeight)), clamp: getComputedStyle(excerpt).webkitLineClamp, h: +excerpt.getBoundingClientRect().height.toFixed(1) } : null,
      stats: stats ? { display: getComputedStyle(stats).display, x: +(statsR.left - r.left).toFixed(1), y: +(statsR.top - r.top).toFixed(1), text: stats.textContent.trim(), iconDisplay: stats.querySelector('.icon') ? getComputedStyle(stats.querySelector('.icon')).display : null } : null,
      tags: tags ? { x: +(tagR.left - r.left).toFixed(1), y: +(tagR.top - r.top).toFixed(1), text: tags.textContent.trim().replace(/\\s+/g, ' '), position: getComputedStyle(tags).position } : null,
      unreadAccent: c.querySelector('.unread') ? getComputedStyle(c).boxShadow : null,
      terminalPostDisplay: c.querySelector('.item-terminalPost') ? getComputedStyle(c.querySelector('.item-terminalPost')).display : null,
    };
  }
  const modal = document.querySelector('.LogInModal');
  if (modal) {
    const form = modal.querySelector('.Modal-body > .Form');
    const oidc = modal.querySelector('.LogInButton--oidc');
    const body = modal.querySelector('.Modal-body');
    const header = modal.querySelector('.Modal-header');
    const footer = modal.querySelector('.Modal-footer');
    const mr = modal.getBoundingClientRect();
    const or = oidc ? oidc.getBoundingClientRect() : null;
    const visibleLeafText = [...modal.querySelectorAll('.Modal-body *')]
      .filter((el) => el.children.length === 0 && el.getClientRects().length > 0)
      .map((el) => el.textContent.trim()).filter(Boolean);
    out.login = {
      themeAttr: document.documentElement.getAttribute('data-theme'),
      title: header ? header.textContent.trim() : null,
      modal: { w: +mr.width.toFixed(1), h: +mr.height.toFixed(1) },
      formExists: !!form,
      formDisplay: form ? getComputedStyle(form).display : null,
      formVisible: form ? form.getClientRects().length > 0 : false,
      visibleInputs: [...modal.querySelectorAll('input, textarea, select')].filter((el) => el.getClientRects().length > 0).map((el) => el.name || el.type || el.tagName),
      visibleText: visibleLeafText,
      oidc: oidc ? {
        text: oidc.textContent.trim(), visible: oidc.getClientRects().length > 0,
        w: +or.width.toFixed(1), h: +or.height.toFixed(1),
        leftInset: +(or.left - mr.left).toFixed(1), rightInset: +(mr.right - or.right).toFixed(1),
        bg: getComputedStyle(oidc).backgroundColor, color: getComputedStyle(oidc).color,
        justifyContent: getComputedStyle(oidc).justifyContent,
      } : null,
      footerDisplay: footer ? getComputedStyle(footer).display : null,
      bodyPadding: body ? { top: getComputedStyle(body).paddingTop, bottom: getComputedStyle(body).paddingBottom } : null,
      modalHeight: +mr.height.toFixed(1),
    };
  }
  return out;
})()`);

const report = { generatedAt: new Date().toISOString(), shots: {} };
for (const shot of SHOTS) {
  if (only && !(only === "home" && shot.page.startsWith("index")) && !(only === "detail" && shot.page === "detail") && !(only === "login" && shot.page === "login") && !(only === "tag" && shot.page === "tag-help") && !(only === "mobile" && shot.name.includes("mobile")) && !(only === "hc" && shot.name.includes("-hc"))) continue;
  await viewport(shot.vp[0], shot.vp[1], shot.dpr || 1, shot.mobile || false);
  await S("Page.navigate", { url: `http://127.0.0.1:${port}/preview/pages/${shot.page}.html?theme=${shot.theme}` });
  const waitSel = shot.page === "login" ? ".LogInModal .Modal-body > .Form" : shot.page === "detail" ? ".DiscussionPage .DiscussionHero .DiscussionHero-title" : shot.page === "tag-help" ? ".DiscussionList-discussions li" : "document.body";
  for (let i = 0; i < 150; i++) { if (await evaluate(`!!document.querySelector(${JSON.stringify(waitSel)})`)) break; await sleep(120); }
  await evaluate(`document.fonts.ready.then(() => true)`);
  await evaluate(`new Promise(r => { const imgs = [...document.images]; let left = imgs.filter(i => !i.complete).length; if (!left) return r(); imgs.forEach(i => { if (!i.complete) i.addEventListener('load', () => { if (--left === 0) r(); }, { once: true }); i.addEventListener('error', () => { if (--left === 0) r(); }, { once: true }); }); setTimeout(r, 2500); })`);
  await sleep(600);
  const m = await measure(shot.page);
  report.shots[shot.name] = { page: shot.page, theme: shot.theme, viewport: shot.vp, dpr: shot.dpr || 1, ...m };
  if (shot.full) {
    const h = Math.min(await evaluate(`document.documentElement.scrollHeight`), 6000);
    const png = await S("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: shot.vp[0], height: h, scale: 1 } });
    await writeFile(join(outDir, shot.name + ".png"), Buffer.from(png.data, "base64"));
  } else {
    const png = await S("Page.captureScreenshot", { format: "png" });
    await writeFile(join(outDir, shot.name + ".png"), Buffer.from(png.data, "base64"));
  }
  console.log("shot", shot.name, "cards:", m.card?.count ?? "-", "columns:", m.card?.columns ?? "-", "overflowX:", m.overflowX);
}
await writeFile(join(outDir, "probe-report-v12.json"), JSON.stringify(report, null, 2), "utf8");
await Promise.race([browser.stop(ws).catch(() => {}), sleep(4000)]);
server.closeAllConnections?.();
server.close();
process.exit(0);
