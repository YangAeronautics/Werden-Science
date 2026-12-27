/*
 * Werden Science 社区 · 直接登录（主题 v1.2.6 修复版）
 *
 * 「使用 Werden 科研账号登录」是唯一登录方式：不再停在只有一个按钮的登录弹窗，
 * 页头 / 抽屉的「登录」按钮、游客点击「发起讨论」以及任何游客动作触发的 Flarum
 * 原生 .LogInModal 都直接跳到科研账号登录页（floxum-oidc 的 /auth/oidc 入口，
 * 由服务端 302 到 Keycloak）。
 *
 * 普通 IIFE 脚本，不依赖 webpack / import；Server 打包时放进主题扩展 js/forum.js，
 * 在 extend.php 用 Extend\Frontend('forum')->js(...) 注册。
 *
 * v1.2.4 修复（W333）：
 * - 游客点「发起讨论」→ 跳 Keycloak → 浏览器「后退」返回时，页面从 bfcache 恢复，
 *   但 v1.2.3 在 <html> 上留下的 .ws-oidc-redirecting 与模块内 redirecting=true 都还在：
 *   CSS 把 .ModalManager/.Modal-backdrop 永久隐藏，go() 又因 redirecting 直接 return，
 *   于是所有需要登录的入口都「点了没反应」。
 *   现在：pagehide 时还原跳转态（写入 bfcache 的是干净页面），pageshow(persisted) 时再
 *   还原并重启 observer；go() 另加 8 秒看门狗，导航被阻止/中断时自动恢复可点击状态。
 * - 游客点「发起讨论」时在捕获阶段直接拦下，不再让 Flarum 打开登录弹窗（连遮罩都不闪），
 *   并把意图写入 sessionStorage；登录成功回到原页后自动打开编辑器（恢复原操作）。
 * - 降级：脚本没加载 / 没执行 / 被禁用时，v1.2.1 的单按钮登录弹窗仍然可用；
 *   本脚本只在 html.ws-oidc-redirecting 时隐藏弹窗/遮罩，不会永久隐藏 .LogInModal。
 */
