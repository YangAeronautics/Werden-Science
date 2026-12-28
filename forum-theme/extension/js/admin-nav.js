/* Werden Science · Flarum /admin 侧栏入口「Werden 管理」（v1.3.0 · W726）
 * 在 Flarum 原生 /admin 的导航（#admin-navigation）里注入一个跳往 /admin/werden 的链接。
 * 仅管理员能进入 /admin；链接仅在 admin 前端加载，非管理员看不到。
 * 该文件通过 Extend\Frontend('admin')->js() 打包进 admin 前端资源（Flarum 会用 module.exports 包装）。
 */
(function () {
  'use strict'

  var LINK_ID = 'werden-admin-nav-link'
  var ITEM_ID = 'werden-admin-nav-item'
  var injected = false

  function baseUrl() {
    try {
      var app = window.flarum && window.flarum.core && window.flarum.core.app
      var url = app && app.forum && app.forum.attribute ? app.forum.attribute('baseUrl') : ''
      return typeof url === 'string' ? url.replace(/\/$/, '') : ''
    } catch (e) { return '' }
  }

  function inject() {
    var nav = document.getElementById('admin-navigation')
    if (!nav) return
    var menu = nav.querySelector('.Dropdown-menu') || nav
    var existingItem = document.getElementById(ITEM_ID)
    var existingLink = document.getElementById(LINK_ID)
    // W728: keep the entry at the TOP of the admin nav list so it is visible without scrolling.
    // W735 (W730 finding): wrap the anchor in <li class="item-werden-admin"> exactly like native
    // AdminNav items, so Flarum's `.App-nav .AdminNav .Dropdown-menu > li > a` rules apply
    // (color: var(--text-color), hover background: var(--control-bg)). A bare <a> inherited the
    // light-theme ink (rgb(22,34,54)) and was unreadable on the dark admin sidebar.
    if (existingItem && existingLink && existingItem.parentNode === menu && existingItem.contains(existingLink) && menu.firstElementChild === existingItem) return
    if (existingItem && existingItem.parentNode) existingItem.parentNode.removeChild(existingItem)
    if (existingLink && existingLink.parentNode) existingLink.parentNode.removeChild(existingLink)

    var item = document.createElement('li')
    item.id = ITEM_ID
    item.className = 'item-werden-admin'

    var a = document.createElement('a')
    a.id = LINK_ID
    a.className = 'LinkButton AdminNav-link werden-admin-nav'
    a.href = baseUrl() + '/admin/werden'
    a.title = '愿望清单与开发进度管理'
    a.setAttribute('data-werden-admin-link', 'true')
    a.setAttribute('data-werden-admin-position', 'top')
    a.innerHTML = '<i class="icon fas fa-lightbulb" aria-hidden="true"></i><span class="LinkButton-label">Werden 管理</span>'
    item.appendChild(a)
    // Prepend (not append): the native nav is long, so the entry must be visible at the top on a
    // 1440×900 admin viewport without scrolling the sidebar (W727 finding).
    menu.insertBefore(item, menu.firstChild)
    injected = true
  }

  function start() {
    inject()
    if (typeof MutationObserver === 'function') {
      // Mithril re-renders the AdminNav dropdown on route changes; re-append our link if it gets removed.
      try {
        new MutationObserver(function () { inject() }).observe(document.body, { childList: true, subtree: true })
      } catch (e) { /* 忽略 */ }
    }
    // Belt-and-braces for late-mounted admin SPA navigation.
    setInterval(inject, 1500)
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()

  // Flarum 2.1 wraps extension JS assets with `var module={}; <file>; flarum.extensions[id]=module.exports;`
  // and expects the module to expose an `extend` array (empty here — we only touch the DOM).
  if (typeof module !== 'undefined' && module && !module.exports) {
    module.exports = { extend: [] }
  }
})()
