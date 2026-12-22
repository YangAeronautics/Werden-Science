// Pure, side-effect-free CDP policy and label matching helpers.
// No network, filesystem, process, or logging access.
export const PLUGINS_NAV_LABELS = Object.freeze(['插件', 'Plugins']);
export const ADD_PLUGIN_LABELS = Object.freeze(['添加插件', 'Add plugin']);
export const PLUGIN_PAGE_TITLE_LABELS = Object.freeze(['插件', 'Plugins']);
export const PLUGIN_PAGE_INTRO_LABELS = Object.freeze([
  '安装、启用和配置插件',
  'Install, enable, and configure plugins',
]);

export function exactFieldMatch(innerText, ariaLabel, allowedLabels) {
  if (!Array.isArray(allowedLabels)) return false;
  const text = typeof innerText === 'string' ? innerText.trim() : '';
  const aria = typeof ariaLabel === 'string' ? ariaLabel.trim() : '';
  return allowedLabels.includes(text) || allowedLabels.includes(aria);
}

export function isExactAppPageUrl(url) {
  return url === 'dsh-app://app/';
}

export function isOwnLoopbackWsUrl(url, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'ws:') return false;
    if (parsed.hostname !== '127.0.0.1') return false;
    if (parsed.port !== String(port)) return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    if (parsed.search !== '' || parsed.hash !== '') return false;
    return /^\/devtools\/page\/[A-Za-z0-9_-]+$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function selectOfficialPageTarget(items, port) {
  if (!Array.isArray(items)) return null;
  const target = items.find(
    (item) =>
      item &&
      item.type === 'page' &&
      isExactAppPageUrl(item.url) &&
      isOwnLoopbackWsUrl(item.webSocketDebuggerUrl, port)
  );
  return target ?? null;
}

export function isAllowedCdpListUrl(url, port) {
  return url === `http://127.0.0.1:${port}/json/list`;
}

export function isAllowedCdpListResponse(response, port) {
  if (!response) return false;
  if (response.ok !== true || response.status !== 200) return false;
  if (response.redirected !== false) return false;
  return response.url === `http://127.0.0.1:${port}/json/list`;
}
