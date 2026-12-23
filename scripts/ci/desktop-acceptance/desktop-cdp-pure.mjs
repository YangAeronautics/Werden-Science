// Pure, side-effect-free helpers for Desktop acceptance automation.
// No network, filesystem, process, or logging access.
import zlib from 'node:zlib';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_MAX_DIMENSION = 16384;
const PNG_CHANNELS = Object.freeze({ 0: 1, 2: 3, 4: 2, 6: 4 });

const SAFE_CODE_PATTERN = /^[A-Z0-9_]+$/;
const FORBIDDEN_OUTPUT_PATTERNS = Object.freeze([
  ['LOGIN_TOKEN', /token=/i],
  ['HTTP_URL', /https?:\/\//i],
  ['WS_URL', /wss?:\/\//i],
  ['FILE_URL', /file:\/\//i],
  ['DSH_APP_URL', /dsh-app:\/\//i],
  ['WINDOWS_PATH', /[A-Za-z]:\\/],
  ['POSIX_USER_PATH', /\/(?:Users|home)\//i],
  ['ASAR_PATH', /\.asar/i],
  ['PRIVATE_KEY', /BEGIN [A-Z ]*PRIVATE KEY/],
  ['BEARER', /Bearer\s+[A-Za-z0-9._-]{8,}/],
]);

let crcTable = null;
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decodePng(base64) {
  if (typeof base64 !== 'string' || base64.length === 0) {
    return { decoded: false, status: 'INPUT_INVALID' };
  }
  const text = base64.trim();
  if (text.length === 0) return { decoded: false, status: 'INPUT_INVALID' };
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    return { decoded: false, status: 'BASE64_INVALID' };
  }
  let buf;
  try {
    buf = Buffer.from(text, 'base64');
  } catch {
    return { decoded: false, status: 'BASE64_INVALID' };
  }
  if (buf.length < 8) return { decoded: false, status: 'TRUNCATED' };
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { decoded: false, status: 'SIGNATURE_INVALID' };
  }
  if (buf.length < 33) return { decoded: false, status: 'TRUNCATED' };

  let offset = 8;
  let seenIhdr = false;
  let seenIend = false;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    if (offset + 12 + length > buf.length) return { decoded: false, status: 'TRUNCATED' };
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = buf.readUInt32BE(offset + 8 + length);
    const actualCrc = crc32(buf.subarray(offset + 4, offset + 8 + length));
    if (expectedCrc !== actualCrc) return { decoded: false, status: 'CRC_INVALID' };
    offset += 12 + length;
    if (!seenIhdr) {
      if (type !== 'IHDR' || data.length !== 13) return { decoded: false, status: 'IHDR_INVALID' };
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) return { decoded: false, status: 'UNSUPPORTED_FORMAT' };
      interlace = data[12];
      seenIhdr = true;
      continue;
    }
    if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      seenIend = true;
      break;
    }
  }
  if (!seenIhdr || width < 1 || height < 1 || width > PNG_MAX_DIMENSION || height > PNG_MAX_DIMENSION) {
    return { decoded: false, status: 'IHDR_INVALID' };
  }
  if (bitDepth !== 8 || interlace !== 0) return { decoded: false, status: 'UNSUPPORTED_FORMAT' };
  const bpp = PNG_CHANNELS[colorType];
  if (!bpp) return { decoded: false, status: 'UNSUPPORTED_FORMAT' };
  const stride = width * bpp;
  if (idat.length === 0) return { decoded: false, status: 'IDAT_MISSING' };
  if (!seenIend) return { decoded: false, status: 'MISSING_IEND' };

  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return { decoded: false, status: 'INFLATE_FAILED' };
  }
  if (raw.length < height * (stride + 1)) {
    return { decoded: false, status: 'RAW_LENGTH_INVALID' };
  }

  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  const sampledWidth = Math.ceil(width / 8);
  const samples = new Uint32Array(sampledWidth * height);
  const colors = new Set();
  let minLuma = 255;
  let maxLuma = 0;
  let sampleIndex = 0;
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
        return { decoded: false, status: 'FILTER_INVALID' };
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
      const packed = (r << 16) | (g << 8) | bl;
      samples[sampleIndex++] = packed;
      colors.add(packed);
      const luma = (r * 299 + g * 587 + bl * 114) / 1000;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
    }
    prev.set(cur);
  }

  const nonBlank = colors.size > 1 || maxLuma - minLuma > 2;
  let colorClass;
  if (colors.size <= 1) colorClass = 'SINGLE_COLOR';
  else if (colors.size <= 4) colorClass = 'FEW_COLORS';
  else colorClass = 'MANY_COLORS';
  return { decoded: true, status: 'OK', width, height, samples, nonBlank, colorClass };
}

