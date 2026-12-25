/*
 * Werden Science 社区 · 直接登录（主题 v1.2.2）
 *
 * 「使用 Werden 科研账号登录」是唯一登录方式：不再停在只有一个按钮的登录弹窗，
 * 页头 / 抽屉的「登录」按钮和任何游客动作触发的 Flarum 原生 .LogInModal 都直接跳到
 * 科研账号登录页（floxum-oidc 的 /auth/oidc 入口，由服务端 302 到 Keycloak）。
 *
 * 普通 IIFE 脚本，不依赖 webpack / import；Server 打包时放进主题扩展 js/forum.js，
 * 在 extend.php 用 Extend\Frontend('forum')->js(...) 注册。
 *
 * 降级：脚本没加载 / 没执行 / 被禁用时，v1.2.1 的单按钮登录弹窗仍然可用——
 * 本脚本只加临时类 html.ws-oidc-redirecting 隐藏跳转等待期的遮罩，不会永久隐藏 .LogInModal。
 */
(function () {
  "use strict";

  var REDIRECT_CLASS = "ws-oidc-redirecting";
  var LOGIN_PATH = "/auth/oidc?provider=werden&returnTo=";
  var redirecting = false;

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

  function go() {
    if (redirecting) return; // 防重入：点击与 observer、多次 DOM 变化只跳一次
    redirecting = true;
    try {
      document.documentElement.classList.add(REDIRECT_CLASS); // 跳转等待期间不闪遮罩 / 弹窗
    } catch (e) { /* 忽略 */ }
    location.assign(loginUrl());
  }

  // 1) 页头 / 移动端抽屉的「登录」按钮：document 捕获阶段先拦下，不再让 Flarum 打开登录弹窗
  function onClick(event) {
    var target = event.target;
    var trigger = target && typeof target.closest === "function"
      ? target.closest(".item-logIn button, .item-logIn a")
      : null;
    if (!trigger) return;
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    go();
  }

  // 2) 其它游客动作（发起讨论、回复、点赞……）让 Flarum 打开原生 .LogInModal 时，同样直接跳走。
  //    只认 .LogInModal：OIDC 首次登录的「注册确认」等别的 modal 不拦截。
  function hasLoginModal(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.classList && node.classList.contains("LogInModal")) return true;
    return typeof node.querySelector === "function" && !!node.querySelector(".LogInModal");
  }

  function startObserver() {
    if (redirecting || !document.documentElement) return;
    if (document.querySelector(".LogInModal")) { go(); return; }
    if (typeof MutationObserver !== "function") return;

    var observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length && !redirecting; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (hasLoginModal(added[j])) {
            try { observer.disconnect(); } catch (e) { /* 忽略 */ }
            go();
            return;
          }
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  document.addEventListener("click", onClick, true);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startObserver, { once: true });
  } else {
    startObserver();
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
