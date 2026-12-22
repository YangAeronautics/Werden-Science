// Local-only CDP smoke for the official Desktop renderer.
// Uses only Node built-ins and the local pure policy module; talks only to own 127.0.0.1 CDP.
// Prints one safe JSON line with whitelisted booleans, enums, failure codes, or known status only.
// Never prints target URLs, websocket URLs, DOM text, labels, window titles, cookies, or paths.
import {
  PLUGINS_NAV_LABELS,
  ADD_PLUGIN_LABELS,
  PLUGIN_PAGE_TITLE_LABELS,
  PLUGIN_PAGE_INTRO_LABELS,
  selectOfficialPageTarget,
  isAllowedCdpListUrl,
  isAllowedCdpListResponse,
  analyzePngBase64,
  comparePngBase64,
  evaluateRenderPhase,
  evaluatePluginTransition,
} from './cdp-pure.mjs';

const port = Number(process.argv[2] ?? 9225);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SAFE_VISIBILITY = new Set(['visible', 'hidden', 'prerender', 'unknown', 'not_observed']);
const SAFE_PNG_STATUS = new Set([
  'OK',
  'INPUT_INVALID',
  'BASE64_INVALID',
  'TRUNCATED',
  'SIGNATURE_INVALID',
  'CHUNK_INVALID',
  'CRC_INVALID',
  'IHDR_INVALID',
  'UNSUPPORTED_FORMAT',
  'IDAT_MISSING',
  'INFLATE_FAILED',
  'RAW_LENGTH_INVALID',
  'FILTER_INVALID',
  'MISSING_IEND',
  'NOT_CAPTURED',
  'NOT_OBSERVED',
]);
const SAFE_COLOR_CLASS = new Set([
  'NOT_DECODED',
  'SINGLE_COLOR',
  'FEW_COLORS',
  'MANY_COLORS',
  'NOT_OBSERVED',
]);

class SafeFailure extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function safeCode(value) {
  return typeof value === 'string' && /^[A-Z0-9_]+$/.test(value) ? value : 'CDP_UNEXPECTED';
}

function safeEnum(value, allowed, fallback) {
  return typeof value === 'string' && allowed.has(value) ? value : fallback;
}

function finish(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n', () => process.exit(0));
}

function fail(code) {
  finish({ ok: false, failureCode: safeCode(code) });
}

function newUiResult() {
  return {
    ok: false,
    renderNonBlank: false,
    initialDialogPresent: false,
    pluginsPageOpened: false,
    bringToFrontOk: false,
    initialPluginsPageOpen: false,
    clickSent: false,
    beforeVisibilityState: 'not_observed',
    afterVisibilityState: 'not_observed',
    beforeHasBody: false,
    afterHasBody: false,
    beforeHasText: false,
    afterHasText: false,
    beforeHasVisibleStructure: false,
    afterHasVisibleStructure: false,
    beforeScreenshotAttempted: false,
    afterScreenshotAttempted: false,
    beforeScreenshotCaptured: false,
    afterScreenshotCaptured: false,
    beforePngDecoded: false,
    afterPngDecoded: false,
    beforePngStatus: 'NOT_OBSERVED',
    afterPngStatus: 'NOT_OBSERVED',
    beforeColorClass: 'NOT_OBSERVED',
    afterColorClass: 'NOT_OBSERVED',
    beforeRenderNonBlank: false,
    afterRenderNonBlank: false,
    beforePaintStable: false,
    afterPaintStable: false,
    renderChanged: false,
    failureCode: null,
  };
}

function applyPhaseFields(target, prefix, phase) {
  const value = phase && typeof phase === 'object' ? phase : null;
  target[`${prefix}VisibilityState`] = value ? value.visibility : 'not_observed';
  target[`${prefix}HasBody`] = value ? value.hasBody === true : false;
  target[`${prefix}HasText`] = value ? value.hasText === true : false;
  target[`${prefix}HasVisibleStructure`] = value ? value.hasVisibleStructure === true : false;
  target[`${prefix}ScreenshotAttempted`] = value ? value.screenshotAttempted === true : false;
  target[`${prefix}ScreenshotCaptured`] = value ? value.screenshotCaptured === true : false;
  target[`${prefix}PngDecoded`] = value ? value.pngDecoded === true : false;
  target[`${prefix}PngStatus`] = value ? value.pngStatus : 'NOT_OBSERVED';
  target[`${prefix}ColorClass`] = value ? value.colorClass : 'NOT_OBSERVED';
  target[`${prefix}RenderNonBlank`] = value ? value.nonBlank === true : false;
  target[`${prefix}PaintStable`] = value ? value.paintStable === true : false;
}

