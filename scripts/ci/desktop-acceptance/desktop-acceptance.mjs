// Real Electron renderer acceptance driven over the CDP endpoint of the
// unpacked official Desktop app (Playwright core, no browser download).
// Only isolated temp profiles/data roots are used. Output is a whitelist JSON
// file containing booleans, counts, safe enums, and known hashes/codes only.
//
// HARNESS NORM (W438, normative for any change to this driver):
// 1. Fixture-topic-first invariant: enterWorkbench -> waitForFixtureSeeded ->
//    ensureTopicAndComposer (and assertFixtureTopicOpenBeforeChromeChecks) must complete
//    before asserting DSH compatibility sidebar/settings, announcement trigger/panel, or
//    other workbench chrome. The sidebar user menu and announcement trigger exist only
//    after the fixture topic is opened; asserting on the all-topics overview produces false
//    missing-trigger/sidebar failures.
// 2. Restart persistence: after the full stage records a confirmed localStorage read-state
//    write (localStorageFlush), the orchestrator launches the app with a loopback main-process
//    Node inspector and invokes session.flushStorageData() via the driver's flush-storage mode,
//    waits briefly, then stops the process. WM_CLOSE is only a last-resort fallback: the official
//    app intercepts window-close and hides to tray instead of exiting (W446 evidence), so it
//    cannot guarantee a storage flush. Do not reintroduce a fixed long sleep, and never relax
//    assertions, thresholds, counts or pass conditions to make a run pass.
// 3. Failure attribution (R10): first classify failures as harness/environment vs product,
//    preserve every failed attempt, never skip assertions or borrow a PASS from another run.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  analyzePngBase64,
  canonicalApiPath,
  classifyActionError,
  classifyFirstRunError,
  classifyPageUrls,
  classifyUnexpectedError,
  evaluateAppReady,
  evaluateFixtureReceiptRows,
  evaluateModelCatalog,
  evaluateRenderPhase,
  evaluateTargetSet,
  findForbiddenOutputStrings,
  isExactAppUrl,
  isExpectedWelcomeFileUrl,
  isAbsoluteLocalPath,
  normalizeReadyState,
  safeBool,
  safeCode,
  safeEnum,
  safeInt,
  summarizeSampleFrames,
  summarizeScreenshotModes,
} from './desktop-cdp-pure.mjs';
import { question, continueMarker, quote, supervisorPrefix } from './fixture/rc-pilot-science-model.mjs';

class SafeFailure extends Error {
  constructor(code) {
    super(safeCode(code, 'UI_FAILED'));
    this.code = safeCode(code, 'UI_FAILED');
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const VIS_ENUM = new Set(['visible', 'hidden', 'prerender', 'unknown', 'not_observed']);
const READY_STATE_ENUM = new Set(['loading', 'interactive', 'complete']);
const PNG_STATUS_ENUM = new Set(['OK', 'INPUT_INVALID', 'BASE64_INVALID', 'TRUNCATED', 'SIGNATURE_INVALID', 'CHUNK_INVALID', 'CRC_INVALID', 'IHDR_INVALID', 'UNSUPPORTED_FORMAT', 'IDAT_MISSING', 'INFLATE_FAILED', 'RAW_LENGTH_INVALID', 'FILTER_INVALID', 'MISSING_IEND', 'NOT_CAPTURED', 'NOT_OBSERVED']);
const COLOR_ENUM = new Set(['NOT_DECODED', 'SINGLE_COLOR', 'FEW_COLORS', 'MANY_COLORS', 'NOT_OBSERVED']);
const SCREENSHOT_MODE_ENUM = new Set(['PLAYWRIGHT_CARET_HIDDEN_ANIMATIONS_DISABLED', 'CDP_FALLBACK', 'NONE']);
const MODES = new Set(['full', 'restart', 'after-uninstall', 'flush-storage']);
const FLUSH_API_ENUM = new Set(['GET_BUILTIN_MODULE', 'DYNAMIC_IMPORT', 'REQUIRE', 'MAIN_MODULE', 'NONE']);
const FLUSH_REASON_ENUM = new Set(['OK', 'NOT_RUN', 'INSPECT_PORT_INVALID', 'INSPECT_HTTP_FAILED', 'WS_CONNECT_FAILED', 'WS_TIMEOUT', 'CDP_EVAL_FAILED', 'ELECTRON_API_UNAVAILABLE', 'NO_SESSION_FLUSHED', 'FLUSH_THREW', 'UNEXPECTED']);
const UI_PHASE_ENUM = new Set(['INIT', 'ENTRY', 'FIXTURE', 'COMPOSER', 'SUPERVISOR', 'COMPATIBILITY', 'ANNOUNCEMENTS', 'MODELS', 'SEND', 'SPECIALIST', 'DECISION', 'SUMMARY', 'EXIT', 'DONE']);
const DSH_COMPAT_STATUS_ENUM = new Set(['verified', 'unverified', 'unknown', 'outside', 'NONE']);
const DSH_NOTICE_ROLE_ENUM = new Set(['status', 'alert', 'NONE']);
const ANNOUNCEMENT_TYPE_ENUM = new Set(['release', 'link', 'announcement', 'NONE']);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key || !key.startsWith('--') || value === undefined) throw new SafeFailure('INVALID_ARGUMENTS');
    args[key.slice(2)] = value;
  }
  return args;
}

function writeResultFile(outPath, value) {
  fs.writeFileSync(outPath, JSON.stringify(value, null, 2));
}

function baseResult(mode) {
  return {
    schema: 'werden-desktop-acceptance-ui-v1',
    surface: 'Desktop',
    mode,
    ok: false,
    failureCode: 'NOT_RUN',
    uiPhase: 'INIT',
    unexpectedErrorPhase: 'NONE',
    unexpectedErrorKind: 'NONE',
    localStorageFlush: { confirmed: false, keyPresent: false, storedReadIdCount: 0, mode: 'NONE' },
    targets: {
      welcomeDetected: false,
      welcomeSkipActionSent: false,
      welcomeClosed: false,
      welcomeDetectedOnRestart: false,
      appTargetCount: 0,
      unknownTargetCount: 0,
    },
    entry: {
      entryCount: 0,
      entryVisible: false,
      entryClicked: false,
      workbenchVisible: false,
      initialDialogPresent: false,
      beforeWorkbenchRoots: 0,
      firstRunGuidePresent: false,
      firstRunGuideDismissed: false,
      supervisorSessionSelected: false,
      presetVisible: false,
    },
    renders: {
      beforeEntry: null,
      workbench: null,
      summary: null,
      afterUninstall: null,
    },
    fixture: {
      receiptAvailable: false,
      receiptEventCount: 0,
      adapterRegistered: false,
      seeded: false,
      errorCount: 0,
      seedErrorCode: 'NONE',
      ok: false,
    },
    composer: {
      wiTopicOpenCount: 0,
      topicTitleButtonCount: 0,
      composerCount: 0,
      composerVisible: false,
      workbenchVisible: false,
      firstRunGuidePresent: false,
      ready: false,
      failureCode: 'NONE',
      firstRunLayerCount: 0,
      firstRunStageCount: 0,
      firstRunGuideAriaCount: 0,
      firstRunModalAriaCount: 0,
      firstRunErrorBoundaryCount: 0,
      firstRunErrorKind: 'NONE',
      firstRunErrorTextLength: 0,
      firstRunDeferred: false,
      wiFrameInert: false,
      wiFrameScreen: 'NONE',
      topicHitType: 'NONE',
      clickAttempts: 0,
      clickSuccesses: 0,
      lastClickError: 'NONE',
      domClickAttempted: false,
      domClickNavigated: false,
    },
    telemetry: {
      pageErrorCount: 0,
      consoleErrorCount: 0,
      consoleErrorSamples: [],
      apiFailureCount: 0,
      apiFailureByPath: {},
      apiFailures: [],
      snapshotStatus: 0,
      intakeOverviewStatus: 0,
    },
    models: {
      fetched: false,
      status: 0,
      groupCount: 0,
      defaultMatchesFixture: false,
      fixtureProviderListed: false,
      routableProviderCount: 0,
      fixtureRoutable: false,
      ok: false,
    },
    send: {
      sendButtonEnabledAfterTyping: false,
      sendClicked: false,
      specialistSessionSelected: false,
      sendStage: 'NONE',
      sendFailedStage: 'NONE',
      sendErrorKind: 'NONE',
    },
    decision: {
      nativeApprovals: 0,
      g1Confirmed: false,
      g2Denied: false,
      followUpSent: false,
      supervisorReturned: false,
      uiHasSummary: false,
      uiHasQuote: false,
      decisionPhase: 'INIT',
      iterations: 0,
      maxPanelsSeen: 0,
      lastAction: 'NONE',
      lastActionError: 'NONE',
      pageHasWaitApproval: false,
      pageHasConfirmGap: false,
      pageHasAllowOnce: false,
      pageHasWaitResearcher: false,
      pageHasGapAllow: false,
      pageHasGapDeny: false,
      pageHasConfirmChange: false,
      pageHasDeny: false,
      approvalPanelCount: 0,
      allowOnceButtonCount: 0,
      confirmChangeButtonCount: 0,
      denyButtonCount: 0,
      sendStage: 'NONE',
      sendFailedStage: 'NONE',
      sendErrorKind: 'NONE',
    },
    persistence: {
      snapshotOk: false,
      topicPresent: false,
      presetPresent: false,
      supervisorBindingPresent: false,
      summaryVisible: false,
      quoteVisible: false,
    },
    exit: {
      remnants: 0,
      entries: 0,
      clean: false,
    },
    compatibility: {
      expectedStatus: 'NONE',
      actualStatus: 'NONE',
      hostDshVersion: 'NONE',
      firstRunLayerCleared: false,
      unverifiedNoticeVisible: false,
      unverifiedNoticeText: '',
      warningBlocking: true,
      warningLocation: 'NONE',
      noticeCount: 0,
      noticeRole: 'NONE',
      noticeInAlertDialogOrModal: false,
      badgeText: '',
      workbenchPresent: false,
      ok: false,
    },
    announcements: {
      apiStatus: 0,
      apiCacheControl: 'NONE',
      apiNosniff: false,
      apiItemCount: 0,
      triggerPresent: false,
      initialUnread: 0,
      unreadDotPresent: false,
      panelOpened: false,
      itemCount: 0,
      releaseCount: 0,
      linkCount: 0,
      announcementCount: 0,
      stableChannelCount: 0,
      nextChannelCount: 0,
      pinnedCount: 0,
      orderOk: false,
      firstPinned: false,
      firstType: 'NONE',
      firstVersion: 'NONE',
      firstExpanded: false,
      detailsLinkPresent: false,
      unreadAfterExpand: 0,
      unreadAfterAllRead: 0,
      markAllReadDisabledAfter: false,
      triggerLabelAfterAllReadHasUnread: true,
      unreadDotAfterAllRead: false,
      reopenItemCount: 0,
      reopenUnreadCount: 0,
      storedReadIdCount: 0,
      panelClosed: false,
      persistenceChecked: false,
      triggerLabelAfterRestartHasUnread: false,
      unreadDotAfterRestart: false,
      storedReadIdCountAfterRestart: 0,
      originIsDshApp: false,
      storageKeyCount: 0,
      restartOriginIsDshApp: false,
      restartStorageKeyCount: 0,
      restartReadKeyPresent: false,
      persistenceOk: false,
      ok: false,
    },
    afterUninstall: {
      entryAbsent: false,
      workbenchAbsent: false,
      entryCount: 0,
      workbenchCount: 0,
    },
  };
}

