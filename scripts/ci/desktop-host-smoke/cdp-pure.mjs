// Pure, side-effect-free CDP policy, PNG analysis, and outcome helpers.
// No network, filesystem, process, or logging access.
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGINS_NAV_LABELS = Object.freeze(['插件', 'Plugins']);
export const ADD_PLUGIN_LABELS = Object.freeze(['添加插件', 'Add plugin']);
export const PLUGIN_PAGE_TITLE_LABELS = Object.freeze(['插件', 'Plugins']);
export const PLUGIN_PAGE_INTRO_LABELS = Object.freeze([
  '安装、启用和配置插件',
  'Install, enable, and configure plugins',
]);

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_MAX_DIMENSION = 16384;
const PNG_CHANNELS = Object.freeze({ 0: 1, 2: 3, 4: 2, 6: 4 });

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

export function evaluatePluginTransition(input) {
  const value = input && typeof input === 'object' ? input : {};
  if (value.initialPluginsPageOpen === true) {
    return { ok: false, failureCode: 'PLUGINS_PAGE_ALREADY_OPEN' };
  }
  if (value.clickSent !== true) {
    return { ok: false, failureCode: 'PLUGINS_PAGE_NOT_OPENED' };
  }
  if (value.afterDialogPresent === true) {
    return { ok: false, failureCode: 'DIALOG_BLOCKED' };
  }
  if (value.afterPluginsPageOpen !== true) {
    return { ok: false, failureCode: 'PLUGINS_PAGE_NOT_OPENED' };
  }
  if (typeof value.initialRenderFailureCode === 'string' && value.initialRenderFailureCode) {
    return { ok: false, failureCode: value.initialRenderFailureCode };
  }
  if (typeof value.afterRenderFailureCode === 'string' && value.afterRenderFailureCode) {
    return { ok: false, failureCode: value.afterRenderFailureCode };
  }
  if (value.renderComparison === 'NOT_COMPARABLE') {
    return { ok: false, failureCode: 'RENDER_NOT_COMPARABLE' };
  }
  if (value.renderChanged !== true) {
    return { ok: false, failureCode: 'RENDER_UNCHANGED' };
  }
  return { ok: true, failureCode: null };
}

export function isAbsoluteLocalPath(value, platform = 'win32') {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) return false;
  return platform === 'win32' ? path.win32.isAbsolute(value) : path.posix.isAbsolute(value);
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

export function classifyCdpTargets(items, port, expectedWelcomePath, platform = 'win32') {
  if (!Array.isArray(items)) {
    return { valid: false, welcomeTargets: [], appTargets: [], unknownCount: 0 };
  }
  const welcomeTargets = [];
  const appTargets = [];
  let unknownCount = 0;
  for (const item of items) {
    if (!item || item.type !== 'page') continue;
    if (!isOwnLoopbackWsUrl(item.webSocketDebuggerUrl, port)) {
      unknownCount++;
      continue;
    }
    if (isExactAppPageUrl(item.url)) {
      appTargets.push(item);
      continue;
    }
    if (isExpectedWelcomeFileUrl(item.url, expectedWelcomePath, platform)) {
      welcomeTargets.push(item);
      continue;
    }
    unknownCount++;
  }
  return { valid: true, welcomeTargets, appTargets, unknownCount };
}

export function evaluateTargetSet(classified) {
  if (!classified || classified.valid !== true) return 'CDP_LIST_INVALID';
  if (classified.unknownCount > 0) return 'UNKNOWN_WINDOW_TARGET';
  if (classified.welcomeTargets.length > 1) return 'AMBIGUOUS_WELCOME_TARGET';
  if (classified.appTargets.length > 1) return 'AMBIGUOUS_APP_TARGET';
  return null;
}

export function evaluateWelcomeOutcome(input) {
  const value = input && typeof input === 'object' ? input : {};
  const targetIssue = evaluateTargetSet(value.classification);
  if (targetIssue) return { ok: false, failureCode: targetIssue };
  const welcomeCount = value.classification.welcomeTargets.length;
  const appCount = value.classification.appTargets.length;
  if (welcomeCount === 1) {
    if (value.skipActionSent !== true) return { ok: false, failureCode: 'WELCOME_SKIP_ACTION_MISSING' };
    if (value.welcomeClosed !== true) return { ok: false, failureCode: 'WELCOME_NOT_CLOSED' };
  } else if (welcomeCount === 0) {
    if (value.mainAlreadyVisible !== true) return { ok: false, failureCode: 'WELCOME_TARGET_MISSING' };
  }
  if (appCount !== 1) return { ok: false, failureCode: 'APP_TARGET_UNAVAILABLE' };
  return { ok: true, failureCode: null };
}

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