function finishUi(result) {
  const renderNonBlank = result.renderNonBlank === true;
  const initialDialogPresent = result.initialDialogPresent === true;
  const pluginsPageOpened = result.pluginsPageOpened === true;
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
    bringToFrontOk: result.bringToFrontOk === true,
    initialPluginsPageOpen: result.initialPluginsPageOpen === true,
    clickSent: result.clickSent === true,
    beforeVisibilityState: safeEnum(result.beforeVisibilityState, SAFE_VISIBILITY, 'not_observed'),
    afterVisibilityState: safeEnum(result.afterVisibilityState, SAFE_VISIBILITY, 'not_observed'),
    beforeHasBody: result.beforeHasBody === true,
    afterHasBody: result.afterHasBody === true,
    beforeHasText: result.beforeHasText === true,
    afterHasText: result.afterHasText === true,
    beforeHasVisibleStructure: result.beforeHasVisibleStructure === true,
    afterHasVisibleStructure: result.afterHasVisibleStructure === true,
    beforeScreenshotAttempted: result.beforeScreenshotAttempted === true,
    afterScreenshotAttempted: result.afterScreenshotAttempted === true,
    beforeScreenshotCaptured: result.beforeScreenshotCaptured === true,
    afterScreenshotCaptured: result.afterScreenshotCaptured === true,
    beforePngDecoded: result.beforePngDecoded === true,
    afterPngDecoded: result.afterPngDecoded === true,
    beforePngStatus: safeEnum(result.beforePngStatus, SAFE_PNG_STATUS, 'NOT_OBSERVED'),
    afterPngStatus: safeEnum(result.afterPngStatus, SAFE_PNG_STATUS, 'NOT_OBSERVED'),
    beforeColorClass: safeEnum(result.beforeColorClass, SAFE_COLOR_CLASS, 'NOT_OBSERVED'),
    afterColorClass: safeEnum(result.afterColorClass, SAFE_COLOR_CLASS, 'NOT_OBSERVED'),
    beforeRenderNonBlank: result.beforeRenderNonBlank === true,
    afterRenderNonBlank: result.afterRenderNonBlank === true,
    beforePaintStable: result.beforePaintStable === true,
    afterPaintStable: result.afterPaintStable === true,
    renderChanged: result.renderChanged === true,
  };
  if (!ok) payload.failureCode = safeCode(code);
  finish(payload);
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

  const renderExpression = `(() => {
    const body = document.body;
    const root = document.documentElement;
    const text = ((body && body.innerText) || '').trim();
    let hasVisibleStructure = false;
    if (body && root && root.clientWidth > 0 && root.clientHeight > 0) {
      const elements = body.querySelectorAll('*');
      const limit = Math.min(elements.length, 800);
      for (let i = 0; i < limit; i++) {
        const el = elements[i];
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 8 && r.height >= 8 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) {
          hasVisibleStructure = true;
          break;
        }
      }
    }
    return {
      visibility: document.visibilityState,
      hasBody: !!body,
      hasText: text.length > 0,
      hasVisibleStructure
    };
  })()`;

  const result = newUiResult();

  try {
    try {
      await send('Page.bringToFront');
      result.bringToFrontOk = true;
    } catch (error) {
      if (error instanceof SafeFailure && error.code === 'CDP_DISCONNECTED') throw error;
      result.bringToFrontOk = false;
    }

    const uiReady = await waitFor(
      async () =>
        (await evaluate(`(() => !!(document.readyState === 'complete' && document.body))()`)) === true,
      60000
    );
    if (!uiReady) throw new SafeFailure('UI_NOT_READY');

    const samplePhase = async () => {
      const maxSamples = 6;
      const intervalMs = 400;
      let last = null;
      let previousShot = null;
      let stableSeen = false;
      for (let index = 0; index < maxSamples; index++) {
        const view = await evaluate(renderExpression);
        const screenshotAttempted = true;
        let screenshotCaptured = false;
        let shotData = null;
        let analysis = {
          decoded: false,
          nonBlank: false,
          status: 'NOT_CAPTURED',
          colorClass: 'NOT_DECODED',
        };
        let captureFailed = false;
        try {
          const shot = await send('Page.captureScreenshot', { format: 'png' });
          if (shot && typeof shot.data === 'string') {
            screenshotCaptured = true;
            shotData = shot.data;
            analysis = analyzePngBase64(shot.data);
          }
        } catch (error) {
          captureFailed = true;
          if (error instanceof SafeFailure && error.code === 'CDP_DISCONNECTED') throw error;
          analysis = {
            decoded: false,
            nonBlank: false,
            status: 'NOT_CAPTURED',
            colorClass: 'NOT_DECODED',
          };
        }
        if (shotData !== null && previousShot !== null && shotData === previousShot) stableSeen = true;
        if (shotData !== null) previousShot = shotData;
        last = {
          visibility: view && typeof view.visibility === 'string' ? view.visibility : 'unknown',
          hasBody: view?.hasBody === true,
          hasText: view?.hasText === true,
          hasVisibleStructure: view?.hasVisibleStructure === true,
          screenshotAttempted,
          screenshotCaptured,
          pngDecoded: analysis.decoded === true,
          pngStatus: analysis.status,
          colorClass: analysis.colorClass,
          nonBlank: analysis.nonBlank === true,
          paintStable: false,
          shotData,
        };
        if (captureFailed) break;
        if (stableSeen && last.nonBlank) break;
        if (index < maxSamples - 1) await sleep(intervalMs);
      }
      if (last) last.paintStable = stableSeen;
      return last;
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
      const before = await samplePhase();
      applyPhaseFields(result, 'before', before);
      result.renderNonBlank = before?.nonBlank === true;
      result.failureCode = initialState?.navBlocked ? 'UI_BLOCKED_BY_OVERLAY' : 'PLUGINS_ENTRY_NOT_FOUND';
      return result;
    }
    if (initialState.dialogOpen) {
      const before = await samplePhase();
      applyPhaseFields(result, 'before', before);
      result.renderNonBlank = before?.nonBlank === true;
      result.initialDialogPresent = true;
      result.failureCode = 'DIALOG_BLOCKED';
      return result;
    }
    if (initialState.pluginPageOpen) {
      const before = await samplePhase();
      applyPhaseFields(result, 'before', before);
      result.renderNonBlank = before?.nonBlank === true;
      result.pluginsPageOpened = true;
      result.initialPluginsPageOpen = true;
      const outcome = evaluatePluginTransition({
        initialPluginsPageOpen: true,
        clickSent: false,
        afterDialogPresent: false,
        afterPluginsPageOpen: false,
        initialRenderFailureCode: null,
        afterRenderFailureCode: null,
        renderChanged: false,
      });
      result.ok = outcome.ok;
      result.failureCode = outcome.failureCode;
      return result;
    }

    const before = await samplePhase();
    applyPhaseFields(result, 'before', before);

    const nav = initialState.navCandidate;
    let clickSent = false;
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
      clickSent = true;
    } catch {
      result.clickSent = false;
      result.failureCode = 'CLICK_FAILED';
      return result;
    }
    result.clickSent = clickSent;

    let afterState = null;
    const afterDeadline = Date.now() + 60000;
    while (Date.now() < afterDeadline) {
      const state = await evaluate(inspectExpression);
      afterState = state;
      if (state && (state.dialogOpen || state.pluginPageOpen)) break;
      await sleep(400);
    }
    const after = await samplePhase();
    applyPhaseFields(result, 'after', after);
    const afterDialogPresent = afterState?.dialogOpen === true;
    const afterPluginsPageOpen = afterState?.pluginPageOpen === true;
    result.pluginsPageOpened = afterPluginsPageOpen;
    result.renderNonBlank = after?.nonBlank === true;
    result.renderChanged =
      comparePngBase64(before?.shotData ?? null, after?.shotData ?? null) === 'DIFFERENT';
    const initialRenderFailure = evaluateRenderPhase(before);
    const afterRenderFailure = evaluateRenderPhase(after);
    const outcome = evaluatePluginTransition({
      initialPluginsPageOpen: false,
      clickSent,
      afterDialogPresent,
      afterPluginsPageOpen,
      initialRenderFailureCode: initialRenderFailure ? 'INITIAL_' + initialRenderFailure : null,
      afterRenderFailureCode: afterRenderFailure,
      renderChanged: result.renderChanged,
    });
    result.ok = outcome.ok;
    result.failureCode = outcome.failureCode;
    return result;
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