function safeRender(phase) {
  const result = {
    visibility: safeEnum(phase?.visibility, VIS_ENUM, 'unknown'),
    viewportValid: safeBool(phase?.viewportValid),
    hasBody: safeBool(phase?.hasBody),
    hasText: safeBool(phase?.hasText),
    hasVisibleStructure: safeBool(phase?.hasVisibleStructure),
    screenshotAttempted: safeBool(phase?.screenshotAttempted),
    screenshotCaptured: safeBool(phase?.screenshotCaptured),
    screenshotMode: safeEnum(phase?.screenshotMode, SCREENSHOT_MODE_ENUM, 'NONE'),
    pngDecoded: safeBool(phase?.pngDecoded),
    pngStatus: safeEnum(phase?.pngStatus, PNG_STATUS_ENUM, 'NOT_OBSERVED'),
    colorClass: safeEnum(phase?.colorClass, COLOR_ENUM, 'NOT_OBSERVED'),
    nonBlank: safeBool(phase?.nonBlank),
    paintStable: safeBool(phase?.paintStable),
    samplesTaken: safeInt(phase?.samplesTaken),
    distinctFrameCount: safeInt(phase?.distinctFrameCount),
    stablePairs: safeInt(phase?.stablePairs),
    stablePairSample: safeInt(phase?.stablePairSample),
    readyWaitMs: safeInt(phase?.readyWaitMs),
    readyStateAtStart: safeEnum(phase?.readyStateAtStart, READY_STATE_ENUM, 'loading'),
    runningAnimationCount: safeInt(phase?.runningAnimationCount),
    renderFailureCode: 'NONE',
  };
  const failure = evaluateRenderPhase(result);
  result.renderFailureCode = failure ?? 'NONE';
  return result;
}

function pageList(browser) {
  try {
    return browser.contexts().flatMap((context) => context.pages());
  } catch {
    return [];
  }
}

function pageUrls(browser) {
  const urls = [];
  for (const page of pageList(browser)) {
    try {
      urls.push(page.url());
    } catch {
      urls.push('');
    }
  }
  return urls;
}

function findPageByKind(browser, expectedWelcomePath, kind) {
  for (const page of pageList(browser)) {
    let url;
    try {
      url = page.url();
    } catch {
      continue;
    }
    if (kind === 'app' && isExactAppUrl(url)) return page;
    if (kind === 'welcome' && isExpectedWelcomeFileUrl(url, expectedWelcomePath)) return page;
  }
  return null;
}

function welcomeTargetCount(browser, expectedWelcomePath) {
  return classifyPageUrls(pageUrls(browser), expectedWelcomePath).welcomeCount;
}

