// Local-only CDP smoke for the official Desktop renderer.
// Uses only Node built-ins and the local pure policy module; talks only to own 127.0.0.1 CDP.
// Prints one safe JSON line with whitelisted booleans, enums, failure codes, or known status only.
// Never prints target URLs, websocket URLs, DOM text, labels, window titles, cookies, or paths.
import {
  PLUGINS_NAV_LABELS,
  ADD_PLUGIN_LABELS,
  PLUGIN_PAGE_TITLE_LABELS,
  PLUGIN_PAGE_INTRO_LABELS,
  isAllowedCdpListUrl,
  isAllowedCdpListResponse,
  analyzePngBase64,
  comparePngBase64,
  evaluateRenderPhase,
  evaluatePluginTransition,
  isAbsoluteLocalPath,
  classifyCdpTargets,
  evaluateTargetSet,
  evaluateWelcomeOutcome,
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
const SAFE_RENDER_COMPARISON = new Set(['DIFFERENT', 'SAME', 'NOT_COMPARABLE', 'NOT_OBSERVED']);

const labelsJson = JSON.stringify({
  nav: PLUGINS_NAV_LABELS,
  add: ADD_PLUGIN_LABELS,
  title: PLUGIN_PAGE_TITLE_LABELS,
  intro: PLUGIN_PAGE_INTRO_LABELS,
});

const INSPECT_EXPRESSION = `(() => {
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
  const root = document.documentElement;
  const viewportValid = innerWidth >= 300 && innerHeight >= 200 && !!root && root.clientWidth > 0 && root.clientHeight > 0;
  return {
    visibility: document.visibilityState,
    viewportValid,
    dialogOpen,
    pluginPageOpen,
    navCandidate: navCandidates[0] || null,
    navBlocked
  };
})()`;

const RENDER_EXPRESSION = `(() => {
  const body = document.body;
  const root = document.documentElement;
  const text = ((body && body.innerText) || '').trim();
  const viewportValid = innerWidth >= 300 && innerHeight >= 200 && !!root && root.clientWidth > 0 && root.clientHeight > 0;
  let hasVisibleStructure = false;
  const isRenderedVisible = (el) => {
    if (!el || el === body || el === root) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 8 && r.height >= 8 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  if (body && root && viewportValid) {
    // Bounded viewport hit testing: independent of DOM order and not limited by a first-N node scan.
    for (let iy = 0; iy < 4 && !hasVisibleStructure; iy++) {
      const y = Math.min(innerHeight - 1, Math.max(0, Math.round(((iy + 0.5) * innerHeight) / 4)));
      for (let ix = 0; ix < 5 && !hasVisibleStructure; ix++) {
        const x = Math.min(innerWidth - 1, Math.max(0, Math.round(((ix + 0.5) * innerWidth) / 5)));
        const el = document.elementFromPoint(x, y);
        if (isRenderedVisible(el)) hasVisibleStructure = true;
      }
    }
    if (!hasVisibleStructure) {
      const controls = document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"]');
      const limit = Math.min(controls.length, 120);
      for (let i = 0; i < limit; i++) {
        const el = controls[i];
        if (!isRenderedVisible(el)) continue;
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
        if (hit && (hit === el || el.contains(hit))) {
          hasVisibleStructure = true;
          break;
        }
      }
    }
  }
  return {
    visibility: document.visibilityState,
    viewportValid,
    hasBody: !!body,
    hasText: text.length > 0,
    hasVisibleStructure
  };
})()`;

const WELCOME_INSPECT_EXPRESSION = `(() => {
  const isVisible = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 8 && r.height >= 8 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  const fieldExact = (el, allowed) => {
    if (!el) return false;
    const text = (el.innerText || '').trim();
    const aria = (el.getAttribute('aria-label') || '').trim();
    return allowed.includes(text) || allowed.includes(aria);
  };
  const hitPoint = (el) => {
    if (!el || !isVisible(el) || el.disabled) return null;
    const r = el.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === el || el.contains(hit))) return null;
    return { x, y };
  };
  const promptVisible = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="alert"]')].some(isVisible);
  const header = document.querySelector('main.welcome');
  const brand = document.querySelector('img.brand');
  const welcomeHeading = document.getElementById('welcome-heading');
  const entryActions = document.getElementById('entry-actions');
  const keyForm = document.getElementById('key-form');
  const keyActions = document.getElementById('key-actions');
  const keyTitle = document.getElementById('key-title');
  const keyInput = document.getElementById('key-input');
  const authPage = document.getElementById('auth-page');
  const apiKeyButton = document.getElementById('api-key');
  const signInButton = document.getElementById('sign-in');
  const skipButton = document.getElementById('skip-key');
  const labels = {
    apiKey: ['添加 API Key', 'Add API Key'],
    signIn: ['登录', 'Sign in'],
    keyTitle: ['添加一个 API Key 开始使用', 'Add an API key to get started'],
    skip: ['稍后配置', 'Set up later']
  };
  const entryReady = !!(
    header && isVisible(header) &&
    brand && isVisible(brand) &&
    welcomeHeading && isVisible(welcomeHeading) &&
    entryActions && !entryActions.hidden && isVisible(entryActions) &&
    apiKeyButton && hitPoint(apiKeyButton) && fieldExact(apiKeyButton, labels.apiKey) &&
    signInButton && isVisible(signInButton) && fieldExact(signInButton, labels.signIn)
  );
  const keyReady = !!(
    keyForm && !keyForm.hidden && isVisible(keyForm) &&
    keyActions && !keyActions.hidden && isVisible(keyActions) &&
    keyTitle && isVisible(keyTitle) && fieldExact(keyTitle, labels.keyTitle) &&
    skipButton && hitPoint(skipButton) && fieldExact(skipButton, labels.skip) &&
    keyInput && keyInput.value === '' &&
    (!authPage || authPage.hidden)
  );
  const authPageVisible = !!(authPage && !authPage.hidden && isVisible(authPage));
  const root = document.documentElement;
  const viewportValid = innerWidth >= 300 && innerHeight >= 200 && !!root && root.clientWidth > 0 && root.clientHeight > 0;
  return {
    visibility: document.visibilityState,
    viewportValid,
    promptVisible,
    entryReady,
    keyReady,
    authPageVisible,
    apiKeyPoint: entryReady ? hitPoint(apiKeyButton) : null,
    skipPoint: keyReady ? hitPoint(skipButton) : null
  };
})()`;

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
    renderComparison: 'NOT_OBSERVED',
    welcomeWindowDetected: false,
    welcomeSkipActionSent: false,
    welcomeWindowClosed: false,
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
    renderComparison: safeEnum(result.renderComparison, SAFE_RENDER_COMPARISON, 'NOT_OBSERVED'),
    welcomeWindowDetected: result.welcomeWindowDetected === true,
    welcomeSkipActionSent: result.welcomeSkipActionSent === true,
    welcomeWindowClosed: result.welcomeWindowClosed === true,
  };
  if (!ok) payload.failureCode = safeCode(code);
  finish(payload);
}