export function analyzePngBase64(base64) {
  const result = decodePng(base64);
  if (!result.decoded) {
    return { decoded: false, nonBlank: false, status: result.status, colorClass: 'NOT_DECODED' };
  }
  return { decoded: true, nonBlank: result.nonBlank, status: result.status, colorClass: result.colorClass };
}

export function comparePngBase64(base64A, base64B) {
  const first = decodePng(base64A);
  const second = decodePng(base64B);
  if (!first.decoded || !second.decoded) return 'NOT_COMPARABLE';
  if (first.width !== second.width || first.height !== second.height) return 'DIFFERENT';
  if (first.samples.length !== second.samples.length) return 'DIFFERENT';
  for (let i = 0; i < first.samples.length; i++) {
    if (first.samples[i] !== second.samples[i]) return 'DIFFERENT';
  }
  return 'SAME';
}

export function evaluateRenderPhase(phase) {
  if (!phase || typeof phase !== 'object') return 'RENDER_NOT_OBSERVED';
  if (phase.visibility !== 'visible') return 'RENDER_VIEW_HIDDEN';
  if (phase.viewportValid !== true) return 'RENDER_VIEWPORT_INVALID';
  if (phase.hasBody !== true) return 'RENDER_NO_BODY';
  if (phase.hasText !== true) return 'RENDER_NO_TEXT';
  if (phase.hasVisibleStructure !== true) return 'RENDER_NO_VISIBLE_STRUCTURE';
  if (phase.screenshotAttempted !== true) return 'RENDER_SCREENSHOT_NOT_ATTEMPTED';
  if (phase.screenshotCaptured !== true) return 'RENDER_SCREENSHOT_FAILED';
  if (phase.pngDecoded !== true) return 'RENDER_PNG_DECODE_FAILED';
  if (phase.nonBlank !== true) return 'RENDER_MONOCHROME';
  if (phase.paintStable !== true) return 'RENDER_UNSTABLE';
  return null;
}

export function safeCode(value, fallback = 'UI_FAILED') {
  return typeof value === 'string' && SAFE_CODE_PATTERN.test(value) ? value : fallback;
}

export function safeEnum(value, allowed, fallback) {
  if (typeof value !== 'string') return fallback;
  return allowed.has(value) ? value : fallback;
}

export function safeInt(value, fallback = 0, min = 0, max = 1000000) {
  if (!Number.isSafeInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function safeBool(value) {
  return value === true;
}

export function isAbsoluteLocalPath(value, platform = 'win32') {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) return false;
  return platform === 'win32' ? path.win32.isAbsolute(value) : path.posix.isAbsolute(value);
}

export function isExactAppUrl(url) {
  return url === 'dsh-app://app/';
}

export function isExpectedWelcomeFileUrl(url, expectedWelcomePath, platform = 'win32') {
  if (typeof url !== 'string' || !isAbsoluteLocalPath(expectedWelcomePath, platform)) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'file:') return false;
  if (parsed.hostname !== '') return false;
  if (parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') {
    return false;
  }
  let actualPath;
  try {
    actualPath = fileURLToPath(parsed);
  } catch {
    return false;
  }
  const expected = platform === 'win32' ? path.win32.resolve(expectedWelcomePath) : path.posix.resolve(expectedWelcomePath);
  const actual = platform === 'win32' ? path.win32.resolve(actualPath) : path.posix.resolve(actualPath);
  if (platform === 'win32') return actual.toLowerCase() === expected.toLowerCase();
  return actual === expected;
}