async function connectWithRetry(chromium, port) {
  const endpoint = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${endpoint}/json/list`, { redirect: 'error', signal: AbortSignal.timeout(2000) });
      if (!response.ok) throw new Error('list');
      const browser = await chromium.connectOverCDP(endpoint, { timeout: 20000 });
      return browser;
    } catch {
      await sleep(1000);
    }
  }
  throw new SafeFailure('CDP_CONNECT_FAILED');
}

async function waitForInitialPage(browser, welcomePath, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let appFirstSeenAt = 0;
  while (Date.now() < deadline) {
    const classified = classifyPageUrls(pageUrls(browser), welcomePath);
    const targetIssue = evaluateTargetSet(classified);
    if (targetIssue) throw new SafeFailure(targetIssue);
    if (classified.welcomeCount === 1) {
      return { kind: 'welcome', page: findPageByKind(browser, welcomePath, 'welcome'), classified };
    }
    if (classified.appCount === 1) {
      if (!appFirstSeenAt) appFirstSeenAt = Date.now();
      if (Date.now() - appFirstSeenAt > 8000) {
        return { kind: 'app', page: findPageByKind(browser, welcomePath, 'app'), classified };
      }
    }
    await sleep(400);
  }
  throw new SafeFailure('DESKTOP_TARGET_TIMEOUT');
}

async function waitForAppPage(browser, welcomePath, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const classified = classifyPageUrls(pageUrls(browser), welcomePath);
    const targetIssue = evaluateTargetSet(classified);
    if (targetIssue) throw new SafeFailure(targetIssue);
    if (classified.appCount === 1 && classified.welcomeCount === 0) {
      return findPageByKind(browser, welcomePath, 'app');
    }
    await sleep(400);
  }
  throw new SafeFailure('APP_TARGET_UNAVAILABLE');
}

async function evaluateSafe(page, fn, arg) {
  try {
    return await page.evaluate(fn, arg);
  } catch {
    return null;
  }
}

async function hasVisibleDialog(page, includeAlert = false) {
  const selector = includeAlert
    ? '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="alert"]'
    : '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]';
  const state = await evaluateSafe(page, (sel) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width >= 8 && rect.height >= 8 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
    };
    return [...document.querySelectorAll(sel)].some(isVisible);
  }, selector);
  return state === true;
}

async function fieldExact(locator, allowed) {
  try {
    const info = await locator.evaluate((el) => ({
      text: (el.innerText || '').trim(),
      aria: (el.getAttribute('aria-label') || '').trim(),
    }));
    return allowed.includes(info.text) || allowed.includes(info.aria);
  } catch {
    return false;
  }
}

async function handleWelcome(browser, welcomePage, welcomePath, result) {
  const api = welcomePage.locator('#api-key');
  const skip = welcomePage.locator('#skip-key');
  const deadline = Date.now() + 90000;
  let stage = null;
  while (Date.now() < deadline) {
    if (welcomePage.isClosed()) {
      if (welcomeTargetCount(browser, welcomePath) === 0) {
        result.targets.welcomeClosed = true;
        return;
      }
      throw new SafeFailure('WELCOME_NOT_CLOSED');
    }
    if (await hasVisibleDialog(welcomePage, true)) throw new SafeFailure('WELCOME_UNKNOWN_PROMPT');
    if (await api.isVisible().catch(() => false)) { stage = 'entry'; break; }
    if (await skip.isVisible().catch(() => false)) { stage = 'key'; break; }
    await sleep(400);
  }
  if (!stage) throw new SafeFailure('WELCOME_ENTRY_NOT_FOUND');

  const welcomeGone = () => welcomePage.isClosed() || welcomeTargetCount(browser, welcomePath) === 0;
  const clickUntil = async (locator, done, code) => {
    for (let i = 0; i < 3; i++) {
      if (await done()) return true;
      try {
        await locator.click({ timeout: 15000 });
        return true;
      } catch {
        if (await done()) return true;
        await sleep(600);
      }
    }
    throw new SafeFailure(code);
  };

  if (stage === 'entry') {
    if (!(await fieldExact(api, ['添加 API Key', 'Add API Key']))) throw new SafeFailure('WELCOME_ENTRY_NOT_CLICKABLE');
    await clickUntil(api, welcomeGone, 'WELCOME_ENTRY_CLICK_FAILED');
    const keyDeadline = Date.now() + 60000;
    let sawKey = false;
    while (Date.now() < keyDeadline) {
      if (welcomeGone()) {
        result.targets.welcomeClosed = true;
        return;
      }
      if (await hasVisibleDialog(welcomePage, true)) throw new SafeFailure('WELCOME_UNKNOWN_PROMPT');
      if (await skip.isVisible().catch(() => false)) { sawKey = true; break; }
      await sleep(400);
    }
    if (!sawKey) throw new SafeFailure('WELCOME_KEY_PAGE_NOT_READY');
  }

  if (welcomePage.isClosed()) {
    if (welcomeTargetCount(browser, welcomePath) === 0) {
      result.targets.welcomeClosed = true;
      return;
    }
    throw new SafeFailure('WELCOME_NOT_CLOSED');
  }
  if (await hasVisibleDialog(welcomePage, true)) throw new SafeFailure('WELCOME_UNKNOWN_PROMPT');
  if (!(await fieldExact(skip, ['稍后配置', 'Set up later']))) throw new SafeFailure('WELCOME_SKIP_NOT_CLICKABLE');
  await clickUntil(skip, welcomeGone, 'WELCOME_SKIP_CLICK_FAILED');
  result.targets.welcomeSkipActionSent = true;
  const closeDeadline = Date.now() + 30000;
  while (Date.now() < closeDeadline) {
    if (welcomeGone()) {
      result.targets.welcomeClosed = true;
      return;
    }
    await sleep(400);
  }
  throw new SafeFailure('WELCOME_NOT_CLOSED');
}

const DOM_STATS_EXPRESSION = () => {
  const isRenderedVisible = (el) => {
    if (!el) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return false;
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) return false;
    return true;
  };
  const body = document.body;
  const text = body ? (body.innerText || '').trim() : '';
  const root = document.documentElement;
  const viewportValid = innerWidth >= 300 && innerHeight >= 200 && !!root && root.clientWidth > 0 && root.clientHeight > 0;
  let hasVisibleStructure = false;
  if (viewportValid) {
    for (let ix = 0; ix < 5 && !hasVisibleStructure; ix++) {
      for (let iy = 0; iy < 4; iy++) {
        const x = Math.round(((ix + 0.5) / 5) * innerWidth);
        const y = Math.round(((iy + 0.5) / 4) * innerHeight);
        const el = document.elementFromPoint(x, y);
        if (el && body && el !== body && el !== root && isRenderedVisible(el)) {
          hasVisibleStructure = true;
          break;
        }
      }
    }
    if (!hasVisibleStructure) {
      const controls = document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"]');
      const limit = Math.min(controls.length, 120);
      for (let i = 0; i < limit; i++) {
        const el = controls[i];
        if (!isRenderedVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2));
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
    hasVisibleStructure,
    readyState: document.readyState,
  };
};

async function captureScreenshotBase64(page, cdpSession) {
  try {
    // Playwright stable screenshot: hide the blinking caret and disable CSS
    // animations/transitions so inert host chrome does not look "unstable".
    const buffer = await page.screenshot({ type: 'png', timeout: 15000, caret: 'hide', animations: 'disabled' });
    if (buffer && buffer.length > 0) {
      return { captured: true, data: buffer.toString('base64'), mode: 'PLAYWRIGHT_CARET_HIDDEN_ANIMATIONS_DISABLED' };
    }
  } catch {
    // fall back to raw CDP capture
  }
  try {
    if (cdpSession) {
      const shot = await cdpSession.send('Page.captureScreenshot', { format: 'png' });
      if (shot && typeof shot.data === 'string' && shot.data.length > 0) {
        return { captured: true, data: shot.data, mode: 'CDP_FALLBACK' };
      }
    }
  } catch {
    // not captured
  }
  return { captured: false, data: null, mode: 'NONE' };
}

async function waitForAppReady(page, timeoutMs = 20000) {
  const started = Date.now();
  const deadline = started + timeoutMs;
  let lastView = null;
  while (Date.now() < deadline) {
    lastView = await evaluateSafe(page, DOM_STATS_EXPRESSION);
    if (lastView && evaluateAppReady(lastView)) {
      return { ready: true, readyWaitMs: Date.now() - started, readyState: normalizeReadyState(lastView.readyState) };
    }
    await sleep(250);
  }
  return { ready: false, readyWaitMs: Date.now() - started, readyState: normalizeReadyState(lastView && lastView.readyState) };
}

async function sampleRender(page, label, options = {}) {
  const cdpSession = await page.context().newCDPSession(page).catch(() => null);
  const readyWaitMs = safeInt(options.readyWaitMs ?? 0);
  const runningAnimationCount = safeInt(await page.evaluate(() => {
    try {
      if (typeof document.getAnimations !== 'function') return 0;
      return document.getAnimations().filter((animation) => animation && animation.playState === 'running').length;
    } catch {
      return 0;
    }
  }).catch(() => 0));
  let last = null;
  let firstView = null;
  const frames = [];
  const screenshotModes = [];
  const maxSamples = 16;
  const intervalMs = 500;
  for (let index = 0; index < maxSamples; index++) {
    await page.bringToFront().catch(() => {});
    const view = await evaluateSafe(page, DOM_STATS_EXPRESSION);
    if (!view) throw new SafeFailure('RENDER_PAGE_UNAVAILABLE');
    if (index === 0) firstView = view;
    const shot = await captureScreenshotBase64(page, cdpSession);
    frames.push(shot.captured ? shot.data : null);
    screenshotModes.push(shot.mode);
    const frameSummary = summarizeSampleFrames(frames);
    const analysis = shot.captured ? analyzePngBase64(shot.data) : { decoded: false, nonBlank: false, status: 'NOT_CAPTURED', colorClass: 'NOT_DECODED' };
    last = {
      visibility: typeof view.visibility === 'string' ? view.visibility : 'unknown',
      viewportValid: view.viewportValid === true,
      hasBody: view.hasBody === true,
      hasText: view.hasText === true,
      hasVisibleStructure: view.hasVisibleStructure === true,
      screenshotAttempted: true,
      screenshotCaptured: shot.captured,
      screenshotMode: summarizeScreenshotModes(screenshotModes),
      pngDecoded: analysis.decoded === true,
      pngStatus: analysis.status,
      colorClass: analysis.colorClass,
      nonBlank: analysis.nonBlank === true,
      paintStable: frameSummary.paintStable === true,
      samplesTaken: frameSummary.samplesTaken,
      distinctFrameCount: frameSummary.distinctFrameCount,
      stablePairs: frameSummary.stablePairs,
      stablePairSample: frameSummary.stablePairSample,
      readyWaitMs,
      readyStateAtStart: normalizeReadyState(firstView && firstView.readyState),
      runningAnimationCount,
    };
    if (frameSummary.paintStable && last.nonBlank) break;
    if (index < maxSamples - 1) await sleep(intervalMs);
  }
  const safe = safeRender(last);
  if (safe.renderFailureCode !== 'NONE') {
    safe.__code = safe.renderFailureCode;
    throw Object.assign(new SafeFailure(safe.renderFailureCode), { renderPhase: safe, label });
  }
  // record on caller
  return { phase: safe, cdpSession };
}

async function requireRender(page, label, result, options = {}) {
  try {
    const { phase, cdpSession } = await sampleRender(page, label, options);
    result.renders[label] = phase;
    if (cdpSession) await cdpSession.detach().catch(() => {});
    return phase;
  } catch (error) {
    if (error && error.renderPhase) result.renders[label] = error.renderPhase;
    throw error;
  }
}

async function recordFirstRunDiagnostics(page, result) {
  const counts = {
    layerCount: await page.locator('[data-slot="research-first-run-layer"]').count().catch(() => 0),
    stageCount: await page.locator('[data-slot="research-first-run-stage"]').count().catch(() => 0),
    guideAriaCount: await page.locator('[aria-label="科研工作台首启引导"]').count().catch(() => 0),
    modalAriaCount: await page.locator('[aria-label="Werden 科研工作台引导"]').count().catch(() => 0),
    errorBoundaryCount: await page.locator('[data-slot="first-run-error-boundary"]').count().catch(() => 0),
  };
  result.composer.firstRunLayerCount = safeInt(counts.layerCount);
  result.composer.firstRunStageCount = safeInt(counts.stageCount);
  result.composer.firstRunGuideAriaCount = safeInt(counts.guideAriaCount);
  result.composer.firstRunModalAriaCount = safeInt(counts.modalAriaCount);
  result.composer.firstRunErrorBoundaryCount = safeInt(counts.errorBoundaryCount);
  if (counts.errorBoundaryCount > 0) {
    let text = '';
    try {
      text = await page.locator('[data-slot="first-run-error-boundary"]').first().innerText({ timeout: 2000 });
    } catch {
      text = '';
    }
    result.composer.firstRunErrorKind = classifyFirstRunError(typeof text === 'string' ? text : '');
    result.composer.firstRunErrorTextLength = safeInt(typeof text === 'string' ? text.length : 0);
  } else {
    result.composer.firstRunErrorKind = 'NONE';
    result.composer.firstRunErrorTextLength = 0;
  }
  return counts;
}

function classifyClickError(error) {
  const name = error && typeof error.name === 'string' ? error.name : '';
  const message = error && typeof error.message === 'string' ? error.message : '';
  if (/intercept/i.test(message)) return 'INTERCEPTED';
  if (name === 'TimeoutError' || /timeout/i.test(message)) return 'TIMEOUT';
  return 'OTHER';
}

function getActionErrorKind(error) {
  return classifyActionError(error && error.name, error && error.message);
}

function getUnexpectedErrorKind(error) {
  return classifyUnexpectedError(error && error.name, error && error.message);
}

async function getWiFrameState(page) {
  const state = await page.evaluate(() => {
    const frame = document.querySelector('.wi-frame');
    if (!frame) return { present: false, inert: false, screen: 'NONE' };
    const inert = frame.hasAttribute('inert') || frame.inert === true;
    const raw = frame.getAttribute('data-screen');
    const screen = raw === 'topics' || raw === 'sessions' ? raw : (raw ? 'OTHER' : 'NONE');
    return { present: true, inert, screen };
  }).catch(() => null);
  return {
    present: state && state.present === true,
    inert: state && state.inert === true,
    screen: safeEnum(state && state.screen, new Set(['topics', 'sessions', 'OTHER', 'NONE']), 'NONE'),
  };
}

async function getTopicHitType(page, cfg) {
  const hit = await page.evaluate((title) => {
    let target = [...document.querySelectorAll('button.wi-topic-open')].find((b) => (b.innerText || '').includes(title));
    if (!target) target = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').includes(title));
    if (!target) return 'NONE';
    const rect = target.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return 'NONE';
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return 'NONE';
    const el = document.elementFromPoint(x, y);
    if (!el) return 'NONE';
    if (el === target || target.contains(el)) return 'TOPIC_BUTTON';
    if (el.closest('[data-slot="research-first-run-layer"], [data-slot="research-first-run-stage"], [data-slot="first-run-error-boundary"], [aria-label="科研工作台首启引导"], [aria-label="Werden 科研工作台引导"]')) return 'FIRST_RUN_LAYER';
    if (el.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]')) return 'DIALOG';
    return 'OTHER';
  }, cfg.topicTitle).catch(() => 'NONE');
  return safeEnum(hit, new Set(['TOPIC_BUTTON', 'FIRST_RUN_LAYER', 'DIALOG', 'OTHER', 'NONE']), 'NONE');
}

async function dismissFirstRun(page, result = null) {
  let present = false;
  let errorBoundary = false;
  let counts;
  if (result) {
    counts = await recordFirstRunDiagnostics(page, result);
  } else {
    counts = {
      layerCount: await page.locator('[data-slot="research-first-run-layer"]').count().catch(() => 0),
      guideAriaCount: await page.locator('[aria-label="科研工作台首启引导"], [aria-label="Werden 科研工作台引导"]').count().catch(() => 0),
      errorBoundaryCount: await page.locator('[data-slot="first-run-error-boundary"]').count().catch(() => 0),
    };
  }
  if (counts.errorBoundaryCount > 0) {
    return { present: true, dismissed: false, deferred: false, errorBoundary: true };
  }
  let officialDeferClicked = false;
  for (let round = 0; round < 6; round++) {
    const layer = page.locator('[data-slot="research-first-run-layer"]');
    const layerCount = await layer.count().catch(() => 0);
    const containers = page.locator('[aria-label="科研工作台首启引导"], [aria-label="Werden 科研工作台引导"]');
    const containerCount = await containers.count().catch(() => 0);
    const errorCount = await page.locator('[data-slot="first-run-error-boundary"]').count().catch(() => 0);
    if (errorCount > 0) {
      errorBoundary = true;
      present = true;
      if (result) await recordFirstRunDiagnostics(page, result);
      break;
    }
    if (layerCount === 0 && containerCount === 0) break;
    present = true;
    const scope = layerCount > 0 ? layer : containers;
    let clicked = false;
    // Official visible controls only. Never click error-boundary recovery buttons; those fail explicitly.
    for (const name of ['稍后继续', '跳过其余', '跳过', '关闭']) {
      const button = scope.getByRole('button', { name, exact: true });
      if ((await button.count().catch(() => 0)) > 0) {
        try {
          await button.first.click({ timeout: 1500 });
          clicked = true;
          officialDeferClicked = true;
          await sleep(400);
          break;
        } catch {
          // try the next exact official label
        }
      }
    }
    if (!clicked) {
      await page.keyboard.press('Escape').catch(() => {});
      await sleep(250);
    }
  }
  const finalCounts = result
    ? await recordFirstRunDiagnostics(page, result)
    : {
        layerCount: await page.locator('[data-slot="research-first-run-layer"]').count().catch(() => 0),
        guideAriaCount: await page.locator('[aria-label="科研工作台首启引导"], [aria-label="Werden 科研工作台引导"]').count().catch(() => 0),
        errorBoundaryCount: await page.locator('[data-slot="first-run-error-boundary"]').count().catch(() => 0),
      };
  if (finalCounts.errorBoundaryCount > 0) errorBoundary = true;
  const dismissed = finalCounts.layerCount === 0 && finalCounts.guideAriaCount === 0 && finalCounts.errorBoundaryCount === 0;
  const deferred = Boolean(officialDeferClicked && dismissed);
  if (result) {
    result.composer.firstRunGuidePresent = result.composer.firstRunGuidePresent === true || present;
  }
  return { present, dismissed, deferred, errorBoundary };
}

async function bodyText(page) {
  try {
    return await page.locator('body').innerText({ timeout: 5000 });
  } catch {
    return '';
  }
}

async function waitForText(page, needles, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    text = await bodyText(page);
    if (needles.every((needle) => text.includes(needle))) return text;
    await sleep(500);
  }
  return null;
}

async function enterWorkbench(page, result) {
  const entry = page.locator('[data-werden-entry]');
  await entry.first().waitFor({ state: 'visible', timeout: 90000 });
  result.entry.entryCount = safeInt(await entry.count().catch(() => 0));
  result.entry.entryVisible = true;
  if (await hasVisibleDialog(page, false)) {
    result.entry.initialDialogPresent = true;
    throw new SafeFailure('DIALOG_BLOCKED');
  }
  result.entry.beforeWorkbenchRoots = await page.locator('[data-werden-ui], [data-werden-style], [data-werden-host]').count().catch(() => 0);
  await entry.first().click({ timeout: 15000 });
  result.entry.entryClicked = true;
  await page.locator('[data-werden-ui]').first().waitFor({ state: 'visible', timeout: 30000 });
  result.entry.workbenchVisible = true;
  const guide = await dismissFirstRun(page, result);
  result.entry.firstRunGuidePresent = guide.present;
  result.entry.firstRunGuideDismissed = guide.dismissed;
  result.composer.firstRunGuidePresent = result.composer.firstRunGuidePresent === true || guide.present === true;
  if (guide.deferred) result.composer.firstRunDeferred = true;
  if (guide.errorBoundary) throw new SafeFailure('FIRST_RUN_ERROR_BOUNDARY');
}

function readFixtureReceiptFile(receiptPath) {
  try {
    if (typeof receiptPath !== 'string' || !fs.existsSync(receiptPath)) return { receiptAvailable: false, rows: [] };
    const text = fs.readFileSync(receiptPath, 'utf8');
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const rows = [];
    for (let i = 0; i < lines.length; i++) {
      try {
        rows.push(JSON.parse(lines[i]));
      } catch {
        // A trailing line may be mid-append during polling; ignore only that line
        // and retry on the next poll. Final verification still counts parse errors.
        if (i !== lines.length - 1) rows.push(null);
      }
    }
    return { receiptAvailable: true, rows };
  } catch {
    return { receiptAvailable: false, rows: [] };
  }
}

function recordFixtureState(cfg, result) {
  const read = readFixtureReceiptFile(cfg.receipt);
  const evaluated = evaluateFixtureReceiptRows(read.rows);
  result.fixture = { receiptAvailable: read.receiptAvailable === true, ...evaluated };
  return result.fixture;
}

async function waitForFixtureSeeded(cfg, result, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let state = recordFixtureState(cfg, result);
  while (!state.seeded && state.errorCount === 0 && Date.now() < deadline) {
    await sleep(400);
    state = recordFixtureState(cfg, result);
  }
  if (!state.seeded || state.errorCount > 0) throw new SafeFailure('FIXTURE_NOT_SEEDED');
}

function recordApiFailure(result, rawUrl, status, failed) {
  const safePath = canonicalApiPath(rawUrl);
  if (!safePath) return;
  result.telemetry.apiFailureCount = safeInt(result.telemetry.apiFailureCount + 1, 0, 0, 100000);
  const previous = safeInt(result.telemetry.apiFailureByPath[safePath] ?? 0, 0, 0, 100000);
  result.telemetry.apiFailureByPath[safePath] = safeInt(previous + 1, 0, 0, 100000);
  if (result.telemetry.apiFailures.length < 20) {
    result.telemetry.apiFailures.push({ path: safePath, status: safeInt(status, 0, 0, 999), failed: failed === true });
  }
}

/** Console-error snippets are whitelisted safe evidence: strip URLs, paths, tokens and key material. */
function safeConsoleSnippet(raw) {
  try {
    let s = String(raw ?? '');
    s = s.replace(/https?:\/\/[^\s"'`<>]+/gi, '<url>');
    s = s.replace(/wss?:\/\/[^\s"'`<>]+/gi, '<ws-url>');
    s = s.replace(/file:\/\/[^\s"'`<>]+/gi, '<file-url>');
    s = s.replace(/dsh-app:\/\/[^\s"'`<>]+/gi, '<app-url>');
    s = s.replace(/[A-Za-z]:\\[^\s"'`<>]*/g, '<path>');
    s = s.replace(/\/(?:Users|home)\/[^\s"'`<>]+/gi, '<path>');
    s = s.replace(/\S*\.asar\S*/gi, '<asar>');
    s = s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, '<private-key>');
    s = s.replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer <redacted>');
    s = s.replace(/token=[^\s&"'`<>]+/gi, 'token=<redacted>');
    s = s.replace(/[A-Za-z0-9_\-]{32,}/g, '<long-value>');
    s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>');
    s = s.replace(/\s+/g, ' ').trim().slice(0, 180);
    const forbidden = [
      /token=/i, /https?:\/\//i, /wss?:\/\//i, /file:\/\//i, /dsh-app:\/\//i,
      /[A-Za-z]:\\/, /\/(?:Users|home)\//i, /\.asar/i,
      /BEGIN [A-Z ]*PRIVATE KEY/i, /Bearer\s+[A-Za-z0-9._-]{8,}/i,
    ];
    if (!s || forbidden.some(re => re.test(s))) return '<redacted-console-error>';
    return s;
  } catch {
    return '<unavailable-console-error>';
  }
}

function attachTelemetry(page, result) {
  page.on('pageerror', () => {
    result.telemetry.pageErrorCount = safeInt(result.telemetry.pageErrorCount + 1, 0, 0, 100000);
  });
  page.on('console', (message) => {
    try {
      if (message.type() === 'error') {
        result.telemetry.consoleErrorCount = safeInt(result.telemetry.consoleErrorCount + 1, 0, 0, 100000);
        if (result.telemetry.consoleErrorSamples.length < 12) {
          result.telemetry.consoleErrorSamples.push(safeConsoleSnippet(message.text()));
        }
      }
    } catch {
      // ignore malformed console events
    }
  });
  page.on('response', (response) => {
    try {
      const status = response.status();
      if (status >= 400) recordApiFailure(result, response.url(), status, false);
    } catch {
      // ignore malformed response events
    }
  });
  page.on('requestfailed', (request) => {
    try {
      recordApiFailure(result, request.url(), 0, true);
    } catch {
      // ignore malformed request events
    }
  });
}

async function probeApiStatus(page, apiPath) {
  try {
    const status = await page.evaluate(async (path) => {
      try {
        const response = await fetch(path, { cache: 'no-store' });
        return response.status;
      } catch {
        return 0;
      }
    }, apiPath);
    return safeInt(status, 0, 0, 999);
  } catch {
    return 0;
  }
}

async function refreshComposerDiagnostics(page, cfg, result, guideSeen) {
  const composer = page.locator('textarea[aria-label="AI 对话消息输入"]');
  const composerCount = await composer.count().catch(() => 0);
  const composerVisible = composerCount > 0 && (await composer.first().isVisible().catch(() => false));
  const workbenchVisible = await page.locator('[data-werden-ui]').first().isVisible().catch(() => false);
  const wiTopicOpenCount = await page.locator('button.wi-topic-open').filter({ hasText: cfg.topicTitle }).count().catch(() => 0);
  const topicTitleButtonCount = await page.locator('button').filter({ hasText: cfg.topicTitle }).count().catch(() => 0);
  result.composer.wiTopicOpenCount = safeInt(wiTopicOpenCount);
  result.composer.topicTitleButtonCount = safeInt(topicTitleButtonCount);
  result.composer.composerCount = safeInt(composerCount);
  result.composer.composerVisible = composerVisible === true;
  result.composer.workbenchVisible = workbenchVisible === true;
  result.composer.firstRunGuidePresent = result.composer.firstRunGuidePresent === true || guideSeen === true;
  const firstRun = await recordFirstRunDiagnostics(page, result);
  const frame = await getWiFrameState(page);
  result.composer.wiFrameInert = frame.inert;
  result.composer.wiFrameScreen = frame.screen;
  result.composer.topicHitType = await getTopicHitType(page, cfg);
  return { composer, composerVisible, workbenchVisible, wiTopicOpenCount, topicTitleButtonCount, firstRun };
}

async function ensureTopicAndComposer(page, cfg, result) {
  result.telemetry.snapshotStatus = await probeApiStatus(page, '/werden/api/snapshot');
  result.telemetry.intakeOverviewStatus = await probeApiStatus(page, '/werden/api/intake/overview');
  const loopStart = Date.now();
  const deadline = loopStart + 90000;
  let lastClick = 0;
  let guideSeen = false;
  while (Date.now() < deadline) {
    const guide = await dismissFirstRun(page, result);
    if (guide.deferred) result.composer.firstRunDeferred = true;
    guideSeen = guideSeen || guide.present === true;
    if (guide.errorBoundary) throw new SafeFailure('FIRST_RUN_ERROR_BOUNDARY');
    const diag = await refreshComposerDiagnostics(page, cfg, result, guideSeen);
    if (diag.firstRun.errorBoundaryCount > 0) throw new SafeFailure('FIRST_RUN_ERROR_BOUNDARY');
    if (diag.composerVisible) {
      const settledGuide = await dismissFirstRun(page, result);
      if (settledGuide.deferred) result.composer.firstRunDeferred = true;
      if (settledGuide.errorBoundary) throw new SafeFailure('FIRST_RUN_ERROR_BOUNDARY');
      const settled = await refreshComposerDiagnostics(page, cfg, result, guideSeen);
      if (settled.composerVisible) {
        result.composer.ready = true;
        result.composer.failureCode = 'NONE';
        return;
      }
    }
    if (Date.now() - lastClick > 1500) {
      const topicOpen = page.locator('button.wi-topic-open').filter({ hasText: cfg.topicTitle });
      let actionTaken = false;
      if (diag.wiTopicOpenCount > 0) {
        result.composer.clickAttempts = safeInt(result.composer.clickAttempts + 1);
        try {
          await topicOpen.first().click({ timeout: 5000 });
          result.composer.clickSuccesses = safeInt(result.composer.clickSuccesses + 1);
          lastClick = Date.now();
          actionTaken = true;
        } catch (error) {
          result.composer.lastClickError = classifyClickError(error);
        }
      } else if (diag.topicTitleButtonCount > 0) {
        const topicButton = page.locator('button').filter({ hasText: cfg.topicTitle });
        result.composer.clickAttempts = safeInt(result.composer.clickAttempts + 1);
        try {
          await topicButton.first().click({ timeout: 5000 });
          result.composer.clickSuccesses = safeInt(result.composer.clickSuccesses + 1);
          lastClick = Date.now();
          actionTaken = true;
        } catch (error) {
          result.composer.lastClickError = classifyClickError(error);
        }
      } else {
        const back = page.locator('[aria-label="Werden Science，返回全部课题"]');
        if ((await back.count().catch(() => 0)) > 0) {
          try {
            await back.first().click({ timeout: 3000 });
            lastClick = Date.now();
            await sleep(700);
            continue;
          } catch {
            // retry on next loop
          }
        }
      }
      // One bounded in-page DOM click after ~10s without progress or on a click anomaly.
      const elapsed = Date.now() - loopStart;
      const clickAnomaly = result.composer.lastClickError === 'INTERCEPTED' || result.composer.lastClickError === 'OTHER';
      if (!result.composer.domClickAttempted && (elapsed >= 10000 || clickAnomaly)) {
        let target = null;
        if (diag.wiTopicOpenCount > 0) target = topicOpen.first();
        else if (diag.topicTitleButtonCount > 0) target = page.locator('button').filter({ hasText: cfg.topicTitle }).first();
        if (target) {
          const beforeFrame = await getWiFrameState(page);
          result.composer.domClickAttempted = true;
          try {
            await target.evaluate((el) => el.click());
          } catch {
            // recorded as attempted; navigation flag stays false unless observed
          }
          await sleep(1500);
          const after = await refreshComposerDiagnostics(page, cfg, result, guideSeen);
          const afterFrame = await getWiFrameState(page);
          result.composer.domClickNavigated = after.composerVisible === true || after.wiTopicOpenCount === 0 || afterFrame.screen !== beforeFrame.screen;
        }
      }
      if (actionTaken) {
        await sleep(1000);
        continue;
      }
    }
    await sleep(500);
  }
  const composer = page.locator('textarea[aria-label="AI 对话消息输入"]');
  let finalWaitOk = false;
  try {
    await composer.first().waitFor({ state: 'visible', timeout: 30000 });
    finalWaitOk = true;
  } catch {
    finalWaitOk = false;
  }
  const guide = await dismissFirstRun(page, result);
  if (guide.deferred) result.composer.firstRunDeferred = true;
  guideSeen = guideSeen || guide.present === true;
  if (guide.errorBoundary) throw new SafeFailure('FIRST_RUN_ERROR_BOUNDARY');
  const finalDiag = await refreshComposerDiagnostics(page, cfg, result, guideSeen);
  result.telemetry.snapshotStatus = await probeApiStatus(page, '/werden/api/snapshot');
  result.telemetry.intakeOverviewStatus = await probeApiStatus(page, '/werden/api/intake/overview');
  if (finalDiag.firstRun.errorBoundaryCount > 0) throw new SafeFailure('FIRST_RUN_ERROR_BOUNDARY');
  if (finalWaitOk && finalDiag.composerVisible) {
    result.composer.ready = true;
    result.composer.failureCode = 'NONE';
    return;
  }
  result.composer.ready = false;
  result.composer.failureCode = 'TOPIC_OR_COMPOSER_NOT_READY';
  throw new SafeFailure('TOPIC_OR_COMPOSER_NOT_READY');
}

async function waitActiveSession(page, expectedId, previous, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const button = page.locator('[data-slot="research-session-history"]');
    const current = (await button.count().catch(() => 0)) > 0 ? await button.first().getAttribute('data-active-session').catch(() => null) : null;
    if (expectedId) {
      if (current === expectedId) return true;
    } else if (current && current !== previous) {
      return true;
    }
    await sleep(250);
  }
  return false;
}

async function selectSession(page, kind) {
  const button = page.locator('[data-slot="research-session-history"]');
  if ((await button.count().catch(() => 0)) === 0) return false;
  const previous = await button.first().getAttribute('data-active-session').catch(() => null);
  await button.first().click({ timeout: 10000 }).catch(() => {});
  await sleep(300);
  if (kind === 'supervisor') {
    const row = page.locator('[data-slot="research-supervisor-session"]');
    if ((await row.count().catch(() => 0)) === 0) {
      await page.keyboard.press('Escape').catch(() => {});
      return false;
    }
    const expected = await row.first().getAttribute('data-session-id').catch(() => null);
    await row.first().click({ timeout: 10000 }).catch(() => {});
    const ready = await waitActiveSession(page, expected, previous);
    await sleep(300);
    return ready;
  }
  const rows = page.locator('ul[aria-label="历史会话"] button[data-session-id]');
  if ((await rows.count().catch(() => 0)) === 0) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }
  const expected = await rows.first().getAttribute('data-session-id').catch(() => null);
  await rows.first().click({ timeout: 10000 }).catch(() => {});
  const ready = await waitActiveSession(page, expected, previous);
  await sleep(300);
  return ready;
}

async function waitSpecialistSession(page, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await selectSession(page, 'specialist')) return true;
    await sleep(500);
  }
  return false;
}

async function refreshDecisionDiagnostics(page, decision) {
  const diag = await page.evaluate(() => {
    const text = document.body ? (document.body.innerText || '') : '';
    const panels = [...document.querySelectorAll('section[data-slot="approval-panel"]')];
    const countButton = (name) => {
      let total = 0;
      for (const panel of panels) {
        for (const button of panel.querySelectorAll('button, [role="button"]')) {
          const label = ((button.innerText || '') + '').trim();
          const aria = (button.getAttribute('aria-label') || '').trim();
          if (label === name || aria === name) total++;
        }
      }
      return total;
    };
    return {
      panelCount: panels.length,
      allowOnceCount: countButton('允许一次'),
      confirmChangeCount: countButton('确认本次变更'),
      denyCount: countButton('拒绝'),
      staticTexts: {
        waitApproval: text.includes('等待批准'),
        confirmGap: text.includes('werden_survey_confirm_gap'),
        allowOnce: text.includes('允许一次'),
        waitResearcher: text.includes('等待研究者确认'),
        gapAllow: text.includes('Gap Allow Candidate'),
        gapDeny: text.includes('Gap Deny Candidate'),
        confirmChange: text.includes('确认本次变更'),
        deny: text.includes('拒绝'),
      },
    };
  }).catch(() => null);
  if (!diag) return;
  decision.approvalPanelCount = safeInt(diag.panelCount);
  decision.maxPanelsSeen = Math.max(safeInt(decision.maxPanelsSeen), decision.approvalPanelCount);
  decision.allowOnceButtonCount = safeInt(diag.allowOnceCount);
  decision.confirmChangeButtonCount = safeInt(diag.confirmChangeCount);
  decision.denyButtonCount = safeInt(diag.denyCount);
  const staticText = diag.staticTexts || {};
  decision.pageHasWaitApproval = staticText.waitApproval === true;
  decision.pageHasConfirmGap = staticText.confirmGap === true;
  decision.pageHasAllowOnce = staticText.allowOnce === true;
  decision.pageHasWaitResearcher = staticText.waitResearcher === true;
  decision.pageHasGapAllow = staticText.gapAllow === true;
  decision.pageHasGapDeny = staticText.gapDeny === true;
  decision.pageHasConfirmChange = staticText.confirmChange === true;
  decision.pageHasDeny = staticText.deny === true;
}

async function sendMessage(page, text, record = null) {
  const setStage = (stage) => { if (record) record.sendStage = stage; };
  const fail = (stage, error, code) => {
    if (record) {
      record.sendStage = 'FAILED';
      record.sendFailedStage = stage;
      record.sendErrorKind = getActionErrorKind(error);
    }
    throw new SafeFailure(code);
  };
  if (record) {
    record.sendStage = 'NONE';
    record.sendFailedStage = 'NONE';
    record.sendErrorKind = 'NONE';
  }
  const composer = page.locator('textarea[aria-label="AI 对话消息输入"]');
  setStage('COMPOSER_WAIT');
  try {
    await composer.first().waitFor({ state: 'visible', timeout: 30000 });
  } catch (error) {
    fail('COMPOSER_WAIT', error, 'SEND_COMPOSER_WAIT_FAILED');
  }
  setStage('COMPOSER_CLICK');
  try {
    await composer.first().click({ timeout: 10000 });
  } catch (error) {
    fail('COMPOSER_CLICK', error, 'SEND_COMPOSER_CLICK_FAILED');
  }
  setStage('COMPOSER_FILL');
  try {
    await composer.first().fill(text, { timeout: 10000 });
  } catch (error) {
    fail('COMPOSER_FILL', error, 'SEND_COMPOSER_FILL_FAILED');
  }
  await sleep(200);
  const send = page.locator('button[aria-label="发送消息"]');
  let enabled = false;
  if ((await send.count().catch(() => 0)) === 0) {
    setStage('ENTER_KEY');
    try {
      await page.keyboard.press('Enter');
    } catch (error) {
      fail('ENTER_KEY', error, 'SEND_ENTER_KEY_FAILED');
    }
    enabled = true;
  } else {
    enabled = !(await send.first().isDisabled().catch(() => true));
    if (!enabled) {
      if (record) {
        record.sendStage = 'FAILED';
        record.sendFailedStage = 'SEND_BUTTON';
        record.sendErrorKind = 'OTHER';
      }
      return { enabled: false, clicked: false };
    }
    setStage('SEND_BUTTON');
    try {
      await send.first().click({ timeout: 10000 });
    } catch (error) {
      fail('SEND_BUTTON', error, 'SEND_BUTTON_CLICK_FAILED');
    }
  }
  await sleep(300);
  setStage('DONE');
  return { enabled: true, clicked: true };
}

async function handleDecisionFlow(page, result, timeoutMs = 240000) {
  const decision = result.decision;
  const setPhase = (phase) => { decision.decisionPhase = phase; };
  const setAction = (action) => {
    decision.lastAction = action;
    decision.lastActionError = 'NONE';
  };
  setPhase('INIT');
  decision.lastAction = 'NONE';
  decision.lastActionError = 'NONE';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !(decision.g1Confirmed && decision.g2Denied)) {
    decision.iterations = safeInt(decision.iterations + 1, 1, 0, 100000);
    setPhase('SCAN');
    setAction('SCAN');
    await refreshDecisionDiagnostics(page, decision);
    let action = false;
    const panels = page.locator('section[data-slot="approval-panel"]');
    const count = await panels.count().catch(() => 0);
    decision.approvalPanelCount = safeInt(count);
    decision.maxPanelsSeen = Math.max(safeInt(decision.maxPanelsSeen), safeInt(count));
    for (let i = 0; i < count; i++) {
      const panel = panels.nth(i);
      const text = await panel.innerText({ timeout: 2000 }).catch(() => '');
      if (text.includes('等待批准')) {
        if (!text.includes('werden_survey_confirm_gap')) throw new SafeFailure('AUTH_PROMPT_UNEXPECTED');
        const allow = panel.getByRole('button', { name: '允许一次', exact: true });
        if ((await allow.count().catch(() => 0)) > 0) {
          setPhase('NATIVE_APPROVAL');
          setAction('NATIVE_ALLOW');
          try {
            await allow.first().click({ timeout: 15000 });
          } catch (error) {
            decision.lastActionError = getActionErrorKind(error);
            throw new SafeFailure('NATIVE_APPROVAL_CLICK_FAILED');
          }
          decision.nativeApprovals = safeInt(decision.nativeApprovals + 1, 1, 0, 20);
          action = true;
          await sleep(500);
        }
        continue;
      }
      if (text.includes('等待研究者确认')) {
        if (text.includes('Gap Allow Candidate') && !decision.g1Confirmed) {
          setPhase('G1_CONFIRM');
          setAction('G1_CONFIRM');
          const button = panel.getByRole('button', { name: '确认本次变更', exact: true });
          if ((await button.count().catch(() => 0)) === 0) throw new SafeFailure('DECISION_ALLOW_BUTTON_MISSING');
          try {
            await button.first().click({ timeout: 15000 });
          } catch (error) {
            decision.lastActionError = getActionErrorKind(error);
            throw new SafeFailure('DECISION_G1_CLICK_FAILED');
          }
          setPhase('SETTLE');
          setAction('SETTLE');
          const settle = Date.now() + 20000;
          while (Date.now() < settle) {
            if ((await page.locator('section[data-slot="approval-panel"]').filter({ hasText: 'Gap Allow Candidate' }).count().catch(() => 0)) === 0) break;
            await sleep(250);
          }
          decision.g1Confirmed = true;
          setPhase('G1_FOLLOWUP');
          setAction('G1_FOLLOWUP');
          try {
            const follow = await sendMessage(page, `${continueMarker} 已允许研究空白 g1，请继续。`, decision);
            decision.followUpSent = follow.clicked === true;
          } catch (error) {
            decision.lastActionError = decision.sendErrorKind !== 'NONE' ? decision.sendErrorKind : getActionErrorKind(error);
            throw new SafeFailure('DECISION_G1_FOLLOWUP_FAILED');
          }
          action = true;
          await sleep(400);
          break;
        }
        if (text.includes('Gap Deny Candidate') && !decision.g2Denied) {
          setPhase('G2_DENY');
          setAction('G2_DENY');
          const button = panel.getByRole('button', { name: '拒绝', exact: true });
          if ((await button.count().catch(() => 0)) === 0) throw new SafeFailure('DECISION_DENY_BUTTON_MISSING');
          try {
            await button.first().click({ timeout: 15000 });
          } catch (error) {
            decision.lastActionError = getActionErrorKind(error);
            throw new SafeFailure('DECISION_G2_CLICK_FAILED');
          }
          setPhase('SETTLE');
          setAction('SETTLE');
          const settle = Date.now() + 20000;
          while (Date.now() < settle) {
            if ((await page.locator('section[data-slot="approval-panel"]').filter({ hasText: 'Gap Deny Candidate' }).count().catch(() => 0)) === 0) break;
            await sleep(250);
          }
          decision.g2Denied = true;
          action = true;
          break;
        }
        throw new SafeFailure('UNEXPECTED_DECISION_CARD');
      }
    }
    if (action) continue;
    await sleep(400);
  }
  if (!(decision.g1Confirmed && decision.g2Denied)) throw new SafeFailure('DECISION_FLOW_TIMEOUT');
  setPhase('DONE');
  setAction('DONE');
  return decision;
}

async function fetchModelCatalog(page, cfg) {
  try {
    return await page.evaluate(async ({ provider, model }) => {
      const response = await fetch('/werden/api/models', { cache: 'no-store' });
      let payload = null;
      try { payload = await response.json(); } catch { payload = null; }
      return { status: response.status, payload };
    }, { provider: cfg.provider, model: cfg.model });
  } catch {
    return { status: 0, payload: null };
  }
}

async function fetchSnapshot(page) {
  try {
    return await page.evaluate(async () => {
      const response = await fetch('/werden/api/snapshot', { cache: 'no-store' });
      let payload = null;
      try { payload = await response.json(); } catch { payload = null; }
      return { status: response.status, payload };
    });
  } catch {
    return { status: 0, payload: null };
  }
}

async function exitToDsh(page) {
  let button = page.locator('[data-werden-ui] [aria-label="返回 DSH"]');
  if ((await button.count().catch(() => 0)) === 0) {
    button = page.locator('[aria-label="返回 DSH 会话"]');
  }
  if ((await button.count().catch(() => 0)) === 0) {
    let trigger = page.locator('[data-werden-ui] [data-slot="research-sidebar-user-trigger"]');
    if ((await trigger.count().catch(() => 0)) === 0) {
      trigger = page.locator('[data-werden-ui] [aria-label$="打开账户与工作台菜单"]');
    }
    if ((await trigger.count().catch(() => 0)) > 0) {
      await trigger.first().click({ timeout: 10000 }).catch(() => {});
      await sleep(300);
      button = page.locator('[data-slot="research-user-menu-exit"]');
      if ((await button.count().catch(() => 0)) === 0) {
        button = page.locator('[data-werden-ui] [aria-label="返回 DSH 对话"]');
      }
    }
  }
  if ((await button.count().catch(() => 0)) === 0) throw new SafeFailure('EXIT_TO_DSH_FAILED');
  await button.first().click({ timeout: 10000 });
  const deadline = Date.now() + 20000;
  let detached = false;
  while (Date.now() < deadline) {
    const count = await page.locator('[data-werden-ui]').count().catch(() => 0);
    if (count === 0) { detached = true; break; }
    await sleep(250);
  }
  if (!detached) throw new SafeFailure('EXIT_TO_DSH_FAILED');
  await page.locator('[data-werden-entry]').first().waitFor({ state: 'visible', timeout: 20000 });
  const remnants = await page.locator('[data-werden-ui], [data-werden-style], [data-werden-host]').count().catch(() => 0);
  const entries = await page.locator('[data-werden-entry]').count().catch(() => 0);
  return { remnants: safeInt(remnants), entries: safeInt(entries), clean: remnants === 0 && entries === 1 };
}

async function prepareAppView(browser, welcomePath, result, isRestart) {
  const initial = await waitForInitialPage(browser, welcomePath, 120000);
  result.targets.appTargetCount = 0;
  if (initial.kind === 'welcome') {
    if (isRestart) result.targets.welcomeDetectedOnRestart = true;
    else result.targets.welcomeDetected = true;
    await handleWelcome(browser, initial.page, welcomePath, result);
    if (!result.targets.welcomeClosed) throw new SafeFailure('WELCOME_NOT_CLOSED');
    if (!result.targets.welcomeSkipActionSent) throw new SafeFailure('WELCOME_SKIP_ACTION_MISSING');
  } else if (initial.classified.welcomeCount === 0) {
    result.targets.welcomeClosed = true;
  }
  const appPage = await waitForAppPage(browser, welcomePath, 90000);
  const classified = classifyPageUrls(pageUrls(browser), welcomePath);
  result.targets.appTargetCount = safeInt(classified.appCount);
  result.targets.unknownTargetCount = safeInt(classified.unknownCount);
  if (classifyPageUrls(pageUrls(browser), welcomePath).welcomeCount !== 0) throw new SafeFailure('WELCOME_NOT_CLOSED');
  attachTelemetry(appPage, result);
  return appPage;
}

async function checkDshCompatibility(page, cfg, result) {
  // C8 parity with Web: on this final candidate the single-source verified range is
  // rc.1-rc.5, so all five supported hosts must report verified and show no unverified
  // notice. Packaged Desktop hosts that hide DSH packages would surface status=unknown
  // and fail here.
  const expected = 'verified';
  const firstRunCleared = (await page.locator('[aria-label="科研工作台首启引导"], [aria-label="Werden 科研工作台引导"]').count().catch(() => 0)) === 0;
  const trigger = page.locator('[data-slot="research-sidebar-user-trigger"]');
  if ((await trigger.count().catch(() => 0)) === 0) throw new SafeFailure('DSH_COMPAT_USER_TRIGGER_MISSING');
  await trigger.first().click({ timeout: 10000 });
  await page.locator('[data-slot="research-user-menu"]').first().waitFor({ state: 'visible', timeout: 10000 });
  const settingsAction = page.locator('[data-slot="research-user-menu-settings"]');
  if ((await settingsAction.count().catch(() => 0)) === 0) throw new SafeFailure('DSH_COMPAT_SETTINGS_ACTION_MISSING');
  await settingsAction.first().click({ timeout: 10000 });
  await page.locator('[data-slot="research-settings"]').first().waitFor({ state: 'visible', timeout: 15000 });
  const runtimeTab = page.locator('[data-slot="research-settings-tab"]').filter({ hasText: '本地工具与运行时' }).first();
  if ((await runtimeTab.count().catch(() => 0)) === 0) throw new SafeFailure('DSH_COMPAT_RUNTIME_TAB_MISSING');
  await runtimeTab.click({ timeout: 10000 });
  await page.locator('[data-slot="research-env-runtime-settings"]').first().waitFor({ state: 'visible', timeout: 15000 });
  const compat = page.locator('[data-slot="dsh-compatibility"]');
  if ((await compat.count().catch(() => 0)) === 0) throw new SafeFailure('DSH_COMPAT_SECTION_MISSING');
  await compat.first().waitFor({ state: 'visible', timeout: 15000 });
  const rawStatus = await compat.first().getAttribute('data-status').catch(() => null);
  const actualStatus = safeEnum(rawStatus, DSH_COMPAT_STATUS_ENUM, 'NONE');
  const notice = page.locator('[data-slot="dsh-compatibility-notice"]');
  const noticeCount = await notice.count().catch(() => 0);
  const noticeVisible = noticeCount > 0 && (await notice.first().isVisible().catch(() => false));
  const noticeText = noticeCount > 0 ? (await notice.first().innerText().catch(() => '')).trim().slice(0, 400) : '';
  const rawRole = noticeCount > 0 ? await notice.first().getAttribute('role').catch(() => null) : null;
  const noticeRole = safeEnum(rawRole, DSH_NOTICE_ROLE_ENUM, 'NONE');
  const modalCtx = noticeCount > 0
    ? await notice.first().evaluate((el) => {
        const anc = el.closest('[role="alertdialog"], [aria-modal="true"]');
        const settingsRoot = el.closest('[data-slot="research-settings"]');
        return {
          hasAncestor: Boolean(anc),
          ancestorIsSettingsRoot: Boolean(anc && anc === settingsRoot),
        };
      }).catch(() => ({ hasAncestor: false, ancestorIsSettingsRoot: false }))
    : { hasAncestor: false, ancestorIsSettingsRoot: false };
  const noticeInExtraModal = Boolean(modalCtx.hasAncestor && !modalCtx.ancestorIsSettingsRoot);
  const warningBlocking = Boolean(noticeVisible && (noticeRole !== 'status' || noticeInExtraModal));
  const badge = page.locator('[data-slot="dsh-compatibility-status"]');
  const badgeText = (await badge.count().catch(() => 0)) > 0 ? (await badge.first().innerText().catch(() => '')).trim().slice(0, 80) : '';
  const workbenchPresent = (await page.locator('[data-werden-ui]').count().catch(() => 0)) > 0;
  const closeBtn = page.locator('[data-slot="research-settings-close"]');
  if ((await closeBtn.count().catch(() => 0)) > 0) {
    await closeBtn.first().click({ timeout: 10000 }).catch(() => {});
    await page.locator('[data-slot="research-settings"]').first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    await sleep(250);
  }
  const hasRequiredCopy = noticeText.includes('当前 DSH 版本尚未经过我们验证');
  const ok = workbenchPresent && firstRunCleared && !warningBlocking
    && actualStatus === 'verified' && noticeCount === 0;
  result.compatibility = {
    expectedStatus: expected,
    actualStatus,
    hostDshVersion: cfg.dshVersion,
    firstRunLayerCleared: firstRunCleared,
    unverifiedNoticeVisible: noticeVisible,
    unverifiedNoticeText: noticeText,
    warningBlocking,
    warningLocation: 'settings:本地工具与运行时',
    noticeCount: safeInt(noticeCount),
    noticeRole,
    noticeInAlertDialogOrModal: noticeInExtraModal,
    badgeText,
    workbenchPresent,
    ok,
  };
  if (!ok) throw new SafeFailure('DSH_COMPATIBILITY_MISMATCH');
}

async function readAnnouncementStoredReadCount(page) {
  return page.evaluate(() => {
    try {
      const raw = window.localStorage.getItem('werden.research.announcements.read.v1');
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.length : -1;
    } catch {
      return -1;
    }
  }).catch(() => -1);
}

async function checkAnnouncements(page, cfg, result) {
  const api = await page.evaluate(async () => {
    try {
      const r = await fetch('/werden/api/announcements', { cache: 'no-store' });
      let j = null;
      try { j = await r.json(); } catch { j = null; }
      const items = j && Array.isArray(j.items) ? j.items.length : (Array.isArray(j) ? j.length : -1);
      return {
        status: r.status,
        cacheControl: (r.headers.get('cache-control') || '').toLowerCase(),
        xContentTypeOptions: (r.headers.get('x-content-type-options') || '').toLowerCase(),
        items,
      };
    } catch {
      return { status: 0, cacheControl: '', xContentTypeOptions: '', items: -1 };
    }
  });
  result.announcements.apiStatus = safeInt(api.status);
  result.announcements.apiCacheControl = api.cacheControl === 'no-store' ? 'no-store' : 'OTHER';
  result.announcements.apiNosniff = api.xContentTypeOptions === 'nosniff';
  result.announcements.apiItemCount = safeInt(api.items, 0, 0, 100);
  const trigger = page.locator('[data-slot="announcement-trigger"]');
  const triggerPresent = (await trigger.count().catch(() => 0)) > 0 && (await trigger.first().isVisible().catch(() => false));
  result.announcements.triggerPresent = triggerPresent;
  if (!triggerPresent) throw new SafeFailure('ANNOUNCEMENT_TRIGGER_MISSING');
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-slot="announcement-trigger"]');
    return Boolean(b && /条未读/.test(b.getAttribute('aria-label') || ''));
  }, undefined, { timeout: 15000 }).catch(() => {});
  const initialLabel = (await trigger.first().getAttribute('aria-label').catch(() => '')) || '';
  const initialUnreadMatch = initialLabel.match(/(\d+)\s*条未读/);
  result.announcements.initialUnread = safeInt(initialUnreadMatch ? Number(initialUnreadMatch[1]) : 0);
  result.announcements.unreadDotPresent = (await trigger.first().locator('[data-slot="announcement-unread-dot"]').count().catch(() => 0)) > 0;
  await trigger.first().click({ timeout: 10000 });
  const panel = page.locator('[data-slot="announcement-panel"]');
  await panel.first().waitFor({ state: 'visible', timeout: 10000 });
  result.announcements.panelOpened = await panel.first().isVisible().catch(() => false);
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="announcement-item"]').length > 0 && !document.querySelector('[data-slot="announcement-loading"]'), undefined, { timeout: 15000 }).catch(() => {});
  const items = await page.locator('[data-slot="announcement-item"]').evaluateAll((els) => els.map((el) => ({
    type: el.getAttribute('data-type') || '',
    unread: el.getAttribute('data-unread') === 'true',
    pinned: el.getAttribute('data-pinned') === 'true',
    version: el.getAttribute('data-version') || '',
  })));
  const itemCount = items.length;
  const releaseCount = items.filter((item) => item.type === 'release').length;
  const linkCount = items.filter((item) => item.type === 'link').length;
  const announcementCount = items.filter((item) => item.type === 'announcement').length;
  result.announcements.itemCount = safeInt(itemCount);
  result.announcements.releaseCount = safeInt(releaseCount);
  result.announcements.linkCount = safeInt(linkCount);
  result.announcements.announcementCount = safeInt(announcementCount);
  const channels = await page.locator('[data-slot="announcement-item-channel"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-channel') || ''));
  result.announcements.stableChannelCount = safeInt(channels.filter((c) => c === 'stable').length);
  result.announcements.nextChannelCount = safeInt(channels.filter((c) => c === 'next').length);
  const pinnedCount = items.filter((item) => item.pinned).length;
  result.announcements.pinnedCount = safeInt(pinnedCount);
  result.announcements.orderOk = itemCount === 6 && items.map((item) => item.type).join(',') === 'release,link,link,link,release,release'
    && /r5$/.test(items[0]?.version || '') && /r4$/.test(items[4]?.version || '') && /r3$/.test(items[5]?.version || '');
  result.announcements.firstPinned = Boolean(items[0]?.pinned);
  result.announcements.firstType = safeEnum(items[0]?.type, ANNOUNCEMENT_TYPE_ENUM, 'NONE');
  result.announcements.firstVersion = String(items[0]?.version || 'NONE').replace(/[^0-9A-Za-z._-]/g, '').slice(0, 40) || 'NONE';
  const firstItem = page.locator('[data-slot="announcement-item"]').first();
  await firstItem.locator('[data-slot="announcement-item-trigger"]').first().click({ timeout: 10000 });
  await page.waitForFunction(() => {
    const body = document.querySelector('[data-slot="announcement-item-body"]');
    const first = document.querySelector('[data-slot="announcement-item"]');
    return Boolean(body && first && first.getAttribute('data-unread') === 'false');
  }, undefined, { timeout: 8000 }).catch(() => {});
  result.announcements.firstExpanded = (await firstItem.locator('[data-slot="announcement-item-trigger"]').first().getAttribute('aria-expanded').catch(() => null)) === 'true';
  result.announcements.detailsLinkPresent = (await page.locator('[data-slot="announcement-item-body"] [data-slot="announcement-item-link"]').count().catch(() => 0)) > 0;
  result.announcements.unreadAfterExpand = safeInt(await page.locator('[data-slot="announcement-item"][data-unread="true"]').count().catch(() => 0));
  const markAll = page.locator('[data-slot="announcement-mark-all-read"]').first();
  await markAll.click({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="announcement-item"][data-unread="true"]').length === 0, undefined, { timeout: 10000 }).catch(() => {});
  result.announcements.unreadAfterAllRead = safeInt(await page.locator('[data-slot="announcement-item"][data-unread="true"]').count().catch(() => 0));
  result.announcements.markAllReadDisabledAfter = await markAll.isDisabled().catch(() => false);
  const labelAfter = (await trigger.first().getAttribute('aria-label').catch(() => '')) || '';
  result.announcements.triggerLabelAfterAllReadHasUnread = /条未读/.test(labelAfter);
  result.announcements.unreadDotAfterAllRead = (await trigger.first().locator('[data-slot="announcement-unread-dot"]').count().catch(() => 0)) > 0;
  result.announcements.storedReadIdCount = safeInt(await readAnnouncementStoredReadCount(page));
  const closeBtn = panel.first().locator('[data-slot="announcement-close"]');
  if ((await closeBtn.count().catch(() => 0)) > 0) {
    await closeBtn.first().click({ timeout: 10000 }).catch(() => {});
  } else {
    await page.keyboard.press('Escape');
  }
  await panel.first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  await trigger.first().click({ timeout: 10000 });
  await panel.first().waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="announcement-item"]').length > 0 && !document.querySelector('[data-slot="announcement-loading"]'), undefined, { timeout: 10000 }).catch(() => {});
  result.announcements.reopenItemCount = safeInt(await page.locator('[data-slot="announcement-item"]').count().catch(() => 0));
  result.announcements.reopenUnreadCount = safeInt(await page.locator('[data-slot="announcement-item"][data-unread="true"]').count().catch(() => 0));
  await page.keyboard.press('Escape');
  await panel.first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  result.announcements.panelClosed = !(await panel.first().isVisible().catch(() => false));
  const storeInfo = await page.evaluate(() => ({
    originIsDshApp: location.origin === 'dsh-app://app',
    storageKeyCount: window.localStorage.length,
  })).catch(() => ({ originIsDshApp: false, storageKeyCount: -1 }));
  result.announcements.originIsDshApp = Boolean(storeInfo.originIsDshApp);
  result.announcements.storageKeyCount = safeInt(storeInfo.storageKeyCount, -1, -1, 100);
  const a = result.announcements;
  a.ok = api.status === 200 && a.apiCacheControl === 'no-store' && a.apiNosniff && a.apiItemCount === 6
    && triggerPresent && a.initialUnread === 6 && a.unreadDotPresent && a.panelOpened
    && a.itemCount === 6 && a.releaseCount === 3 && a.linkCount === 3 && a.announcementCount === 0
    && a.stableChannelCount === 3 && a.nextChannelCount === 0 && a.pinnedCount === 1 && a.orderOk
    && a.firstPinned && a.firstType === 'release' && a.firstExpanded && a.detailsLinkPresent
    && a.unreadAfterExpand === 5 && a.unreadAfterAllRead === 0 && a.markAllReadDisabledAfter
    && !a.triggerLabelAfterAllReadHasUnread && !a.unreadDotAfterAllRead && a.storedReadIdCount === 6
    && a.reopenItemCount === 6 && a.reopenUnreadCount === 0 && a.panelClosed;
  if (!a.ok) throw new SafeFailure('ANNOUNCEMENT_ACCEPTANCE_FAILED');
}

