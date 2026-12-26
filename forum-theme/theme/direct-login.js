/*
 * Werden Science 社区 · 登录 / 注册弹窗增强（主题 v1.2.7）
 *
 * 2026-12-26 用户指示：论坛开放本地注册（邮箱 + 用户名 + 密码，不需要邮箱验证），
 * 同时保留「使用 Werden 科研账号登录」（OIDC / Keycloak）。因此 v1.2.7 起不再把登录入口
 * 直接跳去 Keycloak：页头「登录」「注册」和所有游客动作触发的 Flarum 原生弹窗照常打开，
 * 弹窗里同时有本地表单与科研账号按钮（floxum-oidc 注入的 .LogInButton--oidc）。
 *
 * 普通 IIFE 脚本，不依赖 webpack / import；Server 打包时放进主题扩展 js/forum.js，
 * 在 extend.php 用 Extend\Frontend('forum')->js(...) 注册。
 *
 * 本脚本只做四件事：
 *  1) 游客点「发起讨论」时不拦截点击（仍由 Flarum 打开登录弹窗），把意图
 *     （new-discussion + 当前路径）写入 sessionStorage；本地登录或 OIDC 整页返回后
 *     若意图未过期且还在同一路径，替用户点一次 .IndexPage-newDiscussion 打开编辑器；
 *  2) 点击科研账号按钮（.LogInButton--oidc）时给 <html> 加 .ws-oidc-redirecting，
 *     跳转等待期隐藏弹窗/遮罩（CSS 只在跳转时生效）；不阻止 floxum-oidc 自己的跳转。
 *     8 秒看门狗兜底清除，避免导航被阻止时弹窗一直不可见；
 *  3) 从 bfcache 恢复（浏览器「后退」）时清掉跳转态，并关闭残留的登录/注册弹窗
 *     （Flarum 的 app.modal.close() 走 Mithril 异步重绘，DOM 不会同步消失，250ms 后再补一次）；
 *     恢复时不自动跳转、不替用户点任何按钮；
 *  4) 保留 module.exports 空扩展导出（Flarum 2.1 的 Extend\Frontend->js() 包装要求）。
 *
 * 降级：脚本没加载时，弹窗就是 Flarum 原生弹窗（本地登录/注册 + 科研账号按钮），功能不受影响。
 *
 * 历史：v1.2.4–v1.2.6 的修复（W333/W348）解决的是「直接跳 Keycloak → 后退 bfcache 后
 * 登录入口无反应 / 残留 .LogInModal 又被弹回 Keycloak」；v1.2.7 不再自动跳转，
 * 但 bfcache 恢复时清理残留弹窗的逻辑继续保留（用户从科研账号登录页按「后退」回来时不会卡着旧弹窗）。
 */