export function classifyPageUrls(urls, expectedWelcomePath, platform = 'win32') {
  if (!Array.isArray(urls)) {
    return { valid: false, welcomeCount: 0, appCount: 0, unknownCount: 0 };
  }
  let welcomeCount = 0;
  let appCount = 0;
  let unknownCount = 0;
  for (const url of urls) {
    if (typeof url !== 'string') {
      unknownCount++;
      continue;
    }
    if (isExactAppUrl(url)) {
      appCount++;
    } else if (isExpectedWelcomeFileUrl(url, expectedWelcomePath, platform)) {
      welcomeCount++;
    } else {
      unknownCount++;
    }
  }
  return { valid: true, welcomeCount, appCount, unknownCount };
}

export function evaluateTargetSet(classified) {
  if (!classified || classified.valid !== true) return 'CDP_LIST_INVALID';
  if (classified.unknownCount > 0) return 'UNKNOWN_WINDOW_TARGET';
  if (classified.welcomeCount > 1) return 'AMBIGUOUS_WELCOME_TARGET';
  if (classified.appCount > 1) return 'AMBIGUOUS_APP_TARGET';
  return null;
}

export function evaluateWelcomeOutcome(input) {
  const value = input && typeof input === 'object' ? input : {};
  const targetIssue = evaluateTargetSet(value.classification);
  if (targetIssue) return { ok: false, failureCode: targetIssue };
  const welcomeCount = value.classification.welcomeCount;
  const appCount = value.classification.appCount;
  if (welcomeCount === 1) {
    if (value.skipActionSent !== true) return { ok: false, failureCode: 'WELCOME_SKIP_ACTION_MISSING' };
    if (value.welcomeClosed !== true) return { ok: false, failureCode: 'WELCOME_NOT_CLOSED' };
  } else if (welcomeCount === 0) {
    if (value.mainAlreadyVisible !== true) return { ok: false, failureCode: 'WELCOME_TARGET_MISSING' };
  }
  if (appCount !== 1) return { ok: false, failureCode: 'APP_TARGET_UNAVAILABLE' };
  return { ok: true, failureCode: null };
}

export function evaluateModelCatalog(status, payload, provider, model) {
  const groups = Array.isArray(payload?.groups) ? payload.groups : [];
  const def = payload?.default && typeof payload.default === 'object' ? payload.default : null;
  const routable = Array.isArray(payload?.routableProviders) ? payload.routableProviders : [];
  const result = {
    status: Number.isSafeInteger(status) ? status : 0,
    groupCount: groups.length,
    defaultMatchesFixture: def?.provider === provider && def?.model === model,
    fixtureProviderListed: groups.some((group) => group && group.id === provider),
    routableProviderCount: routable.length,
    fixtureRoutable: routable.includes(provider),
  };
  result.ok = result.status === 200 && result.defaultMatchesFixture && result.fixtureProviderListed && result.fixtureRoutable;
  return result;
}

const REQUIRED_RECEIPT_EVENTS = Object.freeze([
  'adapter-registered', 'custom-preset-saved', 'seeded',
  'reply:werden_dispatch_session',
  'reply:werden_paper_import', 'reply:werden_paper_fetch_fulltext', 'reply:werden_paper_parse',
  'reply:werden_library_search', 'reply:job_output', 'reply:werden_paper_parse_status', 'reply:werden_paper_read',
  'reply:werden_survey_report_write', 'reply:werden_survey_confirm_gap',
  'reply:werden_report_to_supervisor',
]);

