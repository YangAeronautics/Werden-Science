// 直接登录脚本（theme/direct-login.js）本地验收：
//   1) 点击页头 .item-logIn button → 跳到 /auth/oidc?provider=werden&returnTo=...
//   2) 动态插入 .LogInModal → observer 加 html.ws-oidc-redirecting、.ModalManager/.Modal-backdrop 隐藏并开始跳转
//   2b) 单独验证 ws-oidc-redirecting 的隐藏效果（跳转等待期样式）
//   3) 只插入别的 modal（模拟 OIDC 注册确认 ConfirmModal）→ 不跳转
//   4) 不加载脚本 → 原单按钮登录弹窗仍正常（降级），没有永久隐藏
// 用法：node tools/test-direct-login.mjs [--out <dir>]
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { join, extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
// 本脚本在 forum-theme/tools/ 或交付目录 forum-account-20261225/forum-theme-v1.2-preview/ 下都能跑
const forumRoot = existsSync(join(resolve(here, ".."), "theme", "direct-login.js"))
  ? resolve(here, "..")
  : resolve(here, "..", "..", "..", "forum-theme");
const argv = process.argv.slice(2);
const outDir = resolve(argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : join(forumRoot, "preview", "screenshots"));
const chromeLib = process.env.OIL_CHROME_LIB;
if (!chromeLib) throw new Error("OIL_CHROME_LIB is required: set it to the absolute path of oil-ui's scripts/chrome.mjs");
const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json; charset=utf-8" };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
await mkdir(outDir, { recursive: true });

const serverHits = [];
const server = createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, "http://x");
    if (reqUrl.pathname === "/auth/oidc" || reqUrl.pathname.endsWith("/auth/oidc")) {
      serverHits.push(req.url);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(`<!doctype html><html><head><meta charset="utf-8"><title>OIDC redirect stub</title></head><body><h1>科研账号登录页（本地占位）</h1><pre>${req.url.replace(/</g, "&lt;")}</pre></body></html>`);
    }
    if (reqUrl.pathname === "/theme/direct-login.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      return res.end(await readFile(join(forumRoot, "theme", "direct-login.js")));
    }
    const file = normalize(join(forumRoot, decodeURIComponent(reqUrl.pathname)));
    if (!file.startsWith(forumRoot) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("not found");
    }
    // 只给带 ws-direct-test=1 的预览页注入脚本（模拟扩展在页面加载 direct-login.js），不改静态预览页本身
    if (reqUrl.pathname.startsWith("/preview/pages/") && reqUrl.pathname.endsWith(".html") && reqUrl.searchParams.get("ws-direct-test") === "1") {
      const html = (await readFile(file, "utf8")).replace("</body>", '<script src="/theme/direct-login.js"></script>\n</body>');
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(html);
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
const origin = `http://127.0.0.1:${port}`;

const { createChrome } = await import(new URL(`file:///${chromeLib}`).href);
const browser = createChrome({ prefix: "ws-direct-login-" });
const wsUrl = await browser.launch();
let ws, seq = 0;
const pending = new Map();
await new Promise((ok, no) => { ws = new WebSocket(wsUrl); ws.onopen = ok; ws.onerror = no; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
  const id = ++seq;
  const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); no(new Error(`${method}: CDP timeout 15000ms`)); } }, 15000);
  pending.set(id, (m) => { clearTimeout(timer); return m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result); });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);