(function () {
  "use strict";

  var REDIRECT_CLASS = "ws-oidc-redirecting";
  var INTENT_KEY = "werden-login-intent";
  var INTENT_TTL_MS = 10 * 60 * 1000;
  var WATCHDOG_MS = 8000;
  var POLL_MS = 250;

  function getApp() {
    try {
      if (window.flarum && window.flarum.core && window.flarum.core.app) return window.flarum.core.app;
    } catch (e) { /* 忽略 */ }
    try { return window.app || null; } catch (e) { return null; }
  }

  function currentUser() {
    try {
      var app = getApp();
      return app && app.session && app.session.user ? app.session.user : null;
    } catch (e) { return null; }
  }

  // —— 登录后恢复原操作（仅「发起讨论」）——————————————
  function saveIntent(action) {
    try {
      sessionStorage.setItem(INTENT_KEY, JSON.stringify({
        action: action,
        path: location.pathname + location.search,
        at: Date.now()
      }));
    } catch (e) { /* 隐私模式等不可用：忽略，不影响登录 */ }
  }

  function clearIntent() {
    try { sessionStorage.removeItem(INTENT_KEY); } catch (e) { /* 忽略 */ }
  }

  function readIntent() {
    try {
      var raw = sessionStorage.getItem(INTENT_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || typeof parsed.at !== "number" || Date.now() - parsed.at > INTENT_TTL_MS) {
        clearIntent();
        return null;
      }
      return parsed;
    } catch (e) { return null; }
  }

  function clickNewDiscussionIfReady() {
    var button = document.querySelector(".IndexPage-newDiscussion");
    if (!button) return false;
    button.click();
    return true;
  }

  // 页面加载（OIDC 整页返回 / 刷新）后调用：已有未过期意图且已登录 → 替用户点一次「发起讨论」；
  // 未登录（取消登录）或路径不符 → 清掉意图，不自动触发任何动作。
  function resumeIntentAfterReload() {
    var intent = readIntent();
    if (!intent) return;
    if (intent.action !== "new-discussion" || intent.path !== location.pathname + location.search) {
      clearIntent();
      return;
    }
    var tries = 0;
    var timer = window.setInterval(function () {
      tries++;
      var app = getApp();
      if (!app || !app.session) {
        if (tries > 100) { window.clearInterval(timer); clearIntent(); }
        return;
      }
      if (!currentUser()) {
        window.clearInterval(timer);
        clearIntent();
        return;
      }
      if (clickNewDiscussionIfReady() || tries > 100) {
        window.clearInterval(timer);
        clearIntent();
      }
    }, 200);
  }

  // 游客在弹窗里用本地账号登录 / 注册（不刷新页面）后恢复原操作：等 app.session.user 出现。
  // 意图过期、路径变化或超过 TTL 就放弃；绝不会自动触发「发起讨论」以外的动作。
  function resumeIntentAfterLocalLogin() {
    var started = Date.now();
    var timer = window.setInterval(function () {
      var intent = readIntent();
      if (!intent) { window.clearInterval(timer); return; }
      if (Date.now() - started > INTENT_TTL_MS) { window.clearInterval(timer); clearIntent(); return; }
      var app = getApp();
      if (!app || !app.session || !currentUser()) return;
      if (intent.action !== "new-discussion" || intent.path !== location.pathname + location.search) {
        window.clearInterval(timer);
        clearIntent();
        return;
      }
      if (clickNewDiscussionIfReady()) {
        window.clearInterval(timer);
        clearIntent();
      }
    }, POLL_MS);
  }

  // —— 跳转等待态：只影响从科研账号按钮离开的那一下 ——————————
  function beginRedirecting() {
    try { document.documentElement.classList.add(REDIRECT_CLASS); } catch (e) { /* 忽略 */ }
    // 看门狗：导航被阻止/中断、8 秒后本页仍存活时恢复弹窗，避免永久隐藏
    window.setTimeout(function () {
      try { document.documentElement.classList.remove(REDIRECT_CLASS); } catch (e) { /* 忽略 */ }
    }, WATCHDOG_MS);
  }

  function clearRedirecting() {
    try { document.documentElement.classList.remove(REDIRECT_CLASS); } catch (e) { /* 忽略 */ }
  }

  function closestFrom(target, selector) {
    var el = target && target.nodeType === 1 ? target : target && target.parentElement;
    return el && typeof el.closest === "function" ? el.closest(selector) : null;
  }

  // 捕获阶段监听（不改任何按钮的默认行为 / 冒泡）：
  //  - 科研账号按钮：只加跳转等待态，跳转本身由 floxum-oidc 的 onclick（window.location.href）完成；
  //  - 游客点「发起讨论」：只记意图并等登录成功，弹窗仍由 Flarum 打开（本地登录/注册都可用）。
  function onClick(event) {
    var target = event.target;
    if (closestFrom(target, ".LogInButton--oidc")) {
      beginRedirecting();
      return;
    }
    if (closestFrom(target, ".IndexPage-newDiscussion") && !currentUser()) {
      saveIntent("new-discussion");
      resumeIntentAfterLocalLogin();
    }
  }

  document.addEventListener("click", onClick, true);

  // —— bfcache：清理跳转态 + 关闭残留弹窗（不退弹回 Keycloak，也不卡着上一页的弹窗）——
  function closeLeftoverModal() {
    try {
      var open = document.querySelector(".ModalManager .Modal");
      if (!open) return;
      var app = getApp();
      if (app && app.modal && typeof app.modal.close === "function") { app.modal.close(); return; }
      // 兜底（本地预览 / 没有 Flarum modal API 时）：移除残留的 .ModalManager 与 .Modal-backdrop
      var root = open;
      while (root && root.parentElement && !(root.classList && root.classList.contains("ModalManager"))) root = root.parentElement;
      if (root && root.classList && root.classList.contains("ModalManager") && root.parentElement) root.parentElement.removeChild(root);
      var backdrops = document.querySelectorAll(".Modal-backdrop");
      for (var i = 0; i < backdrops.length; i++) {
        if (backdrops[i].parentElement) backdrops[i].parentElement.removeChild(backdrops[i]);
      }
    } catch (e) { /* 忽略：恢复页面时绝不能因为清理失败而影响页面可用 */ }
  }

  window.addEventListener("pagehide", function () {
    // 写入 bfcache 的应是干净页面：跳转等待态不随页面冻结
    clearRedirecting();
  });
  window.addEventListener("pageshow", function (event) {
    if (!event.persisted) return;
    clearRedirecting();
    closeLeftoverModal();
    // Flarum 的 app.modal.close() 走 Mithril 异步重绘，DOM 里的 .Modal 不会同步消失；
    // 因此恢复当下先关一次、250ms 后再补一次。恢复时不自动跳转、不替用户点任何按钮。
    window.setTimeout(closeLeftoverModal, 250);
  });

  function onReady() {
    resumeIntentAfterReload();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    onReady();
  }
})();

/*
 * Flarum 2.1 的 Extend\Frontend->js() 会把扩展脚本包成：
 *   var module = {};
 *   <本文件>
 *   flarum.extensions['werden-science-theme'] = module.exports;
 * 然后 app.bootExtensions() 遍历 flarum.extensions，对每个模块读 `.extend`。
 * 普通 IIFE 不赋值时 module.exports 是 undefined，bootExtensions 会抛
 * TypeError（v1.2.2 线上事故根因）；这里导出空的 Flarum 扩展模块（无 extend 项）。
 * 在没有 module 的普通页面（本地预览/测试）里这个分支不执行。
 */
if (typeof module !== "undefined" && module && !module.exports) {
  module.exports = { extend: [] };
}