export function evaluateFixtureReceiptRows(rows) {
  const safeRows = Array.isArray(rows) ? rows : [];
  let parseErrors = 0;
  const events = [];
  for (const row of safeRows) {
    if (row && typeof row.event === 'string') {
      events.push(row.event);
    } else {
      parseErrors++;
      events.push('PARSE_ERROR');
    }
  }
  const seedErrors = safeRows.filter((row) => row && row.event === 'seed-error');
  const lastSeedError = seedErrors.length > 0 ? seedErrors[seedErrors.length - 1] : null;
  const candidateCode = typeof lastSeedError?.code === 'string' && SAFE_CODE_PATTERN.test(lastSeedError.code) ? lastSeedError.code : '';
  const seedErrorCode = seedErrors.length > 0 ? (candidateCode || 'SEED_FAILED') : 'NONE';
  const adapterRegistered = events.includes('adapter-registered');
  const seeded = events.includes('seeded');
  const errorCount = events.filter((event) => event.startsWith('error:') || event === 'seed-error').length + parseErrors;
  return {
    receiptEventCount: events.length,
    adapterRegistered,
    seeded,
    errorCount,
    seedErrorCode,
    ok: seeded && errorCount === 0,
  };
}

export function evaluateReceiptRows(rows, cfg) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const events = safeRows.map((row) => (row && typeof row.event === 'string' ? row.event : 'PARSE_ERROR'));
  const errors = events.filter((event) => event.startsWith('error:') || event === 'seed-error');
  const confirmGapEvents = events.filter((event) => event === 'reply:werden_survey_confirm_gap').length;
  const missingEvents = REQUIRED_RECEIPT_EVENTS.filter((event) => !events.includes(event));
  const scriptedModelTagged = safeRows.length > 0 && safeRows.every((row) => row && row.provider === cfg.provider && row.model === cfg.model);
  const checks = {
    receiptExists: safeRows.length > 0,
    requiredEventsPresent: missingEvents.length === 0,
    confirmGapTwice: confirmGapEvents >= 2,
    noErrorEvents: errors.length === 0,
    scriptedModelTagged,
  };
  return {
    checks,
    allPass: Object.values(checks).every(Boolean),
    eventCount: events.length,
    parseErrors: events.filter((event) => event === 'PARSE_ERROR').length,
    errorEventCount: errors.length,
    confirmGapEvents,
    missingEvents,
  };
}

export function evaluateScienceChecks(input) {
  const reports = Array.isArray(input?.reports) ? input.reports : [];
  const surveys = Array.isArray(input?.surveys) ? input.surveys : [];
  const shells = Array.isArray(input?.shells) ? input.shells : [];
  const v1Reports = reports.filter((r) => r.version === '1');
  const draftSurveys = surveys.filter((s) => s.version === 'draft');
  const v1Surveys = surveys.filter((s) => s.version === '1');
  const g1 = draftSurveys.flatMap((s) => s.opportunities || []).find((o) => o.id === 'g1');
  const g2 = draftSurveys.flatMap((s) => s.opportunities || []).find((o) => o.id === 'g2');
  const primary = shells.find((s) => s.kind === 'survey');
  const checks = {
    version1ReportPresent: v1Reports.length > 0,
    reportHasAnchorAndQuote: v1Reports.some((r) => Boolean(r.anchor) && r.containsQuote === true),
    surveyDraftPresent: draftSurveys.length > 0,
    surveyVersion1Present: v1Surveys.length > 0,
    g1ConfirmedByResearcher: Boolean(g1 && g1.ownership === 'user_confirmed'),
    g2DeniedUnchanged: Boolean(g2 && g2.ownership === 'ai_suggested'),
    snapshotCurrentVersion1: Boolean(primary && primary.currentVersion === 1),
    citationAuditZeroInVersion1: v1Surveys.some((s) => s.citationAudit && s.citationAudit.unverifiedCiteCount === 0),
  };
  return { checks, allPass: Object.values(checks).every(Boolean) };
}