async function checkAnnouncementPersistence(page, result) {
  const trigger = page.locator('[data-slot="announcement-trigger"]');
  const present = (await trigger.count().catch(() => 0)) > 0 && (await trigger.first().isVisible().catch(() => false));
  const label = present ? ((await trigger.first().getAttribute('aria-label').catch(() => '')) || '') : '';
  const unreadDot = present ? await trigger.first().locator('[data-slot="announcement-unread-dot"]').count().catch(() => 0) : 0;
  const stored = await readAnnouncementStoredReadCount(page);
  const storeInfo = await page.evaluate(() => ({
    originIsDshApp: location.origin === 'dsh-app://app',
    storageKeyCount: window.localStorage.length,
    readKeyPresent: window.localStorage.getItem('werden.research.announcements.read.v1') !== null,
  })).catch(() => ({ originIsDshApp: false, storageKeyCount: -1, readKeyPresent: false }));
  result.announcements.restartOriginIsDshApp = Boolean(storeInfo.originIsDshApp);
  result.announcements.restartStorageKeyCount = safeInt(storeInfo.storageKeyCount, -1, -1, 100);
  result.announcements.restartReadKeyPresent = Boolean(storeInfo.readKeyPresent);
  result.announcements.persistenceChecked = true;
  result.announcements.triggerLabelAfterRestartHasUnread = /条未读/.test(label);
  result.announcements.unreadDotAfterRestart = unreadDot > 0;
  result.announcements.storedReadIdCountAfterRestart = safeInt(stored);
  result.announcements.persistenceOk = present && !/条未读/.test(label) && unreadDot === 0 && stored === 6;
  result.announcements.ok = result.announcements.persistenceOk;
  if (!result.announcements.persistenceOk) throw new SafeFailure('ANNOUNCEMENT_PERSISTENCE_FAILED');
}