await S("Page.enable"); await S("Runtime.enable");
await S("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

const evaluate = async (expr) => {
  const r = await S("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (expr, ms = 8000) => {
  const t = Date.now(); let lastErr;
  while (Date.now() - t < ms) { try { if (await evaluate(expr)) return true; } catch (e) { lastErr = e; } await sleep(100); }
  throw new Error(`timeout: ${expr}${lastErr ? " (" + lastErr.message.slice(0, 80) + ")" : ""}`);
};
const waitHref = async (pred, ms = 8000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { try { const u = await evaluate("location.href"); if (pred(u)) return u; } catch (e) { /* 导航切换中 */ } await sleep(80); }
  throw new Error("timeout waiting for location.href");
};
const nav = async (path) => {
  await S("Page.navigate", { url: origin + path });
  await waitFor(`document.readyState === 'complete'`);
  await sleep(350);
};
const goBack = async () => {
  const h = await S("Page.getNavigationHistory");
  const entry = h.entries[h.currentIndex - 1];
  if (!entry) throw new Error("no history entry to go back to");
  await S("Page.navigateToHistoryEntry", { entryId: entry.id });
  await waitFor(`document.readyState === 'complete'`);
  await sleep(700);
};
const parseOidc = (href) => {
  const u = new URL(href);
  return { href: u.href, pathname: u.pathname, provider: u.searchParams.get("provider"), returnTo: u.searchParams.get("returnTo") };
};
const report = { generatedAt: new Date().toISOString(), origin, script: "theme/direct-login.js", steps: {} };

try {
  // —— 1) 点击页头登录按钮 ————————————————————————————————
  {
    log("step1: click header login");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=click";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.item-logIn button')`);
    const before = await evaluate(`({ cls: document.documentElement.classList.contains('ws-oidc-redirecting'), path: location.pathname + location.search, label: document.querySelector('.item-logIn button').textContent.trim() })`);
    const rect = await evaluate(`(() => { const r = document.querySelector('.item-logIn button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
    await S("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    await S("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    const targetHref = await waitHref((u) => u.includes("/auth/oidc"), 6000);
    await sleep(400);
    const finalHref = await evaluate("location.href");
    const parsed = parseOidc(finalHref);
    report.steps.click = {
      clicked: ".item-logIn button", label: before.label, buttonSize: { w: +rect.w.toFixed(1), h: +rect.h.toFixed(1) },
      before, targetHref, finalHref, ...parsed,
      expectedReturnTo: startPath, returnToMatches: parsed.returnTo === startPath,
      providerOk: parsed.provider === "werden", pathnameOk: parsed.pathname === "/auth/oidc",
      ok: parsed.provider === "werden" && parsed.pathname === "/auth/oidc" && parsed.returnTo === startPath,
    };
  }

  // —— 1b) flarum.core.app.forum.attribute('baseUrl') 可用时用带 baseUrl 的绝对地址（尾斜杠也能拼对）——
  {
    log("step1b: baseUrl from flarum.core.app");
    const injectedBase = origin + "/sub/";
    const { identifier } = await S("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.flarum = { core: { app: { forum: { attribute: function (k) { return k === "baseUrl" ? ${JSON.stringify(injectedBase)} : null; } } } } };`,
    });
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=baseurl";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.item-logIn button')`);
    const rect = await evaluate(`(() => { const r = document.querySelector('.item-logIn button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await S("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    await S("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    const targetHref = await waitHref((u) => u.includes("/auth/oidc"), 6000);
    await sleep(350);
    const finalHref = await evaluate("location.href");
    const u = new URL(finalHref);
    report.steps.baseUrl = {
      baseUrl: injectedBase, targetHref, finalHref, pathname: u.pathname,
      provider: u.searchParams.get("provider"), returnTo: u.searchParams.get("returnTo"),
      expectedPathname: "/sub/auth/oidc",
      ok: u.pathname === "/sub/auth/oidc" && u.searchParams.get("provider") === "werden" && u.searchParams.get("returnTo") === startPath,
    };
    await S("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }

  // —— 2) 动态插入 .LogInModal（observer）→ 加类 + 隐藏遮罩 + 开始跳转 ——————
  {
    log("step2: observer insert LogInModal");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=observer";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.item-logIn button')`);
    // 旧文档里装一个 class 变化记录器：ws-oidc-redirecting 出现时，把 ModalManager / Modal-backdrop 的计算样式同步写入
    // sessionStorage；跳到同源 stub 页后再读出来（同时证明「加类在跳转前已生效、遮罩已隐藏」）。
    await evaluate(`(() => {
      sessionStorage.removeItem('wsDirectTestState');
      let saved = false;
      new MutationObserver(() => {
        if (saved || !document.documentElement.classList.contains('ws-oidc-redirecting')) return;
        saved = true;
        const d = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).display : null; };
        const state = {
          redirectClass: true,
          className: document.documentElement.className,
          modalManagerDisplay: d('#ws-test-manager'),
          modalBackdropDisplay: d('#ws-test-backdrop'),
          logInModalCount: document.querySelectorAll('.LogInModal').length,
          logInModalVisible: [...document.querySelectorAll('.LogInModal')].some((el) => el.getClientRects().length > 0),
        };
        try { sessionStorage.setItem('wsDirectTestState', JSON.stringify(state)); } catch (e) {}
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
      return true;
    })()`);
    const injected = await evaluate(`(() => {
      const manager = document.createElement('div'); manager.className = 'ModalManager modal'; manager.id = 'ws-test-manager';
      const modal = document.createElement('div'); modal.className = 'LogInModal';
      modal.innerHTML = '<div class="Modal-content"><div class="Modal-body">示例登录弹窗</div></div>';
      manager.appendChild(modal); document.body.appendChild(manager);
      const backdrop = document.createElement('div'); backdrop.className = 'Modal-backdrop backdrop'; backdrop.id = 'ws-test-backdrop';
      document.body.appendChild(backdrop);
      return { modal: !!document.querySelector('.LogInModal'), manager: !!manager, backdrop: !!backdrop };
    })()`);
    const targetHref = await waitHref((u) => u.includes("/auth/oidc"), 6000);
    await sleep(400);
    const finalHref = await evaluate("location.href");
    const rawState = await evaluate("sessionStorage.getItem('wsDirectTestState')");
    const pendingState = rawState ? JSON.parse(rawState) : null;
    const parsed = parseOidc(finalHref);
    report.steps.observer = {
      injected, targetHref, finalHref, ...parsed,
      expectedReturnTo: startPath, returnToMatches: parsed.returnTo === startPath,
      pendingState,
      ok: !!pendingState && pendingState.redirectClass === true && pendingState.modalManagerDisplay === "none" && pendingState.modalBackdropDisplay === "none" && pendingState.logInModalVisible === false && parsed.provider === "werden" && parsed.pathname === "/auth/oidc" && parsed.returnTo === startPath,
    };

    // —— 2b) ws-oidc-redirecting 的视觉隐藏效果（在不加载脚本的正常登录弹窗上手动加类）——
    log("step2b: css hide with redirect class");
    await nav("/preview/pages/login.html?theme=light&run=hide");
    await waitFor(`!!document.querySelector('.LogInModal')`);
    const beforeHide = await evaluate(`(() => { const cs = (sel) => getComputedStyle(document.querySelector(sel)).display; return { modalManager: cs('.ModalManager.modal'), backdrop: cs('.Modal-backdrop'), modalVisible: document.querySelector('.LogInModal').getClientRects().length > 0 }; })()`);
    await evaluate(`document.documentElement.classList.add('ws-oidc-redirecting'); true`);
    await sleep(150);
    const afterHide = await evaluate(`(() => { const cs = (sel) => getComputedStyle(document.querySelector(sel)).display; return { modalManager: cs('.ModalManager.modal'), backdrop: cs('.Modal-backdrop'), modalVisible: document.querySelector('.LogInModal').getClientRects().length > 0, visibleOverlays: [...document.querySelectorAll('.ModalManager, .Modal-backdrop')].filter((el) => el.getClientRects().length > 0).length }; })()`);
    const shot = await S("Page.captureScreenshot", { format: "png" });
    await writeFile(join(outDir, "v122-direct-login-redirecting.png"), Buffer.from(shot.data, "base64"));
    report.steps.cssHide = { beforeHide, afterHide, screenshot: "v122-direct-login-redirecting.png", ok: beforeHide.modalVisible === true && afterHide.modalManager === "none" && afterHide.backdrop === "none" && afterHide.modalVisible === false && afterHide.visibleOverlays === 0 };
  }

  // —— 3) 别的 modal（模拟 OIDC 注册确认）不触发 ————————————————
  {
    log("step3: non-login modal must not redirect");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=confirm";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.item-logIn button')`);
    const hitsBefore = serverHits.length;
    await evaluate(`(() => {
      const m = document.createElement('div'); m.className = 'ModalManager modal'; m.id = 'ws-confirm-manager';
      m.innerHTML = '<div class="Modal Modal--small ConfirmModal"><div class="Modal-content"><div class="Modal-body">注册确认（示例）</div></div></div>';
      document.body.appendChild(m); return true;
    })()`);
    await sleep(900);
    const state = await evaluate(`({ redirectClass: document.documentElement.classList.contains('ws-oidc-redirecting'), path: location.pathname + location.search, managerDisplay: getComputedStyle(document.querySelector('#ws-confirm-manager')).display })`);
    report.steps.nonLoginModal = { injected: ".ConfirmModal（不含 .LogInModal）", state, newServerHits: serverHits.length - hitsBefore, ok: state.redirectClass === false && state.path === startPath && state.managerDisplay !== "none" && serverHits.length === hitsBefore };
  }

  // —— 4) 降级：不加载脚本时，原单按钮登录弹窗仍正常 ————————————
  {
    log("step4: fallback without script");
    const startPath = "/preview/pages/login.html?theme=light&run=fallback";
    serverHits.length = 0;
    await nav(startPath);
    await waitFor(`!!document.querySelector('.LogInModal .LogInButton--oidc')`);
    const state = await evaluate(`(() => {
      const modal = document.querySelector('.LogInModal'); const oidc = modal.querySelector('.LogInButton--oidc');
      const mr = modal.getBoundingClientRect(); const or = oidc.getBoundingClientRect(); const form = modal.querySelector('.Modal-body > .Form');
      return {
        scriptLoaded: !!document.querySelector('script[src="/theme/direct-login.js"]'),
        redirectClass: document.documentElement.classList.contains('ws-oidc-redirecting'),
        path: location.pathname + location.search,
        modalVisible: modal.getClientRects().length > 0,
        oidcVisible: oidc.getClientRects().length > 0, oidcText: oidc.textContent.trim(),
        oidcLeftInset: +(or.left - mr.left).toFixed(1), oidcRightInset: +(mr.right - or.right).toFixed(1),
        formDisplay: form ? getComputedStyle(form).display : null,
        modalManagerDisplay: getComputedStyle(document.querySelector('.ModalManager.modal')).display,
      };
    })()`);
    const shot = await S("Page.captureScreenshot", { format: "png" });
    await writeFile(join(outDir, "v122-direct-login-fallback.png"), Buffer.from(shot.data, "base64"));
    report.steps.fallback = { startPath, state, redirected: serverHits.length > 0, screenshot: "v122-direct-login-fallback.png", ok: state.scriptLoaded === false && state.redirectClass === false && state.modalVisible === true && state.oidcVisible === true && state.formDisplay === "none" && Math.abs(state.oidcLeftInset - state.oidcRightInset) < 0.5 && serverHits.length === 0 };
  }

  // —— 5) 游客点「发起讨论」→ 直接跳 /auth/oidc（不再弹隐藏登录框）+ 记录登录后恢复意图 ————
  {
    log("step5: guest click new discussion");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=newdiscuss";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.IndexPage-newDiscussion')`);
    await evaluate("sessionStorage.clear(); true");
    const hitsBefore = serverHits.length;
    const btn = await evaluate(`(() => { const b = document.querySelector('.IndexPage-newDiscussion'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, aria: b.getAttribute('aria-label'), text: b.textContent.trim() }; })()`);
    await S("Input.dispatchMouseEvent", { type: "mousePressed", x: btn.x, y: btn.y, button: "left", clickCount: 1 });
    await S("Input.dispatchMouseEvent", { type: "mouseReleased", x: btn.x, y: btn.y, button: "left", clickCount: 1 });
    await waitHref((u) => u.includes("/auth/oidc"), 6000);
    await sleep(350);
    const finalHref = await evaluate("location.href");
    const parsed = parseOidc(finalHref);
    const rawIntent = await evaluate("sessionStorage.getItem('werden-login-intent')");
    const intent = rawIntent ? JSON.parse(rawIntent) : null;
    report.steps.newDiscussion = {
      button: btn, targetHref: finalHref, ...parsed,
      returnToMatches: parsed.returnTo === startPath,
      intent,
      intentOk: !!intent && intent.action === "new-discussion" && intent.path === startPath,
      newServerHits: serverHits.length - hitsBefore,
      ok: parsed.provider === "werden" && parsed.pathname === "/auth/oidc" && parsed.returnTo === startPath && !!intent && intent.action === "new-discussion" && intent.path === startPath && serverHits.length === hitsBefore + 1,
    };
  }

  // —— 6) 跳 Keycloak 后浏览器「后退」返回（bfcache 恢复）→ 页面恢复可点击，再点「发起讨论」仍会跳转 ————
  {
    log("step6: bfcache back after redirect, then click again");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=back";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.IndexPage-newDiscussion')`);
    await evaluate("sessionStorage.clear(); window.__pageshowPersisted = null; window.addEventListener('pageshow', (e) => { window.__pageshowPersisted = e.persisted; }); true");
    const clickAt = async () => {
      const p = await evaluate(`(() => { const b = document.querySelector('.IndexPage-newDiscussion'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await S("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 });
      await S("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 });
      await waitHref((u) => u.includes("/auth/oidc"), 6000);
      await sleep(300);
      return await evaluate("location.href");
    };
    const firstHref = await clickAt();
    const hitsBefore = serverHits.length; // after the first redirect
    await goBack();
    const afterBack = await evaluate(`(() => ({ path: location.pathname + location.search, htmlClass: document.documentElement.className, redirectClass: document.documentElement.classList.contains('ws-oidc-redirecting'), persisted: window.__pageshowPersisted, hasButton: !!document.querySelector('.IndexPage-newDiscussion') }))()`);
    const secondHref = await clickAt();
    report.steps.backFromLogin = {
      startPath, firstHref, hitsBefore, afterBack, secondHref,
      secondRedirected: secondHref.includes("/auth/oidc"),
      ok: afterBack.path === startPath && afterBack.redirectClass === false && afterBack.persisted === true && secondHref.includes("/auth/oidc") && serverHits.length === hitsBefore + 1,
    };
    console.log("  persisted:", afterBack.persisted, "| afterBack redirectClass:", afterBack.redirectClass, "| secondRedirected:", secondHref.includes("/auth/oidc"));
  }

  // —— 6b) 模拟旧版卡死态：html 上带着 .ws-oidc-redirecting 时收到 pageshow(persisted) → 类被清理 ————
  {
    log("step6b: pageshow(persisted) clears stale redirect class");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=pageshow";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.IndexPage-newDiscussion')`);
    await evaluate(`document.documentElement.classList.add('ws-oidc-redirecting'); window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); true`);
    await sleep(300);
    const state = await evaluate(`({ redirectClass: document.documentElement.classList.contains('ws-oidc-redirecting'), className: document.documentElement.className })`);
    report.steps.pageshowReset = { state, ok: state.redirectClass === false };
  }

  // —— 6c) v1.2.5：bfcache 恢复时残留的登录弹窗被关掉且不再自动跳走；之后新的 .LogInModal 仍触发跳转 ——
  {
    log("step6c: leftover LogInModal on pageshow(persisted) is closed, new modal still redirects");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=pageshow-modal";
    await nav(startPath);
    await waitFor(`!!document.querySelector('.IndexPage-newDiscussion')`);
    const hitsBefore = serverHits.length;
    await evaluate(`(() => {
      // emulate Flarum's async modal close (Mithril redraw): .LogInModal stays in the DOM for a moment after app.modal.close()
      window.flarum = { core: { app: { modal: { close: function () {
        setTimeout(function () {
          const m = document.getElementById('ws-leftover-manager'); if (m && m.parentNode) m.parentNode.removeChild(m);
          const b = document.getElementById('ws-leftover-backdrop'); if (b && b.parentNode) b.parentNode.removeChild(b);
        }, 60);
      } } } } };
      const manager = document.createElement('div'); manager.className = 'ModalManager modal'; manager.id = 'ws-leftover-manager';
      const modal = document.createElement('div'); modal.className = 'LogInModal';
      modal.innerHTML = '<div class="Modal-content"><div class="Modal-body">残留登录弹窗</div></div>';
      manager.appendChild(modal); document.body.appendChild(manager);
      const backdrop = document.createElement('div'); backdrop.className = 'Modal-backdrop backdrop'; backdrop.id = 'ws-leftover-backdrop';
      document.body.appendChild(backdrop);
      document.documentElement.classList.add('ws-oidc-redirecting');
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      return true;
    })()`);
    await sleep(600);
    const afterRestore = await evaluate(`({ path: location.pathname + location.search, redirectClass: document.documentElement.classList.contains('ws-oidc-redirecting'), logInModalCount: document.querySelectorAll('.LogInModal').length, managerCount: document.querySelectorAll('#ws-leftover-manager').length, backdropCount: document.querySelectorAll('#ws-leftover-backdrop').length })`);
    const noRedirect = serverHits.length === hitsBefore;
    await evaluate(`(() => { const m = document.createElement('div'); m.className = 'ModalManager modal'; const modal = document.createElement('div'); modal.className = 'LogInModal'; modal.innerHTML = '<div class="Modal-body">新的登录弹窗</div>'; m.appendChild(modal); document.body.appendChild(m); return true; })()`);
    let redirected = false;
    try { await waitHref((u) => u.includes("/auth/oidc"), 4000); redirected = true; } catch { redirected = false; }
    report.steps.leftoverModalOnBack = { afterRestore, noRedirect, redirected, ok: afterRestore.path === startPath && afterRestore.redirectClass === false && afterRestore.logInModalCount === 0 && afterRestore.managerCount === 0 && afterRestore.backdropCount === 0 && noRedirect && redirected && serverHits.length === hitsBefore + 1 };
    console.log("  afterRestore:", JSON.stringify(afterRestore), "| noRedirect:", noRedirect, "| newModalRedirected:", redirected);
  }

  // —— 7) 登录成功回到原页后，自动恢复「发起讨论」（仅已登录 + 同页 + 有意图时）————
  const withResumeStub = async (userJson) => {
    const { identifier } = await S("Page.addScriptToEvaluateOnNewDocument", {
      source: `try { if (!sessionStorage.getItem('werden-login-intent')) sessionStorage.setItem('werden-login-intent', JSON.stringify({ action: 'new-discussion', path: location.pathname + location.search, at: Date.now() })); } catch (e) {}
        window.__clicks = [];
        document.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('.IndexPage-newDiscussion')) window.__clicks.push({ prevented: e.defaultPrevented }); }, false);
        window.flarum = { core: { app: { session: { user: ${userJson} }, forum: { attribute: function () { return null; } } } } };`,
    });
    return identifier;
  };
  {
    log("step7: resume new-discussion after login");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=resume";
    await nav("/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=clear");
    await evaluate("sessionStorage.clear(); true");
    const id = await withResumeStub("{ id: 15, username: 'demo' }");
    await nav(startPath);
    let clicks = [];
    for (let i = 0; i < 40; i++) {
      clicks = await evaluate("window.__clicks || []");
      if (clicks.length > 0) break;
      await sleep(200);
    }
    await sleep(400);
    const state = await evaluate(`({ clicks: window.__clicks || [], intent: sessionStorage.getItem('werden-login-intent'), loggedInUiClass: document.documentElement.className, path: location.pathname + location.search })`);
    report.steps.resumeAfterLogin = { startPath, clicks, state, ok: clicks.length === 1 && clicks[0].prevented === false && state.intent === null && state.path === startPath };
    await S("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
    await evaluate("sessionStorage.clear(); true");
  }

  // —— 7b) 未登录（取消登录回到游客页）时不自动点按钮，并清掉意图 ————
  {
    log("step7b: guest with stale intent must not auto-click");
    const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=resume-guest";
    const id = await withResumeStub("null");
    await nav(startPath);
    await sleep(2500);
    const state = await evaluate(`({ clicks: window.__clicks || [], intent: sessionStorage.getItem('werden-login-intent'), redirectClass: document.documentElement.classList.contains('ws-oidc-redirecting') })`);
    report.steps.resumeGuest = { startPath, state, ok: state.clicks.length === 0 && state.intent === null && state.redirectClass === false };
    await S("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
    await evaluate("sessionStorage.clear(); true");
  }

  // —— 8) 键盘：聚焦「发起讨论」按 Enter / 空格 也能触发跳转 ————
  {
    log("step8: keyboard activation on new discussion");
    const activate = async (key, code, vk, text) => {
      await S("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text } : {}) });
      await S("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    };
    const results = {};
    for (const [name, key, code, vk, text] of [["enter", "Enter", "Enter", 13, "\r"], ["space", " ", "Space", 32, " "]]) {
      const startPath = `/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=key-${name}`;
      await nav(startPath);
      await waitFor(`!!document.querySelector('.IndexPage-newDiscussion')`);
      await evaluate("sessionStorage.clear(); document.querySelector('.IndexPage-newDiscussion').focus(); true");
      await activate(key, code, vk, text);
      let href = "";
      try { href = await waitHref((u) => u.includes("/auth/oidc"), 4000); } catch (e) { href = await evaluate("location.href"); }
      const parsed = parseOidc(href);
      results[name] = { href, returnTo: parsed.returnTo, ok: href.includes("/auth/oidc") && parsed.returnTo === startPath };
    }
    // 登录按钮的键盘激活
    {
      const startPath = "/preview/pages/index-guest.html?ws-direct-test=1&theme=light&run=key-login";
      await nav(startPath);
      await waitFor(`!!document.querySelector('.item-logIn button')`);
      await evaluate("document.querySelector('.item-logIn button').focus(); true");
      await activate("Enter", "Enter", 13, "\r");
      let href = "";
      try { href = await waitHref((u) => u.includes("/auth/oidc"), 4000); } catch (e) { href = await evaluate("location.href"); }
      const parsed = parseOidc(href);
      results.loginEnter = { href, returnTo: parsed.returnTo, ok: href.includes("/auth/oidc") && parsed.returnTo === startPath };
    }
    report.steps.keyboard = { results, ok: Object.values(results).every((r) => r.ok) };
  }

  report.serverHits = [...serverHits];
  report.allOk = Object.values(report.steps).every((s) => s.ok === true);
} catch (e) {
  report.error = String(e && e.stack ? e.stack : e);
  report.allOk = false;
}

await writeFile(join(outDir, "direct-login-test-report.json"), JSON.stringify(report, null, 2), "utf8");
for (const [name, s] of Object.entries(report.steps)) {
  console.log("===", name, s.ok ? "OK" : "FAIL");
  if (name === "click") console.log("  target:", s.targetHref, "\n  returnToMatches:", s.returnToMatches, "| provider:", s.provider);
  if (name === "baseUrl") console.log("  target:", s.targetHref, "| pathname:", s.pathname, "| provider:", s.provider);
  if (name === "observer") console.log("  target:", s.targetHref, "\n  pendingState:", JSON.stringify(s.pendingState), "\n  returnToMatches:", s.returnToMatches);
  if (name === "cssHide") console.log("  before:", JSON.stringify(s.beforeHide), "\n  after:", JSON.stringify(s.afterHide));
  if (name === "nonLoginModal") console.log("  state:", JSON.stringify(s.state), "| newServerHits:", s.newServerHits);
  if (name === "fallback") console.log("  state:", JSON.stringify(s.state), "| redirected:", s.redirected);
  if (name === "newDiscussion") console.log("  target:", s.targetHref, "| returnToMatches:", s.returnToMatches, "| intent:", JSON.stringify(s.intent));
  if (name === "backFromLogin") console.log("  afterBack:", JSON.stringify(s.afterBack), "| secondRedirected:", s.secondRedirected);
  if (name === "resumeAfterLogin") console.log("  clicks:", JSON.stringify(s.clicks), "| state:", JSON.stringify(s.state));
  if (name === "resumeGuest") console.log("  state:", JSON.stringify(s.state));
  if (name === "keyboard") console.log("  results:", JSON.stringify(s.results));
}
if (report.error) console.log("ERROR:", report.error);
console.log("allOk:", report.allOk);
await Promise.race([browser.stop(ws).catch(() => {}), sleep(4000)]);
server.closeAllConnections?.();
server.close();
process.exit(report.allOk ? 0 : 2);