const FIRST_RUN_ERROR_KINDS = new Set(['NONE', 'WEBGL', 'UNDEFINED', 'NULL', 'FETCH', 'FUNCTION', 'OTHER']);

export function classifyFirstRunError(text) {
  if (typeof text !== 'string' || text.length === 0) return 'OTHER';
  const lower = text.toLowerCase();
  if (lower.includes('webgl')) return 'WEBGL';
  if (lower.includes('undefined')) return 'UNDEFINED';
  if (lower.includes('null')) return 'NULL';
  if (lower.includes('fetch')) return 'FETCH';
  if (lower.includes('function')) return 'FUNCTION';
  return 'OTHER';
}

export function normalizeFirstRunErrorKind(value) {
  return typeof value === 'string' && FIRST_RUN_ERROR_KINDS.has(value) ? value : 'OTHER';
}

const API_PATH_ALLOWLIST = new Set([
  '/werden/api/snapshot',
  '/werden/api/models',
  '/werden/api/intake/overview',
  '/werden/api/first-run',
  '/werden/api/runtime',
  '/werden/api/capabilities',
  '/werden/api/events',
  '/werden/api/workspace',
  '/werden/api/topics',
]);

export function canonicalApiPath(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return null;
  let pathname;
  try {
    pathname = new URL(rawUrl, 'http://127.0.0.1/').pathname;
  } catch {
    return null;
  }
  if (!pathname.startsWith('/werden/api/')) return null;
  const cleaned = pathname.replace(/\/+$/, '');
  if (API_PATH_ALLOWLIST.has(cleaned)) return cleaned;
  if (cleaned === '/werden/api/sessions') return 'SESSIONS_COLLECTION';
  if (/^\/werden\/api\/sessions\/[^/]+\/stream$/.test(cleaned)) return 'SESSIONS_STREAM';
  if (/^\/werden\/api\/sessions\/[^/]+\/(?:events|timeline)$/.test(cleaned)) return 'SESSION_EVENTS';
  if (/^\/werden\/api\/sessions\/[^/]+$/.test(cleaned)) return 'SESSIONS_ITEM';
  if (cleaned === '/werden/api/session/events') return 'SESSION_EVENTS';
  if (/^\/werden\/api\/sessions\/[^/]+\/./.test(cleaned)) return 'SESSIONS_OTHER';
  if (/^\/werden\/api\/intake\/.+/.test(cleaned)) return 'INTAKE_OTHER';
  return 'OTHER_API';
}

export const ACTION_ERROR_KINDS = Object.freeze(['NONE', 'TIMEOUT', 'INTERCEPTED', 'STRICT', 'DETACHED', 'OTHER']);
export const UNEXPECTED_ERROR_KINDS = Object.freeze(['NONE', 'TIMEOUT', 'INTERCEPTED', 'STRICT', 'DETACHED', 'TARGET_CLOSED', 'OTHER']);

export function classifyActionError(name, message) {
  const lower = typeof message === 'string' ? message.toLowerCase() : '';
  const errorName = typeof name === 'string' ? name : '';
  if (lower.includes('strict mode violation')) return 'STRICT';
  if (lower.includes('not attached') || lower.includes('detached') || lower.includes('target closed') || lower.includes('has been closed') || lower.includes('execution context was destroyed')) return 'DETACHED';
  if (lower.includes('intercept')) return 'INTERCEPTED';
  if (errorName === 'TimeoutError' || lower.includes('timeout')) return 'TIMEOUT';
  return 'OTHER';
}

export function classifyUnexpectedError(name, message) {
  const lower = typeof message === 'string' ? message.toLowerCase() : '';
  const errorName = typeof name === 'string' ? name : '';
  if (lower.includes('strict mode violation')) return 'STRICT';
  if (lower.includes('target closed') || lower.includes('page closed') || lower.includes('browser has been closed') || lower.includes('context or browser has been closed')) return 'TARGET_CLOSED';
  if (lower.includes('not attached') || lower.includes('detached') || lower.includes('execution context was destroyed')) return 'DETACHED';
  if (lower.includes('intercept')) return 'INTERCEPTED';
  if (errorName === 'TimeoutError' || lower.includes('timeout')) return 'TIMEOUT';
  return 'OTHER';
}