async function assertFixtureTopicOpenBeforeChromeChecks(page, cfg) {
  // W438 harness norm: after ensureTopicAndComposer, the fixture topic + composer must be
  // visible before any sidebar/settings/announcement/chrome assertion. This guard encodes
  // the fixture-topic-first invariant without changing any existing acceptance threshold.
  const composer = page.locator('textarea[aria-label="AI 对话消息输入"]').first();
  const ready = await composer.isVisible().catch(() => false);
  if (!ready) throw new SafeFailure('TOPIC_OR_COMPOSER_NOT_READY');
  return true;
}

async function runFull(browser, cfg, welcomePath, result) {
  result.uiPhase = 'ENTRY';
  const page = await prepareAppView(browser, welcomePath, result, false);
  await page.locator('[data-werden-entry]').first().waitFor({ state: 'visible', timeout: 90000 });
  await requireRender(page, 'beforeEntry', result);
  await enterWorkbench(page, result);
  await requireRender(page, 'workbench', result);
  result.uiPhase = 'FIXTURE';
  await waitForFixtureSeeded(cfg, result);
  result.uiPhase = 'COMPOSER';
  await ensureTopicAndComposer(page, cfg, result);
  await assertFixtureTopicOpenBeforeChromeChecks(page, cfg);
  result.uiPhase = 'SUPERVISOR';
  result.entry.supervisorSessionSelected = await selectSession(page, 'supervisor');
  if (!result.entry.supervisorSessionSelected) throw new SafeFailure('SUPERVISOR_SESSION_UNAVAILABLE');
  const textNow = await bodyText(page);
  result.entry.presetVisible = textNow.includes(cfg.customPresetName) || textNow.includes(cfg.customPresetId);
  result.uiPhase = 'COMPATIBILITY';
  await checkDshCompatibility(page, cfg, result);
  result.uiPhase = 'ANNOUNCEMENTS';
  await checkAnnouncements(page, cfg, result);
  result.uiPhase = 'MODELS';
  const catalog = await fetchModelCatalog(page, cfg);
  const modelEval = evaluateModelCatalog(catalog.status, catalog.payload, cfg.provider, cfg.model);
  result.models = { fetched: catalog.payload !== null, ...modelEval };
  delete result.models.ok;
  result.models.ok = modelEval.ok;
  if (!modelEval.ok) throw new SafeFailure('MODEL_CATALOG_MISMATCH');
  result.uiPhase = 'SEND';
  const sent = await sendMessage(page, question, result.send);
  result.send.sendButtonEnabledAfterTyping = sent.enabled;
  result.send.sendClicked = sent.clicked;
  if (!sent.enabled || !sent.clicked) throw new SafeFailure('SEND_BUTTON_DISABLED');
  result.uiPhase = 'SPECIALIST';
  result.send.specialistSessionSelected = await waitSpecialistSession(page, 120000);
  if (!result.send.specialistSessionSelected) throw new SafeFailure('SPECIALIST_SESSION_MISSING');
  result.uiPhase = 'DECISION';
  await handleDecisionFlow(page, result, 240000);
  result.decision.decisionPhase = 'RETURN';
  result.decision.lastAction = 'RETURN';
  result.uiPhase = 'SUMMARY';
  result.decision.supervisorReturned = await selectSession(page, 'supervisor');
  if (!result.decision.supervisorReturned) throw new SafeFailure('SUPERVISOR_RETURN_FAILED');
  const summaryText = await waitForText(page, [supervisorPrefix, 'werden:survey/'], 120000);
  if (!summaryText) throw new SafeFailure('SUMMARY_NOT_VISIBLE');
  result.decision.uiHasSummary = true;
  result.decision.uiHasQuote = summaryText.includes(quote);
  if (!result.decision.uiHasQuote) throw new SafeFailure('QUOTE_NOT_VISIBLE');
  await requireRender(page, 'summary', result);
  result.decision.decisionPhase = 'DONE';
  result.decision.lastAction = 'DONE';
  result.uiPhase = 'EXIT';
  const exitInfo = await exitToDsh(page);
  result.exit = exitInfo;
  if (!exitInfo.clean) throw new SafeFailure('EXIT_RESIDUE');
  // W438: fixed 75s DOMStorage sleep removed. Confirm the announcement read-state is present in
  // the renderer immediately before returning; the orchestrator then performs an explicit
  // Electron session.flushStorageData() over the main-process inspector before stopping the
  // process (WM_CLOSE is not viable: the app hides to tray). The restart persistence assertion
  // remains unchanged in runRestart/checkAnnouncementPersistence.
  const flushRead = await page.evaluate(() => {
    try {
      const raw = window.localStorage.getItem('werden.research.announcements.read.v1');
      if (raw === null) return { keyPresent: false, storedReadIdCount: 0 };
      const parsed = JSON.parse(raw);
      return { keyPresent: true, storedReadIdCount: Array.isArray(parsed) ? parsed.length : -1 };
    } catch {
      return { keyPresent: false, storedReadIdCount: -1 };
    }
  }).catch(() => ({ keyPresent: false, storedReadIdCount: -1 }));
  result.localStorageFlush = {
    confirmed: flushRead.keyPresent === true && flushRead.storedReadIdCount === 6,
    keyPresent: flushRead.keyPresent === true,
    storedReadIdCount: safeInt(flushRead.storedReadIdCount, -1, -1, 100),
    mode: 'PRE_EXPLICIT_FLUSH',
  };
  result.uiPhase = 'DONE';
  result.ok = true;
  result.failureCode = 'OK';
}

