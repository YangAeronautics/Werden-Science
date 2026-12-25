// 本地预览专用：?theme=dark|light|dark-hc|light-hc 切换 Flarum 显示模式。线上不需要这个文件。
(function () {
  try {
    var t = new URLSearchParams(location.search).get('theme');
    if (t) document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* 地址参数不可用时保持浅色 */ }
})();