export function summarizeSampleFrames(frames) {
  const list = Array.isArray(frames) ? frames : [];
  const distinct = new Set();
  let stablePairs = 0;
  let stablePairSample = 0;
  for (let index = 0; index < list.length; index++) {
    const frame = list[index];
    const valid = typeof frame === 'string' && frame.length > 0;
    if (valid) distinct.add(frame);
    if (index > 0) {
      const previous = list[index - 1];
      if (valid && typeof previous === 'string' && previous.length > 0 && previous === frame) {
        stablePairs++;
        if (stablePairSample === 0) stablePairSample = index + 1;
      }
    }
  }
  return {
    samplesTaken: list.length,
    distinctFrameCount: distinct.size,
    stablePairs,
    stablePairSample,
    paintStable: stablePairs > 0,
  };
}

export function summarizeScreenshotModes(modes) {
  const list = Array.isArray(modes) ? modes : [];
  let playwrightStable = 0;
  let cdpFallback = 0;
  for (const mode of list) {
    if (mode === 'PLAYWRIGHT_CARET_HIDDEN_ANIMATIONS_DISABLED') playwrightStable++;
    else if (mode === 'CDP_FALLBACK') cdpFallback++;
  }
  if (cdpFallback > 0) return 'CDP_FALLBACK';
  if (playwrightStable > 0) return 'PLAYWRIGHT_CARET_HIDDEN_ANIMATIONS_DISABLED';
  return 'NONE';
}

export function normalizeReadyState(value) {
  return value === 'interactive' || value === 'complete' ? value : 'loading';
}

export function evaluateAppReady(view) {
  if (!view || typeof view !== 'object') return false;
  return normalizeReadyState(view.readyState) === 'complete' &&
    view.visibility === 'visible' &&
    view.viewportValid === true &&
    view.hasBody === true &&
    view.hasVisibleStructure === true;
}

export function evaluateUninstallChecks(checks) {
  if (!checks || typeof checks !== 'object') return false;
  return Object.keys(checks).length > 0 && Object.values(checks).every((value) => value === true);
}

export function computeScienceDigest(input) {
  const shells = Array.isArray(input?.shells) ? input.shells : [];
  const reports = Array.isArray(input?.reports) ? input.reports : [];
  const surveys = Array.isArray(input?.surveys) ? input.surveys : [];
  const digestInput = {
    shells: shells.slice().sort((a, b) => String(a.id).localeCompare(String(b.id))),
    reports: reports.map((r) => ({ relativePath: r.relativePath, version: r.version, sha256: r.sha256, anchor: r.anchor, containsQuote: r.containsQuote })).sort((a, b) => String(a.relativePath).localeCompare(String(b.relativePath))),
    surveys: surveys.map((s) => ({ relativePath: s.relativePath, version: s.version, sha256: s.sha256, citationAudit: s.citationAudit, opportunities: s.opportunities })).sort((a, b) => String(a.relativePath).localeCompare(String(b.relativePath))),
  };
  return crypto.createHash('sha256').update(JSON.stringify(digestInput)).digest('hex').toUpperCase();
}

export function findForbiddenOutputStrings(value, prefix = '') {
  const hits = [];
  if (typeof value === 'string') {
    for (const [label, pattern] of FORBIDDEN_OUTPUT_PATTERNS) {
      if (pattern.test(value)) hits.push(`${label}:${prefix || '<root>'}`);
    }
    return hits;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      hits.push(...findForbiddenOutputStrings(value[i], `${prefix}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      hits.push(...findForbiddenOutputStrings(child, prefix ? `${prefix}.${key}` : key));
    }
  }
  return hits;
}
