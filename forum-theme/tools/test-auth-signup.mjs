// v1.2.7 本地验收（本地注册入口 + 本地邮箱/密码登录 + 保留科研账号 OIDC 按钮）：
//  - 夹具页 DOM 照 2026-12-26 线上 Flarum 2.1 只读探测（登录/注册弹窗、floxum-oidc 按钮）；Flarum 弹窗/会话由夹具脚本模拟；
//  - 加载真实 theme/forum.css + theme/forum-tokens.css（通过 forum.css 的 @import）+ theme/direct-login.js；
//  - 验 CSS 可见性、桌面/深色/390 宽布局截图、OIDC 点击跳转等待态与 8s 看门狗、本地登录/注册后恢复「发起讨论」、
//    bfcache pageshow 清理、OIDC 整页返回（scenario=resume）恢复、module.exports 导出、控制台无报错。
// 用法：set OIL_CHROME_LIB=<oil-ui>/scripts/chrome.mjs && node tools/test-auth-signup.mjs [--out <dir>]
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { join, extname, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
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

const jsSource = await readFile(join(forumRoot, "theme", "direct-login.js"), "utf8");
const fixtureFile = join(forumRoot, "tools", "fixtures", "auth-signup.html");
if (!existsSync(fixtureFile)) throw new Error("fixture missing: " + fixtureFile);

// —— 0) node 级：module.exports 空扩展导出（Flarum 2.1 bootExtensions 要求）——
let moduleExportOk = false, moduleExportDetail = "";
try {
  const sandbox = {
    module: { exports: undefined },
    window: { addEventListener() {} },
    document: { addEventListener() {}, readyState: "complete", querySelector() { return null; }, documentElement: { classList: { add() {}, remove() {} } } },
    location: { pathname: "/", search: "" },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    setInterval, clearInterval, setTimeout,
  };
  vm.runInNewContext(jsSource, sandbox);
  const mod = sandbox.module.exports;
  moduleExportOk = !!(mod && Array.isArray(mod.extend) && mod.extend.length === 0);
  moduleExportDetail = JSON.stringify(mod);
} catch (e) {
  moduleExportDetail = String(e && e.message || e);
}

const server = createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, "http://x");
    if (reqUrl.pathname === "/favicon.ico") { res.writeHead(204); return res.end(); }
    if (reqUrl.pathname === "/fixture") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(await readFile(fixtureFile));
    }
    const file = normalize(join(forumRoot, decodeURIComponent(reqUrl.pathname)));
    if (!file.startsWith(forumRoot) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(await readFile(file));
  } catch (e) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end(String(e));
  }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