async function runRestart(browser, cfg, welcomePath, result) {
  result.uiPhase = 'ENTRY';
  const page = await prepareAppView(browser, welcomePath, result, true);
  await page.locator('[data-werden-entry]').first().waitFor({ state: 'visible', timeout: 90000 });
  await requireRender(page, 'beforeEntry', result);
  await enterWorkbench(page, result);
  await requireRender(page, 'workbench', result);
  result.uiPhase = 'FIXTURE';
  await waitForFixtureSeeded(cfg, result);
  result.uiPhase = 'COMPOSER';
  await ensureTopicAndComposer(page, cfg, result);
  await assertFixtureTopicOpenBeforeChromeChecks(page, cfg);
  result.uiPhase = 'SUPERVISOR';
  result.entry.supervisorSessionSelected = await selectSession(page, 'supervisor');
  if (!result.entry.supervisorSessionSelected) throw new SafeFailure('SUPERVISOR_SESSION_UNAVAILABLE');
  const textNow = await bodyText(page);
  result.entry.presetVisible = textNow.includes(cfg.customPresetName) || textNow.includes(cfg.customPresetId);
  await checkAnnouncementPersistence(page, result);
  const snapshot = await fetchSnapshot(page);
  const payload = snapshot.payload;
  const topics = Array.isArray(payload?.topics) ? payload.topics : [];
  const presets = Array.isArray(payload?.presets) ? payload.presets : [];
  const bindings = Array.isArray(payload?.bindings) ? payload.bindings : [];
  result.persistence.snapshotOk = snapshot.status === 200 && payload !== null;
  result.persistence.topicPresent = topics.some((topic) => topic && (topic.id === cfg.topicId || topic.title === cfg.topicTitle));
  result.persistence.presetPresent = presets.some((preset) => preset && preset.id === cfg.customPresetId);
  result.persistence.supervisorBindingPresent = bindings.some((binding) => binding && binding.topicId === cfg.topicId && binding.presetId === 'werden-supervisor');
  if (!result.persistence.snapshotOk || !result.persistence.topicPresent || !result.persistence.presetPresent) {
    throw new SafeFailure('PERSISTENCE_SNAPSHOT_MISMATCH');
  }
  result.uiPhase = 'MODELS';
  const catalog = await fetchModelCatalog(page, cfg);
  const modelEval = evaluateModelCatalog(catalog.status, catalog.payload, cfg.provider, cfg.model);
  result.models = { fetched: catalog.payload !== null, ...modelEval };
  if (!modelEval.ok) throw new SafeFailure('MODEL_CATALOG_MISMATCH');
  result.uiPhase = 'SUMMARY';
  const summaryText = await waitForText(page, [supervisorPrefix, 'werden:survey/'], 120000);
  if (!summaryText) throw new SafeFailure('SUMMARY_NOT_VISIBLE');
  result.persistence.summaryVisible = true;
  result.persistence.quoteVisible = summaryText.includes(quote);
  if (!result.persistence.quoteVisible) throw new SafeFailure('QUOTE_NOT_VISIBLE');
  await requireRender(page, 'summary', result);
  result.uiPhase = 'EXIT';
  const exitInfo = await exitToDsh(page);
  result.exit = exitInfo;
  if (!exitInfo.clean) throw new SafeFailure('EXIT_RESIDUE');
  result.uiPhase = 'DONE';
  result.ok = true;
  result.failureCode = 'OK';
}