function createConnection(target) {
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

  const ready = new Promise((resolve, reject) => {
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

  const close = () => {
    try {
      ws.close();
    } catch {
      // ignore
    }
  };

  return { ready, send, evaluate, close };
}

async function fetchTargetList() {
  const listUrl = `http://127.0.0.1:${port}/json/list`;
  if (!isAllowedCdpListUrl(listUrl, port)) throw new SafeFailure('INVALID_PORT');
  try {
    const response = await fetch(listUrl, {
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    });
    if (!isAllowedCdpListResponse(response, port)) return null;
    const payload = await response.json();
    if (!Array.isArray(payload)) return null;
    return payload;
  } catch {
    return null;
  }
}

function createSamplePhase(connection) {
  return async () => {
    const maxSamples = 8;
    const intervalMs = 400;
    let last = null;
    let previousShot = null;
    let stableSeen = false;
    for (let index = 0; index < maxSamples; index++) {
      const view = await connection.evaluate(RENDER_EXPRESSION);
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
        const shot = await connection.send('Page.captureScreenshot', { format: 'png' });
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
        viewportValid: view?.viewportValid === true,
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
}

async function dispatchRealClick(connection, point) {
  await connection.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await connection.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: point.x,
    y: point.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await connection.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: point.x,
    y: point.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
}

async function run() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SafeFailure('INVALID_PORT');
  }
  if (typeof fetch !== 'function' || typeof WebSocket !== 'function') {
    throw new SafeFailure('NODE_RUNTIME_UNSUPPORTED');
  }
  const expectedWelcomePath = process.argv[3] ?? '';
  if (!isAbsoluteLocalPath(expectedWelcomePath, process.platform)) {
    throw new SafeFailure('WELCOME_PATH_INVALID');
  }
  const result = newUiResult();

  let classified = null;
  const welcomeDeadline = Date.now() + 60000;
  while (Date.now() < welcomeDeadline) {
    const list = await fetchTargetList();
    if (list) {
      const current = classifyCdpTargets(list, port, expectedWelcomePath, process.platform);
      if (current.valid && current.welcomeTargets.length >= 1) {
        classified = current;
        break;
      }
    }
    await sleep(400);
  }

  if (classified) {
    const targetIssue = evaluateTargetSet(classified);
    if (targetIssue) {
      result.failureCode = targetIssue;
      return result;
    }
    result.welcomeWindowDetected = true;
    const welcomeTarget = classified.welcomeTargets[0];
    const welcomeConn = createConnection(welcomeTarget);
    let welcomeBringOk = false;
    let welcomeFailureCode = null;
    try {
      await welcomeConn.ready;
      try {
        await welcomeConn.send('Page.bringToFront');
        welcomeBringOk = true;
      } catch (error) {
        if (error instanceof SafeFailure && error.code === 'CDP_DISCONNECTED') throw error;
        welcomeBringOk = false;
      }
      const sampleWelcome = createSamplePhase(welcomeConn);
      let entryState = null;
      const entryDeadline = Date.now() + 60000;
      while (Date.now() < entryDeadline) {
        const state = await welcomeConn.evaluate(WELCOME_INSPECT_EXPRESSION);
        if (state && state.promptVisible === true) {
          welcomeFailureCode = 'WELCOME_UNKNOWN_PROMPT';
          break;
        }
        if (state && (state.authPageVisible === true || state.keyReady === true)) {
          welcomeFailureCode = 'WELCOME_UNEXPECTED_STATE';
          break;
        }
        if (state && state.visibility === 'visible' && state.viewportValid === true && state.entryReady === true) {
          entryState = state;
          break;
        }
        await sleep(400);
      }
      if (!welcomeFailureCode && !entryState) welcomeFailureCode = 'WELCOME_ENTRY_NOT_FOUND';
      if (!welcomeFailureCode) {
        const welcomeRenderFailure = evaluateRenderPhase(await sampleWelcome());
        if (welcomeRenderFailure) welcomeFailureCode = 'WELCOME_' + welcomeRenderFailure;
      }
      let freshEntry = null;
      if (!welcomeFailureCode) {
        freshEntry = await welcomeConn.evaluate(WELCOME_INSPECT_EXPRESSION);
        if (freshEntry && freshEntry.promptVisible === true) {
          welcomeFailureCode = 'WELCOME_UNKNOWN_PROMPT';
        } else if (
          !freshEntry ||
          freshEntry.visibility !== 'visible' ||
          freshEntry.viewportValid !== true ||
          freshEntry.entryReady !== true ||
          !freshEntry.apiKeyPoint
        ) {
          welcomeFailureCode = 'WELCOME_ENTRY_NOT_CLICKABLE';
        }
      }
      if (!welcomeFailureCode) {
        try {
          await dispatchRealClick(welcomeConn, freshEntry.apiKeyPoint);
        } catch {
          welcomeFailureCode = 'WELCOME_ENTRY_CLICK_FAILED';
        }
      }
      let keyState = null;
      if (!welcomeFailureCode) {
        const keyDeadline = Date.now() + 30000;
        while (Date.now() < keyDeadline) {
          const state = await welcomeConn.evaluate(WELCOME_INSPECT_EXPRESSION);
          if (state && state.promptVisible === true) {
            welcomeFailureCode = 'WELCOME_UNKNOWN_PROMPT';
            break;
          }
          if (state && state.authPageVisible === true) {
            welcomeFailureCode = 'WELCOME_UNEXPECTED_STATE';
            break;
          }
          if (state && state.visibility === 'visible' && state.viewportValid === true && state.keyReady === true) {
            keyState = state;
            break;
          }
          await sleep(400);
        }
        if (!welcomeFailureCode && !keyState) welcomeFailureCode = 'WELCOME_KEY_PAGE_NOT_READY';
      }
      if (!welcomeFailureCode) {
        const keyRenderFailure = evaluateRenderPhase(await sampleWelcome());
        if (keyRenderFailure) welcomeFailureCode = 'WELCOME_KEY_' + keyRenderFailure;
      }
      let freshKey = null;
      if (!welcomeFailureCode) {
        freshKey = await welcomeConn.evaluate(WELCOME_INSPECT_EXPRESSION);
        if (freshKey && freshKey.promptVisible === true) {
          welcomeFailureCode = 'WELCOME_UNKNOWN_PROMPT';
        } else if (
          !freshKey ||
          freshKey.visibility !== 'visible' ||
          freshKey.viewportValid !== true ||
          freshKey.keyReady !== true ||
          !freshKey.skipPoint
        ) {
          welcomeFailureCode = 'WELCOME_SKIP_NOT_CLICKABLE';
        }
      }
      if (!welcomeFailureCode) {
        try {
          await dispatchRealClick(welcomeConn, freshKey.skipPoint);
          result.welcomeSkipActionSent = true;
        } catch {
          welcomeFailureCode = 'WELCOME_SKIP_CLICK_FAILED';
        }
      }
    } catch (error) {
      if (error instanceof SafeFailure) {
        if (
          error.code === 'CDP_DISCONNECTED' ||
          error.code === 'CDP_CONNECT_FAILED' ||
          error.code === 'CDP_FAILED' ||
          error.code === 'CDP_TIMEOUT' ||
          error.code === 'CDP_SEND_FAILED' ||
          error.code === 'UI_EVALUATION_FAILED'
        ) {
          throw error;
        }
        welcomeFailureCode = error.code;
      } else {
        throw error;
      }
    } finally {
      welcomeConn.close();
    }
    result.bringToFrontOk = welcomeBringOk;
    if (welcomeFailureCode) {
      result.failureCode = welcomeFailureCode;
      return result;
    }

    let closedClassified = null;
    let lastClassified = null;
    const closeDeadline = Date.now() + 60000;
    while (Date.now() < closeDeadline) {
      const list = await fetchTargetList();
      if (list) {
        const current = classifyCdpTargets(list, port, expectedWelcomePath, process.platform);
        if (current.valid) {
          lastClassified = current;
          if (current.welcomeTargets.length > 1 || current.appTargets.length > 1) {
            result.failureCode =
              current.welcomeTargets.length > 1 ? 'AMBIGUOUS_WELCOME_TARGET' : 'AMBIGUOUS_APP_TARGET';
            return result;
          }
          if (
            current.welcomeTargets.length === 0 &&
            current.appTargets.length === 1 &&
            current.unknownCount === 0
          ) {
            closedClassified = current;
            break;
          }
        }
      }
      await sleep(400);
    }
    if (!closedClassified) {
      if (lastClassified && lastClassified.welcomeTargets.length > 0) result.failureCode = 'WELCOME_NOT_CLOSED';
      else if (lastClassified && lastClassified.unknownCount > 0) result.failureCode = 'UNKNOWN_WINDOW_TARGET';
      else result.failureCode = 'WELCOME_CLOSE_NOT_CONFIRMED';
      return result;
    }
    result.welcomeWindowClosed = true;
    classified = closedClassified;
  } else {
    const list = await fetchTargetList();
    const current = list ? classifyCdpTargets(list, port, expectedWelcomePath, process.platform) : null;
    if (!current || !current.valid) {
      result.failureCode = 'CDP_LIST_INVALID';
      return result;
    }
    const targetIssue = evaluateTargetSet(current);
    if (targetIssue) {
      result.failureCode = targetIssue;
      return result;
    }
    if (current.appTargets.length !== 1) {
      result.failureCode = 'WELCOME_TARGET_MISSING';
      return result;
    }
    result.welcomeWindowDetected = false;
    result.welcomeSkipActionSent = false;
    result.welcomeWindowClosed = true;
    classified = current;
  }

  const appTarget = classified.appTargets[0];
  if (!appTarget) {
    result.failureCode = 'APP_TARGET_UNAVAILABLE';
    return result;
  }
  const connection = createConnection(appTarget);
  try {
    await connection.ready;
    let appBringOk = false;
    try {
      await connection.send('Page.bringToFront');
      appBringOk = true;
    } catch (error) {
      if (error instanceof SafeFailure && error.code === 'CDP_DISCONNECTED') throw error;
      appBringOk = false;
    }
    result.bringToFrontOk = appBringOk;

    const uiReady = await waitFor(
      async () =>
        (await connection.evaluate(`(() => !!(document.readyState === 'complete' && document.body))()`)) === true,
      60000
    );
    if (!uiReady) throw new SafeFailure('UI_NOT_READY');
    const samplePhase = createSamplePhase(connection);

    let initialState = null;
    const initialDeadline = Date.now() + 60000;
    while (Date.now() < initialDeadline) {
      const state = await connection.evaluate(INSPECT_EXPRESSION);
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
        renderComparison: 'NOT_OBSERVED',
        renderChanged: false,
      });
      result.ok = outcome.ok;
      result.failureCode = outcome.failureCode;
      return result;
    }

    const before = await samplePhase();
    applyPhaseFields(result, 'before', before);
    result.renderNonBlank = before?.nonBlank === true;
    const initialRenderFailure = evaluateRenderPhase(before);
    if (!result.welcomeWindowDetected && before && before.visibility !== 'visible') {
      result.failureCode = 'WELCOME_TARGET_MISSING';
      return result;
    }
    if (initialRenderFailure) {
      result.failureCode = 'INITIAL_' + initialRenderFailure;
      return result;
    }
    if (
      result.welcomeWindowDetected &&
      (result.welcomeSkipActionSent !== true || result.welcomeWindowClosed !== true)
    ) {
      result.failureCode = result.welcomeWindowClosed !== true ? 'WELCOME_NOT_CLOSED' : 'WELCOME_SKIP_ACTION_MISSING';
      return result;
    }

    const welcomeOutcome = evaluateWelcomeOutcome({
      classification: classified,
      skipActionSent: result.welcomeWindowDetected ? result.welcomeSkipActionSent : false,
      welcomeClosed: result.welcomeWindowDetected ? result.welcomeWindowClosed : true,
      mainAlreadyVisible: true,
    });
    if (!welcomeOutcome.ok) {
      result.failureCode = welcomeOutcome.failureCode;
      return result;
    }

    const preClickList = await fetchTargetList();
    const preClickClassified = preClickList
      ? classifyCdpTargets(preClickList, port, expectedWelcomePath, process.platform)
      : null;
    const preClickIssue = preClickClassified ? evaluateTargetSet(preClickClassified) : 'CDP_LIST_INVALID';
    if (preClickIssue) {
      result.failureCode = preClickIssue;
      return result;
    }
    if (preClickClassified.welcomeTargets.length !== 0 || preClickClassified.appTargets.length !== 1) {
      result.failureCode = preClickClassified.welcomeTargets.length !== 0 ? 'WELCOME_NOT_CLOSED' : 'APP_TARGET_CHANGED';
      return result;
    }

    const preClickState = await connection.evaluate(INSPECT_EXPRESSION);
    if (!preClickState) {
      result.failureCode = 'UI_EVALUATION_FAILED';
      return result;
    }
    if (preClickState.dialogOpen) {
      result.initialDialogPresent = true;
      result.failureCode = 'DIALOG_BLOCKED';
      return result;
    }
    if (preClickState.pluginPageOpen) {
      result.initialPluginsPageOpen = true;
      result.pluginsPageOpened = true;
      result.failureCode = 'PLUGINS_PAGE_ALREADY_OPEN';
      return result;
    }
    if (preClickState.visibility !== 'visible') {
      result.failureCode = 'INITIAL_RENDER_VIEW_HIDDEN';
      return result;
    }
    if (preClickState.viewportValid !== true) {
      result.failureCode = 'INITIAL_RENDER_VIEWPORT_INVALID';
      return result;
    }
    if (!preClickState.navCandidate) {
      result.failureCode = preClickState.navBlocked ? 'UI_BLOCKED_BY_OVERLAY' : 'PLUGINS_ENTRY_NOT_FOUND';
      return result;
    }

    let clickSent = false;
    try {
      await dispatchRealClick(connection, preClickState.navCandidate);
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
      const state = await connection.evaluate(INSPECT_EXPRESSION);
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
    const comparison = comparePngBase64(before?.shotData ?? null, after?.shotData ?? null);
    result.renderComparison = comparison;
    result.renderChanged = comparison === 'DIFFERENT';
    const afterRenderFailure = evaluateRenderPhase(after);
    const outcome = evaluatePluginTransition({
      initialPluginsPageOpen: false,
      clickSent,
      afterDialogPresent,
      afterPluginsPageOpen,
      initialRenderFailureCode: initialRenderFailure ? 'INITIAL_' + initialRenderFailure : null,
      afterRenderFailureCode: afterRenderFailure,
      renderComparison: comparison,
      renderChanged: result.renderChanged,
    });
    result.ok = outcome.ok;
    result.failureCode = outcome.failureCode;
    if (outcome.ok) {
      const finalList = await fetchTargetList();
      const finalClassified = finalList
        ? classifyCdpTargets(finalList, port, expectedWelcomePath, process.platform)
        : null;
      const finalIssue = finalClassified ? evaluateTargetSet(finalClassified) : 'CDP_LIST_INVALID';
      if (finalIssue) {
        result.failureCode = finalIssue;
        result.ok = false;
      } else if (finalClassified.welcomeTargets.length !== 0 || finalClassified.appTargets.length !== 1) {
        result.failureCode = finalClassified.welcomeTargets.length !== 0 ? 'WELCOME_NOT_CLOSED' : 'APP_TARGET_CHANGED';
        result.ok = false;
      }
    }
    return result;
  } finally {
    connection.close();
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
