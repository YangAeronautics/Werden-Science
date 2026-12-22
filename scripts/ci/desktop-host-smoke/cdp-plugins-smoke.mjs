// Local-only CDP smoke for the official Desktop renderer.
// Uses only Node built-ins and the local pure policy module; talks only to own 127.0.0.1 CDP.
// Prints one safe JSON line with whitelisted booleans, failure codes, or known status only.
// Never prints target URLs, websocket URLs, DOM text, labels, window titles, cookies, or paths.
import zlib from 'node:zlib';
import {
  PLUGINS_NAV_LABELS,
  ADD_PLUGIN_LABELS,
  PLUGIN_PAGE_TITLE_LABELS,
  PLUGIN_PAGE_INTRO_LABELS,
  selectOfficialPageTarget,
  isAllowedCdpListUrl,
  isAllowedCdpListResponse,
} from './cdp-pure.mjs';

const port = Number(process.argv[2] ?? 9225);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class SafeFailure extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function safeCode(value) {
  return typeof value === 'string' && /^[A-Z0-9_]+$/.test(value) ? value : 'CDP_UNEXPECTED';
}

function finish(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n', () => process.exit(0));
}

function fail(code) {
  finish({ ok: false, failureCode: safeCode(code) });
}

function finishUi(result) {
  const renderNonBlank = Boolean(result.renderNonBlank);
  const initialDialogPresent = Boolean(result.initialDialogPresent);
  const pluginsPageOpened = Boolean(result.pluginsPageOpened);
  const failureCode = result.failureCode ?? null;
  const ok = failureCode === null && renderNonBlank && pluginsPageOpened && !initialDialogPresent;
  let code = failureCode;
  if (!ok && !code) {
    if (!renderNonBlank) code = 'RENDER_BLANK';
    else if (!pluginsPageOpened) code = 'PLUGINS_PAGE_NOT_OPENED';
    else code = 'DIALOG_BLOCKED';
  }
  const payload = {
    ok,
    renderNonBlank,
    initialDialogPresent,
    pluginsPageOpened,
  };
  if (!ok) payload.failureCode = safeCode(code);
  finish(payload);
}

function pngIsNonBlank(base64) {
  if (typeof base64 !== 'string' || base64.length < 128) return false;
  let buf;
  try {
    buf = Buffer.from(base64, 'base64');
  } catch {
    return false;
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) return false;

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    if (length > buf.length || offset + 12 + length > buf.length) return false;
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      if (data.length < 13) return false;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (!width || !height || width > 16384 || height > 16384) return false;
  if (bitDepth !== 8 || interlace !== 0) return false;
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!bpp) return false;
  const stride = width * bpp;
  if (idat.length === 0) return false;

  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return false;
  }
  if (raw.length < height * (stride + 1)) return false;

  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  const colors = new Set();
  let minLuma = 255;
  let maxLuma = 0;
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    for (let i = 0; i < stride; i++) {
      const x = raw[rowStart + 1 + i];
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v;
      if (filter === 0) v = x;
      else if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        v = x + predictor;
      } else {
        return false;
      }
      cur[i] = v & 0xff;
    }
    for (let px = 0; px < width; px += 8) {
      const i = px * bpp;
      let r;
      let g;
      let bl;
      if (bpp >= 3) {
        r = cur[i];
        g = cur[i + 1];
        bl = cur[i + 2];
      } else {
        r = g = bl = cur[i];
      }
      colors.add((r << 16) | (g << 8) | bl);
      const luma = (r * 299 + g * 587 + bl * 114) / 1000;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
    }
    prev.set(cur);
  }
  return colors.size > 1 || maxLuma - minLuma > 2;
}

async function waitForTarget(timeoutMs) {
  const listUrl = `http://127.0.0.1:${port}/json/list`;
  if (!isAllowedCdpListUrl(listUrl, port)) throw new SafeFailure('INVALID_PORT');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(listUrl, {
        redirect: 'error',
        signal: AbortSignal.timeout(2000),
      });
      if (isAllowedCdpListResponse(response, port)) {
        const list = await response.json();
        const target = selectOfficialPageTarget(list, port);
        if (target) return target;
      }
    } catch {
      // Keep polling until the timeout; never print transport or redirect details.
    }
    await sleep(400);
  }
  return null;
}