async function runAfterUninstall(browser, welcomePath, result) {
  result.uiPhase = 'ENTRY';
  const initial = await waitForInitialPage(browser, welcomePath, 120000);
  if (initial.kind === 'welcome') {
    result.targets.welcomeDetected = true;
    await handleWelcome(browser, initial.page, welcomePath, result);
    if (!result.targets.welcomeClosed) throw new SafeFailure('WELCOME_NOT_CLOSED');
    if (!result.targets.welcomeSkipActionSent) throw new SafeFailure('WELCOME_SKIP_ACTION_MISSING');
  } else {
    result.targets.welcomeClosed = true;
  }
  const page = await waitForAppPage(browser, welcomePath, 90000);
  const classified = classifyPageUrls(pageUrls(browser), welcomePath);
  result.targets.appTargetCount = safeInt(classified.appCount);
  result.targets.unknownTargetCount = safeInt(classified.unknownCount);
  const readyWait = await waitForAppReady(page, 20000);
  await requireRender(page, 'afterUninstall', result, { readyWaitMs: readyWait.readyWaitMs });
  const deadline = Date.now() + 10000;
  let entryCount = 0;
  let workbenchCount = 0;
  while (Date.now() < deadline) {
    entryCount = await page.locator('[data-werden-entry]').count().catch(() => 0);
    workbenchCount = await page.locator('[data-werden-ui]').count().catch(() => 0);
    if (entryCount > 0 || workbenchCount > 0) break;
    await sleep(500);
  }
  result.afterUninstall.entryCount = safeInt(entryCount);
  result.afterUninstall.workbenchCount = safeInt(workbenchCount);
  result.afterUninstall.entryAbsent = entryCount === 0;
  result.afterUninstall.workbenchAbsent = workbenchCount === 0;
  if (!result.afterUninstall.entryAbsent || !result.afterUninstall.workbenchAbsent) {
    throw new SafeFailure('UNINSTALL_RESIDUE_VISIBLE');
  }
  result.uiPhase = 'DONE';
  result.ok = true;
  result.failureCode = 'OK';
}