(function () {
  "use strict";

  var REDIRECT_CLASS = "ws-oidc-redirecting";
  var LOGIN_PATH = "/auth/oidc?provider=werden&returnTo=";
  var INTENT_KEY = "werden-login-intent";
  var INTENT_TTL_MS = 10 * 60 * 1000;
  var WATCHDOG_MS = 8000;
  var redirecting = false;
  var observer = null;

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

  function readBaseUrl(app) {
    try {
      if (app && app.forum && typeof app.forum.attribute === "function") {
        var value = app.forum.attribute("baseUrl");
        if (typeof value === "string") return value.replace(/\/+$/, "");
      }
    } catch (e) { /* 忽略：退回同源相对路径 */ }
    return null;
  }

  // 先按约定读 flarum.core.app；Flarum 2 的全局实例在 window.app，再兜底一次；都取不到就用空串
  function baseUrl() {
    var core = window.flarum && window.flarum.core && window.flarum.core.app;
    if (core) {
      var fromCore = readBaseUrl(core);
      if (fromCore !== null) return fromCore;
    }
    var fromGlobal = readBaseUrl(window.app);
    if (fromGlobal !== null) return fromGlobal;
    return "";
  }

  function loginUrl() {
    return baseUrl() + LOGIN_PATH + encodeURIComponent(location.pathname + location.search);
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

  // 登录成功回到原页后，Flarum 启动完成（app.session.user 可用）且首页按钮就绪时，替用户点一次
  // 「发起讨论」把编辑器打开。未登录（取消登录）或超时则清掉意图，绝不自动触发别的动作。
  function resumeIntent() {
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
      var button = document.querySelector(".IndexPage-newDiscussion");
      if (button) {
        window.clearInterval(timer);
        clearIntent();
        button.click();
        return;
      }
      if (tries > 100) { window.clearInterval(timer); clearIntent(); }
    }, 200);
  }

  // —— 跳转态管理 ——————————————————————————————
  function stopObserver() {
    if (observer) {
      try { observer.disconnect(); } catch (e) { /* 忽略 */ }
      observer = null;
    }
  }

  function clearRedirecting() {
    redirecting = false;
    try { document.documentElement.classList.remove(REDIRECT_CLASS); } catch (e) { /* 忽略 */ }
  }

  function resetState() {
    clearRedirecting();
    stopObserver();
  }

  function go() {
    if (redirecting) return; // 防重入：点击与 observer、多次 DOM 变化只跳一次
    redirecting = true;
    try {
      document.documentElement.classList.add(REDIRECT_CLASS); // 跳转等待期间不闪遮罩 / 弹窗
    } catch (e) { /* 忽略 */ }
    location.assign(loginUrl());
    // 看门狗：导航被阻止/中断导致 8 秒后本页仍存活时，恢复可点击状态，避免永久静默
    window.setTimeout(function () {
      if (!redirecting) return;
      resetState();
      closeLeftoverLoginModal();
      startObserver(false);
    }, WATCHDOG_MS);
  }

  function stopEvent(event) {
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
  }

  function closestFrom(target, selector) {
    var el = target && target.nodeType === 1 ? target : target && target.parentElement;
    return el && typeof el.closest === "function" ? el.closest(selector) : null;
  }

  // 1) 页头 / 移动端抽屉的「登录」按钮：document 捕获阶段先拦下，不再让 Flarum 打开登录弹窗
  //    游客点击「发起讨论」（首页、标签页、移动端头部同一按钮）：同样直接拦下并记住意图
  function onClick(event) {
    var target = event.target;
    if (closestFrom(target, ".item-logIn button, .item-logIn a")) {
      stopEvent(event);
      go();
      return;
    }
    if (closestFrom(target, ".IndexPage-newDiscussion") && !currentUser()) {
      stopEvent(event);
      saveIntent("new-discussion");
      go();
    }
  }

  // 2) 其它游客动作（回复、点赞……）让 Flarum 打开原生 .LogInModal 时，同样直接跳走。
  //    只认 .LogInModal：OIDC 首次登录的「注册确认」等别的 modal 不拦截。
  function hasLoginModal(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.classList && node.classList.contains("LogInModal")) return true;
    return typeof node.querySelector === "function" && !!node.querySelector(".LogInModal");
  }

  function startObserver(checkExisting) {
    if (redirecting || observer || !document.documentElement) return;
    // v1.2.6：bfcache 恢复（pageshow persisted）时传 false —— 残留的 .LogInModal 正被异步关闭，
    // 不能因为"页面上已存在登录弹窗"就立刻再 go() 一次（那会让浏览器「后退」立刻又弹回 Keycloak）。
    if (checkExisting !== false && document.querySelector(".LogInModal")) { go(); return; }
    if (typeof MutationObserver !== "function") return;

    observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length && !redirecting; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (hasLoginModal(added[j])) {
            stopObserver();
            go();
            return;
          }
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  document.addEventListener("click", onClick, true);

  // 3) 离开页面（含进入 bfcache）时还原跳转态：bfcache 存下的是干净页面；
  //    浏览器「后退」返回（pageshow persisted）时再兜底还原并重启 observer。
  //
  //    v1.2.5 补修（W348 实测）：回复/点赞等由 Flarum 打开 .LogInModal 的入口，跳走时弹窗还留在被冻结的
  //    DOM 里；若恢复后直接 startObserver()，它会立刻发现已有 .LogInModal 又 go() 一次，导致「后退」
  //    立刻被弹回 Keycloak。恢复时先把这次残留的登录弹窗关掉，再重新监听新的 .LogInModal。
  function closeLeftoverLoginModal() {
    try {
      if (!document.querySelector(".LogInModal")) return;
      var app = getApp();
      if (app && app.modal && typeof app.modal.close === "function") { app.modal.close(); return; }
      // 兜底（本地预览 / 没有 Flarum modal API 时）：移除残留的 .ModalManager 与 .Modal-backdrop
      var modal = document.querySelector(".LogInModal");
      var root = modal;
      while (root && root.parentElement && !(root.classList && root.classList.contains("ModalManager"))) root = root.parentElement;
      if (root && root.classList && root.classList.contains("ModalManager") && root.parentElement) root.parentElement.removeChild(root);
      var backdrops = document.querySelectorAll(".Modal-backdrop");
      for (var i = 0; i < backdrops.length; i++) {
        if (backdrops[i].parentElement) backdrops[i].parentElement.removeChild(backdrops[i]);
      }
    } catch (e) { /* 忽略：恢复页面时绝不能因为清理失败而反复跳转 */ }
  }

  window.addEventListener("pagehide", function () { resetState(); });
  window.addEventListener("pageshow", function (event) {
    if (!event.persisted) return;
    resetState();
    closeLeftoverLoginModal();
    // Flarum 的 app.modal.close() 走 Mithril 异步重绘，DOM 里的 .LogInModal 不会同步消失；
    // 因此既不在此时检查"已存在的登录弹窗"，也再补一次关闭以防重绘晚到。
    window.setTimeout(closeLeftoverLoginModal, 250);
    startObserver(false);
  });

  function onReady() {
    startObserver();
    resumeIntent();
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