async function run() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SafeFailure('INVALID_PORT');
  }
  if (typeof fetch !== 'function' || typeof WebSocket !== 'function') {
    throw new SafeFailure('NODE_RUNTIME_UNSUPPORTED');
  }

  const target = await waitForTarget(60000);
  if (!target) throw new SafeFailure('NO_PAGE_TARGET');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let sequence = 0;
  const pending = new Map();
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new SafeFailure('CDP_TIMEOUT'));
      }, 30000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error instanceof SafeFailure ? error : new SafeFailure('CDP_FAILED'));
        },
      });
      try {
        ws.send(JSON.stringify({ id, method, params }));
      } catch {
        clearTimeout(timer);
        pending.delete(id);
        reject(new SafeFailure('CDP_SEND_FAILED'));
      }
    });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new SafeFailure('CDP_CONNECT_FAILED')), 15000);
    ws.addEventListener(
      'open',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
    ws.addEventListener(
      'error',
      () => {
        clearTimeout(timer);
        reject(new SafeFailure('CDP_CONNECT_FAILED'));
      },
      { once: true }
    );
  });

  ws.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (!message || typeof message.id !== 'number') return;
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(new SafeFailure('CDP_FAILED'));
    else item.resolve(message.result);
  });
  ws.addEventListener('close', () => {
    for (const item of pending.values()) item.reject(new SafeFailure('CDP_DISCONNECTED'));
    pending.clear();
  });

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result?.exceptionDetails) throw new SafeFailure('UI_EVALUATION_FAILED');
    return result?.result?.value;
  };

  const labelsJson = JSON.stringify({
    nav: PLUGINS_NAV_LABELS,
    add: ADD_PLUGIN_LABELS,
    title: PLUGIN_PAGE_TITLE_LABELS,
    intro: PLUGIN_PAGE_INTRO_LABELS,
  });
  const inspectExpression = `(() => {
    const labels = ${labelsJson};
    const isVisible = (el) => {
      if (!el) return false;
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 8 && r.height >= 8 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
    };
    const fieldExact = (value, allowed) => typeof value === 'string' && allowed.includes(value.trim());
    const elementMatches = (el, allowed) => fieldExact(el.innerText || '', allowed) || fieldExact(el.getAttribute('aria-label') || '', allowed);
    const dialogOpen = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]')].some(isVisible);
    const pageBody = document.querySelector('[data-plugin-body]');
    const title = document.querySelector('[data-plugin-header-part="title"]');
    const introPart = document.querySelector('[data-plugin-header-part="intro"]');
    const introSpan = introPart ? introPart.querySelector('span') : null;
    const addGroup = [...document.querySelectorAll('[role="group"]')].some((el) => isVisible(el) && fieldExact(el.getAttribute('aria-label') || '', labels.add));
    const addButton = [...document.querySelectorAll('button, [role="button"]')].some((el) => isVisible(el) && elementMatches(el, labels.add));
    const pluginPageOpen = !!(pageBody && isVisible(pageBody) && title && isVisible(title) && fieldExact(title.innerText || '', labels.title) && introSpan && isVisible(introSpan) && fieldExact(introSpan.innerText || '', labels.intro) && (addGroup || addButton));
    const navCandidates = [];
    let navBlocked = false;
    const navElements = [...document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"]')];
    for (const el of navElements) {
      if (el.disabled) continue;
      if ((el.getAttribute('aria-disabled') || '').toLowerCase() === 'true') continue;
      if (!isVisible(el)) continue;
      if (!elementMatches(el, labels.nav)) continue;
      const r = el.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(hit === el || el.contains(hit))) {
        navBlocked = true;
        continue;
      }
      navCandidates.push({ x, y, area: r.width * r.height });
    }
    navCandidates.sort((a, b) => a.area - b.area);
    return { dialogOpen, pluginPageOpen, navCandidate: navCandidates[0] || null, navBlocked };
  })()`;

  const renderExpression = `(() => ({
    visibility: document.visibilityState,
    hasBody: !!document.body,
    hasText: ((document.body && document.body.innerText) || '').trim().length > 0
  }))()`;

  try {
    const uiReady = await waitFor(
      async () =>
        (await evaluate(`(() => !!(document.readyState === 'complete' && document.body))()`)) === true,
      60000
    );
    if (!uiReady) throw new SafeFailure('UI_NOT_READY');

    const captureRenderNonBlank = async () => {
      const view = await evaluate(renderExpression);
      if (!view || view.visibility !== 'visible' || !view.hasBody || !view.hasText) return false;
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      return !!(shot && typeof shot.data === 'string' && pngIsNonBlank(shot.data));
    };

    let initialState = null;
    const initialDeadline = Date.now() + 60000;
    while (Date.now() < initialDeadline) {
      const state = await evaluate(inspectExpression);
      initialState = state;
      if (state && (state.dialogOpen || state.pluginPageOpen || state.navCandidate)) break;
      await sleep(400);
    }
    if (!initialState || (!initialState.dialogOpen && !initialState.pluginPageOpen && !initialState.navCandidate)) {
      const renderNonBlank = await captureRenderNonBlank();
      return {
        renderNonBlank,
        initialDialogPresent: false,
        pluginsPageOpened: false,
        failureCode: initialState?.navBlocked ? 'UI_BLOCKED_BY_OVERLAY' : 'PLUGINS_ENTRY_NOT_FOUND',
      };
    }
    if (initialState.dialogOpen) {
      const renderNonBlank = await captureRenderNonBlank();
      return {
        renderNonBlank,
        initialDialogPresent: true,
        pluginsPageOpened: false,
        failureCode: 'DIALOG_BLOCKED',
      };
    }
    if (initialState.pluginPageOpen) {
      const renderNonBlank = await captureRenderNonBlank();
      return {
        renderNonBlank,
        initialDialogPresent: false,
        pluginsPageOpened: true,
        failureCode: 'PLUGINS_PAGE_ALREADY_OPEN',
      };
    }

    const nav = initialState.navCandidate;
    try {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nav.x, y: nav.y });
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: nav.x,
        y: nav.y,
        button: 'left',
        buttons: 1,
        clickCount: 1,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: nav.x,
        y: nav.y,
        button: 'left',
        buttons: 0,
        clickCount: 1,
      });
    } catch {
      throw new SafeFailure('CLICK_FAILED');
    }

    let afterState = null;
    const afterDeadline = Date.now() + 60000;
    while (Date.now() < afterDeadline) {
      const state = await evaluate(inspectExpression);
      afterState = state;
      if (state && (state.dialogOpen || state.pluginPageOpen)) break;
      await sleep(400);
    }
    if (afterState?.dialogOpen) {
      const renderNonBlank = await captureRenderNonBlank();
      return {
        renderNonBlank,
        initialDialogPresent: false,
        pluginsPageOpened: false,
        failureCode: 'DIALOG_BLOCKED',
      };
    }
    if (!afterState?.pluginPageOpen) {
      const renderNonBlank = await captureRenderNonBlank();
      return {
        renderNonBlank,
        initialDialogPresent: false,
        pluginsPageOpened: false,
        failureCode: 'PLUGINS_PAGE_NOT_OPENED',
      };
    }
    const renderNonBlank = await captureRenderNonBlank();
    return {
      renderNonBlank,
      initialDialogPresent: false,
      pluginsPageOpened: true,
      failureCode: renderNonBlank ? null : 'RENDER_BLANK',
    };
  } finally {
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
}

async function waitFor(fn, timeoutMs, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await fn()) return true;
    } catch (error) {
      if (error instanceof SafeFailure) throw error;
    }
    await sleep(intervalMs);
  }
  return false;
}

run()
  .then((result) => {
    if (!result || typeof result !== 'object') {
      fail('CDP_UNEXPECTED');
      return;
    }
    finishUi(result);
  })
  .catch((error) => {
    if (error instanceof SafeFailure) fail(error.code);
    else fail('CDP_UNEXPECTED');
  });