async function runFlushStorage(args) {
  // W438: explicit Electron main-process session.flushStorageData() over the Node inspector.
  // Only whitelisted enums/counts are returned; no arbitrary evaluated text or paths are stored.
  const result = {
    schema: 'werden-desktop-storage-flush-v1', surface: 'Desktop', mode: 'flush-storage',
    ok: false, failureCode: 'NOT_RUN', api: 'NONE', sessionCount: 0, flushedSessions: 0,
  };
  const inspectPort = Number(args['inspect-port']);
  if (!Number.isInteger(inspectPort) || inspectPort < 1 || inspectPort > 65535) {
    result.failureCode = 'INSPECT_PORT_INVALID';
    return result;
  }
  let ws = null;
  try {
    const listRes = await fetch(`http://127.0.0.1:${inspectPort}/json/list`, { signal: AbortSignal.timeout(10000) });
    if (!listRes.ok) { result.failureCode = 'INSPECT_HTTP_FAILED'; return result; }
    const targets = await listRes.json();
    const target = Array.isArray(targets) ? targets.find((t) => t && typeof t.webSocketDebuggerUrl === 'string') : null;
    if (!target) { result.failureCode = 'INSPECT_HTTP_FAILED'; return result; }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new SafeFailure('WS_TIMEOUT')), 10000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new SafeFailure('WS_CONNECT_FAILED')); }, { once: true });
    });
    const expression = `(async () => {
      const getElectron = async () => {
        try {
          const mod = process.getBuiltinModule && process.getBuiltinModule('module');
          if (mod && typeof mod.createRequire === 'function') {
            const cwd = String(process.cwd() || '').replace(/\\\\/g, '/').replace(/\\/+$/, '');
            const req = mod.createRequire(cwd + '/__werden_flush__.cjs');
            const e = req('electron');
            if (e && e.session) return { electron: e, api: 'GET_BUILTIN_MODULE' };
          }
        } catch {}
        try {
          if (typeof require === 'function') {
            const e = require('electron');
            if (e && e.session) return { electron: e, api: 'REQUIRE' };
          }
        } catch {}
        try {
          if (process.mainModule && typeof process.mainModule.require === 'function') {
            const e = process.mainModule.require('electron');
            if (e && e.session) return { electron: e, api: 'MAIN_MODULE' };
          }
        } catch {}
        try {
          const e = await import('electron');
          if (e && e.session) return { electron: e, api: 'DYNAMIC_IMPORT' };
        } catch {}
        return null;
      };
      const got = await getElectron();
      if (!got) return { ok: false, api: 'NONE', sessionCount: 0, flushedSessions: 0, reason: 'ELECTRON_API_UNAVAILABLE' };
      const electron = got.electron;
      const sessions = [];
      try {
        if (typeof electron.session.getAllSessions === 'function') {
          for (const s of electron.session.getAllSessions()) if (s && typeof s.flushStorageData === 'function' && !sessions.includes(s)) sessions.push(s);
        }
      } catch {}
      try {
        if (electron.webContents && typeof electron.webContents.getAllWebContents === 'function') {
          for (const wc of electron.webContents.getAllWebContents()) {
            try { const s = wc.session; if (s && typeof s.flushStorageData === 'function' && !sessions.includes(s)) sessions.push(s); } catch {}
          }
        }
      } catch {}
      try {
        const s = electron.session.defaultSession;
        if (s && typeof s.flushStorageData === 'function' && !sessions.includes(s)) sessions.push(s);
      } catch {}
      let flushed = 0;
      for (const s of sessions) {
        try { const r = s.flushStorageData(); if (r && typeof r.then === 'function') await r; flushed++; } catch {}
      }
      return { ok: flushed > 0, api: got.api, sessionCount: sessions.length, flushedSessions: flushed, reason: flushed > 0 ? 'OK' : 'NO_SESSION_FLUSHED' };
    })()`;
    const response = await new Promise((resolve, reject) => {
      const myId = 1;
      const timer = setTimeout(() => reject(new SafeFailure('WS_TIMEOUT')), 20000);
      const onMessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.id !== myId) return;
          clearTimeout(timer);
          ws.removeEventListener('message', onMessage);
          if (msg.error) reject(new SafeFailure('CDP_EVAL_FAILED'));
          else resolve(msg.result);
        } catch {}
      };
      ws.addEventListener('message', onMessage);
      ws.send(JSON.stringify({ id: myId, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, timeout: 10000 } }));
    });
    const value = response && response.result ? response.result.value : null;
    if (!value || typeof value !== 'object') { result.failureCode = 'CDP_EVAL_FAILED'; return result; }
    result.api = safeEnum(value.api, FLUSH_API_ENUM, 'NONE');
    result.sessionCount = safeInt(value.sessionCount, 0, 0, 100);
    result.flushedSessions = safeInt(value.flushedSessions, 0, 0, 100);
    result.ok = value.ok === true && result.flushedSessions > 0;
    result.failureCode = result.ok ? 'OK' : safeEnum(value.reason, FLUSH_REASON_ENUM, 'UNEXPECTED');
    return result;
  } catch (error) {
    result.failureCode = error instanceof SafeFailure ? safeEnum(error.code, FLUSH_REASON_ENUM, 'UNEXPECTED') : 'UNEXPECTED';
    return result;
  } finally {
    try { if (ws) ws.close(); } catch {}
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === 'flush-storage') {
    const flushResult = await runFlushStorage(args);
    if (args['result-out']) writeResultFile(args['result-out'], flushResult);
    process.exit(flushResult.ok ? 0 : 2);
  }
  const port = Number(args.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SafeFailure('INVALID_PORT');
  if (!MODES.has(args.mode)) throw new SafeFailure('INVALID_MODE');
  if (!args.config || !args['result-out'] || !isAbsoluteLocalPath(args['welcome-file'] ?? '')) throw new SafeFailure('INVALID_ARGUMENTS');
  const cfg = JSON.parse(fs.readFileSync(args.config, 'utf8'));
  const welcomePath = args['welcome-file'];
  const result = baseResult(args.mode);
  const pwRoot = process.env.DESKTOP_ACCEPTANCE_PW_ROOT || '';
  if (!pwRoot || !fs.existsSync(path.join(pwRoot, 'node_modules', 'playwright-core', 'package.json'))) {
    result.failureCode = 'PLAYWRIGHT_MODULE_MISSING';
    writeResultFile(args['result-out'], result);
    process.exit(2);
  }
  const require = createRequire(path.join(pwRoot, 'package.json'));
  let chromium;
  try {
    ({ chromium } = require('playwright-core'));
  } catch {
    result.failureCode = 'PLAYWRIGHT_MODULE_INVALID';
    writeResultFile(args['result-out'], result);
    process.exit(2);
  }
  let browser = null;
  try {
    browser = await connectWithRetry(chromium, port);
    if (args.mode === 'full') await runFull(browser, cfg, welcomePath, result);
    else if (args.mode === 'restart') await runRestart(browser, cfg, welcomePath, result);
    else await runAfterUninstall(browser, welcomePath, result);
  } catch (error) {
    result.ok = false;
    if (error instanceof SafeFailure) {
      result.failureCode = error.code;
    } else {
      result.failureCode = 'UNEXPECTED_UI_ERROR';
      result.unexpectedErrorPhase = safeEnum(result.uiPhase, UI_PHASE_ENUM, 'INIT');
      result.unexpectedErrorKind = getUnexpectedErrorKind(error);
    }
  } finally {
    // Intentionally do not call browser.close(): this is connectOverCDP to the
    // official app, and the orchestrator owns stopping the Desktop process.
    const forbidden = findForbiddenOutputStrings(result);
    const finalResult = forbidden.length > 0
      ? { ...baseResult(args.mode), ok: false, failureCode: 'UNSAFE_OUTPUT_BLOCKED' }
      : result;
    writeResultFile(args['result-out'], finalResult);
  }
  process.exit(result.ok ? 0 : 2);
}

main().catch((error) => {
  const safeFailure = error instanceof SafeFailure;
  const code = safeFailure ? error.code : 'UNEXPECTED_UI_ERROR';
  const fallback = { schema: 'werden-desktop-acceptance-ui-v1', surface: 'Desktop', ok: false, failureCode: safeCode(code) };
  if (!safeFailure) {
    fallback.unexpectedErrorPhase = 'INIT';
    fallback.unexpectedErrorKind = getUnexpectedErrorKind(error);
  }
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args['result-out']) writeResultFile(args['result-out'], fallback);
  } catch {
    // nothing more can be persisted safely
  }
  process.exit(2);
});