const { createChrome } = await import(new URL(`file:///${chromeLib}`).href);
const browser = createChrome({ prefix: "ws-auth-signup-" });
const wsUrl = await browser.launch();
let ws, seq = 0; const pending = new Map(); const pageErrors = []; const oidcRequests = [];
await new Promise((ok, no) => { ws = new WebSocket(wsUrl); ws.onopen = ok; ws.onerror = no; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (!m.method) return;
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails || {};
    pageErrors.push({ source: "exception", text: (d.text || "") + (d.exception?.description ? ": " + d.exception.description : ""), url: d.url || null });
  } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
    pageErrors.push({ source: "console.error", text: (m.params.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || "")).join(" ").slice(0, 300) });
  } else if (m.method === "Log.entryAdded" && m.params.entry?.level === "error") {
    pageErrors.push({ source: "log.error", text: (m.params.entry.text || "").slice(0, 300), url: m.params.entry.url || null });
  } else if (m.method === "Network.requestWillBeSent") {
    const u = m.params.request?.url || "";
    if (u.includes("/auth/oidc")) oidcRequests.push(u);
  }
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
await S("Page.enable"); await S("Runtime.enable"); await S("Log.enable"); await S("Network.enable");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expr) => {
  const r = await S("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
};
const waitFor = async (expr, ms = 8000) => {
  const t = Date.now(); let lastErr;
  while (Date.now() - t < ms) { try { if (await evaluate(expr)) return true; } catch (e) { lastErr = e; } await sleep(100); }
  throw new Error(`timeout: ${expr}${lastErr ? " (" + lastErr.message.slice(0, 80) + ")" : ""}`);
};
const shot = async (name) => {
  const png = await S("Page.captureScreenshot", { format: "png" });
  await writeFile(join(outDir, name), Buffer.from(png.data, "base64"));
  return name;
};
const setViewport = async (w, h, dpr = 1, mobile = false) => S("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile });
const nav = async (path) => {
  await S("Page.navigate", { url: "about:blank" }); await sleep(150);
  await S("Page.navigate", { url: origin + path });
  await waitFor(`document.readyState === 'complete' && !!window.app && !!window.__fixture`, 15000);
  await sleep(300);
};
async function realClick(selectorExpr) {
  const box = await evaluate(`(() => { const el = (${selectorExpr}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
  if (!box || box.w === 0 || box.h === 0) throw new Error("click target not visible: " + selectorExpr);
  await S("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await S("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await S("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
}
async function setInput(selector, value) {
  await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
}

const report = { generatedAt: new Date().toISOString(), origin, theme: "v1.2.7", steps: {}, errors: pageErrors };
try {
  await setViewport(1440, 1000, 1, false);
  report.steps.moduleExport = { ok: moduleExportOk, detail: moduleExportDetail };

  // —— 1) 页头注册/登录入口可见（浅色桌面）——
  await nav("/fixture");
  const header = await evaluate(`(() => {
    const s = document.querySelector('.Header-secondary .item-signUp'), l = document.querySelector('.Header-secondary .item-logIn');
    const info = (el) => { if (!el) return null; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { display: cs.display, visibility: cs.visibility, width: r.width, height: r.height, text: (el.innerText || '').trim() }; };
    const btn = document.querySelector('.Header-secondary .item-signUp .Button');
    return { signUp: info(s), logIn: info(l), signUpButtonColor: btn ? getComputedStyle(btn).color : null, signUpButtonWeight: btn ? getComputedStyle(btn).fontWeight : null };
  })()`);
  await shot("v127-header-guest-light.png");
  report.steps.headerEntry = { ...header, ok: !!header.signUp && header.signUp.display !== "none" && header.signUp.width > 20 && header.signUp.text.includes("注册") && !!header.logIn && header.logIn.display !== "none" };

  // —— 2) 登录弹窗（浅色桌面）：本地表单 + 立即注册可见，忘记密码隐藏，OIDC 按钮全宽 ——
  await realClick(`document.getElementById('fixtureLogIn')`);
  await waitFor(`!!document.querySelector('.LogInModal .Modal-body > .Form')`, 4000); await sleep(350);
  const loginInfo = await evaluate(`(() => {
    const q = (s) => document.querySelector(s);
    const form = q('.LogInModal .Modal-body > .Form');
    const oidc = q('.LogInModal .LogInButton--oidc');
    const signUp = q('.LogInModal-signUp');
    const forgot = q('.LogInModal-forgotPassword');
    const ids = q('.LogInModal [name="identification"]'), pw = q('.LogInModal [name="password"]');
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) }; };
    return {
      path: location.pathname, redirectClass: document.documentElement.classList.contains('ws-oidc-redirecting'),
      title: (q('.LogInModal .Modal-header')?.innerText || '').trim(),
      formDisplay: form ? getComputedStyle(form).display : null, formRect: rect(form),
      oidcRect: rect(oidc), oidcDisplay: oidc ? getComputedStyle(oidc).display : null,
      identification: rect(ids), identificationAria: ids?.getAttribute('aria-label'), password: rect(pw),
      signUpDisplay: signUp ? getComputedStyle(signUp).display : null, signUpText: (signUp?.innerText || '').trim(),
      forgotDisplay: forgot ? getComputedStyle(forgot).display : null,
      footerDisplay: getComputedStyle(q('.LogInModal .Modal-footer')).display,
      bodyText: (q('.LogInModal .Modal-body')?.innerText || '').replace(/\\s+/g, ' ').trim(),
    };
  })()`);
  await shot("v127-login-modal-light.png");
  report.steps.loginModalLight = { ...loginInfo, ok: loginInfo.path === "/fixture" && loginInfo.redirectClass === false && loginInfo.title === "登录" && loginInfo.formDisplay !== "none" && loginInfo.formRect && loginInfo.formRect.h > 120 && loginInfo.oidcDisplay === "flex" && Math.abs(loginInfo.oidcRect.w - loginInfo.formRect.w) <= 2 && loginInfo.identification && loginInfo.identification.h >= 38 && loginInfo.password && loginInfo.password.h >= 38 && loginInfo.signUpDisplay !== "none" && loginInfo.signUpText.includes("立即注册") && loginInfo.forgotDisplay === "none" && loginInfo.footerDisplay !== "none" };

  // —— 3) 注册弹窗（浅色桌面）：用户名 / 邮箱 / 密码 三个字段 + OIDC 按钮 + 已有帐号登录 ——
  await realClick(`document.querySelector('.LogInModal-signUp button')`);
  await waitFor(`!!document.querySelector('.SignUpModal .Modal-body > .Form')`, 4000); await sleep(350);
  const signupInfo = await evaluate(`(() => {
    const q = (s) => document.querySelector(s);
    const form = q('.SignUpModal .Modal-body > .Form'); const oidc = q('.SignUpModal .LogInButton--oidc');
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
    const fields = [...document.querySelectorAll('.SignUpModal .Form .FormControl')].map((el) => ({ name: el.getAttribute('name'), type: el.getAttribute('type'), placeholder: el.getAttribute('placeholder'), rect: rect(el) }));
    const labels = [...document.querySelectorAll('.SignUpModal .Form label.label')].map((el) => el.innerText.trim());
    return { title: (q('.SignUpModal .Modal-header')?.innerText || '').trim(), formDisplay: form ? getComputedStyle(form).display : null, formRect: rect(form), oidcRect: rect(oidc), fields, labels,
      submitText: (q('.SignUpModal .Form button[type=submit]')?.innerText || '').trim(), footerText: (q('.SignUpModal .Modal-footer')?.innerText || '').replace(/\\s+/g, ' ').trim(),
      bodyText: (q('.SignUpModal .Modal-body')?.innerText || '').replace(/\\s+/g, ' ').trim() };
  })()`);
  await shot("v127-signup-modal-light.png");
  const signupOk = signupInfo.title === "注册" && signupInfo.formDisplay !== "none" && signupInfo.fields.length === 3
    && signupInfo.fields.map((f) => f.name).join(",") === "username,email,password"
    && signupInfo.fields.map((f) => f.type).join(",") === "text,email,password"
    && signupInfo.fields.every((f) => f.rect && f.rect.h >= 38 && f.rect.w >= 200)
    && signupInfo.oidcRect && Math.abs(signupInfo.oidcRect.w - signupInfo.formRect.w) <= 2
    && signupInfo.submitText === "注册" && signupInfo.footerText.includes("已有帐号") && signupInfo.labels.join(",") === "用户名,邮箱,密码";
  report.steps.signupModalLight = { ...signupInfo, ok: signupOk };

  // —— 4) 深色：OIDC 按钮不能用墨色行内样式沉进深底；两张截图 ——
  await evaluate(`document.documentElement.setAttribute('data-theme', 'dark'); true`); await sleep(300);
  const darkInfo = await evaluate(`(() => { const o = document.querySelector('.SignUpModal .LogInButton--oidc'); const cs = getComputedStyle(o); const f = document.querySelector('.SignUpModal .FormControl'); return { oidcBg: cs.backgroundColor, oidcColor: cs.color, inlineBg: o.style.backgroundColor, inputBg: getComputedStyle(f).backgroundColor, inputColor: getComputedStyle(f).color, pageBg: getComputedStyle(document.body).backgroundColor }; })()`);
  await shot("v127-signup-modal-dark.png");
  await realClick(`document.querySelector('.SignUpModal [data-close]')`); await sleep(350);
  await realClick(`document.getElementById('fixtureLogIn')`); await waitFor(`!!document.querySelector('.LogInModal')`, 4000); await sleep(350);
  await shot("v127-login-modal-dark.png");
  report.steps.darkTheme = { ...darkInfo, ok: darkInfo.oidcBg !== darkInfo.inlineBg && darkInfo.oidcBg !== "rgb(26, 35, 50)", screenshot: "v127-signup-modal-dark.png, v127-login-modal-dark.png" };

  // —— 5) 手机 390 宽：弹窗不溢出、字段可输入 ——
  await setViewport(390, 844, 2, true);
  await nav("/fixture");
  await evaluate(`document.getElementById('fixtureSignUp').click(); true`);
  await waitFor(`!!document.querySelector('.SignUpModal .Modal-body > .Form')`, 4000); await sleep(400);
  const mobileSignup = await evaluate(`(() => {
    const modal = document.querySelector('.SignUpModal'); const r = modal.getBoundingClientRect();
    const inputs = [...document.querySelectorAll('.SignUpModal .Form .FormControl')].map((el) => Math.round(el.getBoundingClientRect().width));
    const oidc = document.querySelector('.SignUpModal .LogInButton--oidc').getBoundingClientRect();
    const form = document.querySelector('.SignUpModal .Form').getBoundingClientRect();
    return { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, modalLeft: Math.round(r.left), modalRight: Math.round(r.right), modalWidth: Math.round(r.width), inputs, oidcWidth: Math.round(oidc.width), formWidth: Math.round(form.width) };
  })()`);
  await shot("v127-signup-modal-mobile.png");
  await evaluate(`document.querySelector('.SignUpModal [data-goto-login]').click(); true`);
  await waitFor(`!!document.querySelector('.LogInModal .Modal-body > .Form')`, 4000); await sleep(350);
  const mobileLogin = await evaluate(`(() => { const m = document.querySelector('.LogInModal').getBoundingClientRect(); return { modalLeft: Math.round(m.left), modalRight: Math.round(m.right), innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, signUpVisible: getComputedStyle(document.querySelector('.LogInModal-signUp')).display !== 'none' }; })()`);
  await shot("v127-login-modal-mobile.png");
  const mobileOk = mobileSignup.scrollWidth <= mobileSignup.innerWidth + 1 && mobileSignup.modalLeft >= 0 && mobileSignup.modalRight <= mobileSignup.innerWidth + 1
    && mobileSignup.inputs.length === 3 && mobileSignup.inputs.every((w) => w >= 200) && Math.abs(mobileSignup.oidcWidth - mobileSignup.formWidth) <= 2
    && mobileLogin.scrollWidth <= mobileLogin.innerWidth + 1 && mobileLogin.modalLeft >= 0 && mobileLogin.modalRight <= mobileLogin.innerWidth + 1 && mobileLogin.signUpVisible;
  report.steps.mobile390 = { signup: mobileSignup, login: mobileLogin, ok: mobileOk };
  await setViewport(1440, 1000, 1, false);

  // —— 6) 点击科研账号按钮：跳转等待态（隐藏弹窗/遮罩）+ 不拦截 floxum 自己的 onclick + 8s 看门狗恢复 ——
  await nav("/fixture");
  await realClick(`document.getElementById('fixtureLogIn')`);
  await waitFor(`!!document.querySelector('.LogInModal')`, 4000); await sleep(250);
  await realClick(`document.querySelector('.LogInButton--oidc')`);
  await sleep(200);
  const during = await evaluate(`(() => { const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; }; return { cls: document.documentElement.classList.contains('ws-oidc-redirecting'), clicks: window.__fixture.oidcClicks, defaultPrevented: window.__fixture.oidcDefaultPrevented, visibleOverlays: [...document.querySelectorAll('.ModalManager, .Modal-backdrop')].filter(vis).length, path: location.pathname }; })()`);
  await shot("v127-oidc-redirecting.png");
  await sleep(8600);
  const afterWatchdog = await evaluate(`(() => { const m = document.querySelector('.LogInModal'); const r = m ? m.getBoundingClientRect() : null; return { cls: document.documentElement.classList.contains('ws-oidc-redirecting'), modalVisible: !!(m && r.width > 0 && r.height > 0 && getComputedStyle(m).display !== 'none') }; })()`);
  report.steps.oidcRedirecting = { during, afterWatchdog, ok: during.cls === true && during.clicks === 1 && during.defaultPrevented === false && during.visibleOverlays === 0 && during.path === "/fixture" && afterWatchdog.cls === false && afterWatchdog.modalVisible === true };

  // —— 7) 游客点「发起讨论」→ 打开登录弹窗（不跳转）→ 本地邮箱+密码登录 → 自动打开编辑器（恢复原操作）——
  await nav("/fixture?scenario=local-login");
  await realClick(`document.getElementById('fixtureNewDiscussion')`);
  await waitFor(`!!document.querySelector('.LogInModal')`, 4000); await sleep(300);
  const beforeLocal = await evaluate(`(() => { let intent = null; try { intent = JSON.parse(sessionStorage.getItem('werden-login-intent')); } catch (e) {} return { path: location.pathname + location.search, intent, cls: document.documentElement.classList.contains('ws-oidc-redirecting'), modal: !!document.querySelector('.LogInModal') }; })()`);
  await setInput('.LogInModal [name="identification"]', 'local@example.com');
  await setInput('.LogInModal [name="password"]', 'Passw0rd!');
  await realClick(`document.querySelector('.LogInModal button[type=submit]')`);
  await waitFor(`window.__fixture.loginSubmits === 1`, 3000);
  await sleep(1500);
  const afterLocal = await evaluate(`(() => { let intent = null; try { intent = sessionStorage.getItem('werden-login-intent'); } catch (e) {} return { path: location.pathname + location.search, composerOpens: window.__fixture.composerOpens, intent, user: window.__fixture.getUser(), loginWith: window.__fixture.loginWith, modals: document.querySelectorAll('#modal .Modal').length, composerVisible: !document.getElementById('fixtureComposer').hidden }; })()`);
  await shot("v127-resume-after-local-login.png");
  report.steps.localLoginResumes = { beforeLocal, afterLocal, ok: beforeLocal.path === "/fixture?scenario=local-login" && beforeLocal.intent && beforeLocal.intent.action === "new-discussion" && beforeLocal.cls === false && beforeLocal.modal === true && afterLocal.loginWith === "local@example.com" && afterLocal.user && afterLocal.user.id === 42 && afterLocal.composerOpens === 1 && afterLocal.intent === null && afterLocal.composerVisible === true };

  // —— 8) 游客点「发起讨论」→ 登录弹窗 → 立即注册 → 注册成功自动打开编辑器 ——
  await nav("/fixture?scenario=signup-resume");
  await realClick(`document.getElementById('fixtureNewDiscussion')`);
  await waitFor(`!!document.querySelector('.LogInModal')`, 4000); await sleep(250);
  await realClick(`document.querySelector('.LogInModal-signUp button')`);
  await waitFor(`!!document.querySelector('.SignUpModal')`, 4000); await sleep(250);
  await setInput('.SignUpModal [name="username"]', 'new_local_user');
  await setInput('.SignUpModal [name="email"]', 'new-local@example.com');
  await setInput('.SignUpModal [name="password"]', 'Passw0rd!');
  await realClick(`document.querySelector('.SignUpModal button[type=submit]')`);
  await waitFor(`window.__fixture.signupSubmits === 1`, 3000);
  await sleep(1500);
  const afterSignup = await evaluate(`(() => { let intent = null; try { intent = sessionStorage.getItem('werden-login-intent'); } catch (e) {} return { composerOpens: window.__fixture.composerOpens, intent, user: window.__fixture.getUser(), signupWith: window.__fixture.signupWith, modals: document.querySelectorAll('#modal .Modal').length, composerVisible: !document.getElementById('fixtureComposer').hidden }; })()`);
  await shot("v127-resume-after-signup.png");
  report.steps.signupResumes = { afterSignup, ok: afterSignup.signupWith && afterSignup.signupWith.username === "new_local_user" && afterSignup.signupWith.email === "new-local@example.com" && afterSignup.user && afterSignup.user.id === 43 && afterSignup.composerOpens === 1 && afterSignup.intent === null && afterSignup.composerVisible === true };

  // —— 9) bfcache：pageshow(persisted) 关闭残留弹窗（模拟 Mithril 60ms 异步移除）且不跳转、不自动点击 ——
  await nav("/fixture");
  await realClick(`document.getElementById('fixtureLogIn')`);
  await waitFor(`!!document.querySelector('.LogInModal')`, 4000); await sleep(250);
  await evaluate(`window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); true`);
  await sleep(50);
  const bfEarly = await evaluate(`({ cls: document.documentElement.classList.contains('ws-oidc-redirecting'), closeCalls: window.__fixture.closeCalls })`);
  await sleep(500);
  const bfLate = await evaluate(`({ modals: document.querySelectorAll('#modal .Modal').length, manager: document.querySelectorAll('#modal .ModalManager').length, closeCalls: window.__fixture.closeCalls, composerOpens: window.__fixture.composerOpens, path: location.pathname })`);
  report.steps.bfcacheRestore = { early: bfEarly, late: bfLate, ok: bfEarly.cls === false && bfEarly.closeCalls >= 1 && bfLate.modals === 0 && bfLate.manager === 0 && bfLate.composerOpens === 0 && bfLate.path === "/fixture" };

  // —— 10) OIDC 整页返回（场景：session 已有用户 + 意图已保存）：加载后自动点一次「发起讨论」并清掉意图 ——
  await nav("/fixture?scenario=resume");
  await sleep(1300);
  const resumeReload = await evaluate(`(() => { let intent = null; try { intent = sessionStorage.getItem('werden-login-intent'); } catch (e) {} return { composerOpens: window.__fixture.composerOpens, intent, user: window.__fixture.getUser() }; })()`);
  report.steps.reloadResume = { ...resumeReload, ok: resumeReload.user && resumeReload.user.id === 15 && resumeReload.composerOpens === 1 && resumeReload.intent === null };

  // —— 11) 无意外跳转 + 控制台无报错 ——
  report.oidcRequests = oidcRequests;
  report.steps.noUnexpectedRedirect = { oidcRequests: oidcRequests.length, ok: oidcRequests.length === 0 };
  report.errors = pageErrors.filter((e) => !/favicon\.ico/.test(e.url || "") && !/favicon\.ico/.test(e.text || ""));
  report.steps.noConsoleErrors = { errors: report.errors, ok: report.errors.length === 0 };

  report.allOk = Object.values(report.steps).every((s) => s.ok === true);
} catch (err) {
  report.fatal = String(err && err.stack || err);
  report.allOk = false;
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(join(outDir, "auth-signup-test-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  for (const [name, s] of Object.entries(report.steps)) log(s.ok ? "PASS" : "FAIL", name);
  if (report.fatal) log("FATAL", report.fatal.slice(0, 600));
  log("allOk:", report.allOk, "| report:", join(outDir, "auth-signup-test-report.json"));
  try { await browser.stop(ws); } catch { try { ws?.close(); } catch {} }
  server.close();
  process.exit(report.allOk ? 0 : 2);
}
