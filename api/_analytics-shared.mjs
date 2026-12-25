import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export const ANALYTICS_BUCKET = process.env.YNG_ANALYTICS_BUCKET || process.env.YNG_MUSIC_BUCKET || 'yng-music-archive';
export const ANALYTICS_REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';
export const ANALYTICS_PREFIX = (process.env.YNG_ANALYTICS_PREFIX || 'private/analytics').replace(/^\/+|\/+$/g, '');
export const MAX_INGEST_BYTES = 64 * 1024;
export const MAX_DATA_POST_BYTES = 16 * 1024;
const MAX_BATCH_OBJECTS = 2500;
const OBJECT_CACHE_LIMIT = 3000;
const KEY_LIST_TTL_MS = 15000;

const s3 = new S3Client({ region: ANALYTICS_REGION });
const immutableBatchCache = new Map();
const keyListCache = new Map();

export class AnalyticsHttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function getHeader(request, name) {
  if (!request?.headers) return '';
  const lower = name.toLowerCase();
  if (typeof request.headers.get === 'function') {
    return String(request.headers.get(lower) ?? '');
  }
  const raw = request.headers[lower] ?? request.headers[name];
  if (Array.isArray(raw)) return String(raw[0] ?? '');
  return raw == null ? '' : String(raw);
}

export function setSecurityHeaders(response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  response.setHeader('X-Content-Type-Options', 'nosniff');
}

export function sendAnalyticsJson(response, statusCode, data) {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  setSecurityHeaders(response);
  response.end(JSON.stringify(data));
}

export function sendAnalyticsEmpty(response, statusCode = 204) {
  response.statusCode = statusCode;
  setSecurityHeaders(response);
  response.end();
}

export function sendAnalyticsError(response, error, fallback = 'Analytics request failed.') {
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  return sendAnalyticsJson(response, statusCode, { error: error?.message || fallback });
}

function parseBoundedJson(raw, maxBytes) {
  if (!raw || !raw.trim()) {
    throw new AnalyticsHttpError(400, 'Request body is required.');
  }
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    throw new AnalyticsHttpError(413, 'Payload too large.');
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AnalyticsHttpError(400, 'Request body must be a JSON object.');
    }
    return parsed;
  } catch (error) {
    if (error instanceof AnalyticsHttpError) throw error;
    throw new AnalyticsHttpError(400, 'Invalid JSON payload.');
  }
}

export async function readBoundedJsonBody(request, maxBytes) {
  if (typeof request.text === 'function') {
    return parseBoundedJson(await request.text(), maxBytes);
  }
  if (request.body !== undefined) {
    if (typeof request.body === 'string') {
      return parseBoundedJson(request.body, maxBytes);
    }
    if (request.body && typeof request.body === 'object' && typeof request.body.getReader === 'function') {
      // Fall through to stream iteration
    } else if (
      request.body
      && typeof request.body === 'object'
      && !Array.isArray(request.body)
      && !Buffer.isBuffer(request.body)
    ) {
      const serialized = JSON.stringify(request.body);
      if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
        throw new AnalyticsHttpError(413, 'Payload too large.');
      }
      return request.body;
    } else {
      throw new AnalyticsHttpError(400, 'Request body must be a JSON object.');
    }
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new AnalyticsHttpError(413, 'Payload too large.');
    }
    chunks.push(buf);
  }
  return parseBoundedJson(Buffer.concat(chunks).toString('utf8'), maxBytes);
}

export function requireAnalyticsAuth(request) {
  const expected = process.env.YNG_ANALYTICS_KEY || process.env.YNG_MUSIC_UPLOAD_KEY || '';
  if (!expected) {
    return { ok: false, statusCode: 401, message: 'Unauthorized' };
  }

  const authHeader = getHeader(request, 'authorization').trim();
  let provided = '';
  if (/^bearer\s+/i.test(authHeader)) {
    provided = authHeader.replace(/^bearer\s+/i, '').trim();
  }
  if (!provided) {
    provided = getHeader(request, 'x-yng-analytics-key').trim();
  }
  if (!provided) {
    return { ok: false, statusCode: 401, message: 'Unauthorized' };
  }

  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  if (!timingSafeEqual(expectedDigest, providedDigest)) {
    return { ok: false, statusCode: 401, message: 'Unauthorized' };
  }
  return { ok: true };
}

function normalizeHost(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  const stripped = s.replace(/^https?:\/\//, '').split('/')[0];
  return stripped.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
}

function isAllowedHost(hostname) {
  const h = normalizeHost(hostname);
  if (!h) return false;
  if (h === 'yng.sh' || h === 'www.yng.sh' || h === 'localhost' || h === '127.0.0.1' || h === '::1') {
    return true;
  }
  const envHosts = [
    normalizeHost(process.env.VERCEL_URL),
    normalizeHost(process.env.VERCEL_PROJECT_PRODUCTION_URL),
  ].filter(Boolean);
  if (envHosts.includes(h)) return true;
  return /^personal-site(?:-[a-z0-9-]+)?\.vercel\.app$/.test(h);
}

export function validateIngestOrigin(request) {
  const origin = getHeader(request, 'origin').trim();
  if (origin) {
    try {
      return isAllowedHost(new URL(origin).hostname);
    } catch {
      return false;
    }
  }
  const referer = getHeader(request, 'referer').trim();
  if (referer) {
    try {
      return isAllowedHost(new URL(referer).hostname);
    } catch {
      return false;
    }
  }
  const host = getHeader(request, 'x-forwarded-host') || getHeader(request, 'host');
  if (host) return isAllowedHost(host);
  return true;
}

function safeStr(val, max = 120) {
  if (val == null) return '';
  const s = String(val).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function safeDecode(val, max = 120) {
  const raw = safeStr(val, max * 2);
  if (!raw) return '';
  try {
    return safeStr(decodeURIComponent(raw), max);
  } catch {
    return safeStr(raw, max);
  }
}

function safeNum(val, min = -1e9, max = 1e9, decimals = null) {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const clamped = Math.max(min, Math.min(max, n));
  if (decimals === null) return clamped;
  const f = 10 ** decimals;
  return Math.round(clamped * f) / f;
}

function extractClientIp(request) {
  const xff = getHeader(request, 'x-forwarded-for');
  const firstHop = xff ? xff.split(',')[0].trim() : '';
  const raw = firstHop || getHeader(request, 'x-real-ip').trim() || request.socket?.remoteAddress || '';
  return safeStr(raw.replace(/^::ffff:/i, ''), 64) || 'unknown';
}

const BOT_UA_RE = /bot|crawler|spider|slurp|mediapartners|headlesschrome|phantomjs|playwright|puppeteer|selenium|curl\/|wget\/|python-requests|httpx|scrapy|go-http-client|uptimerobot|pingdom|lighthouse|pagespeed|slackbot|twitterbot|facebookexternalhit|linkedinbot|discordbot|whatsapp|telegrambot|bytespider|gptbot|claudebot|anthropic-ai|ccbot|ahrefsbot|semrushbot|mj12bot|dotbot|petalbot|bingpreview|applebot/i;

export function parseUserAgent(uaString) {
  const ua = String(uaString || '');
  if (!ua) return { browser: 'Unknown', os: 'Unknown', device: 'Unknown' };
  if (BOT_UA_RE.test(ua)) {
    return { browser: 'Bot', os: 'Bot', device: 'Bot' };
  }

  let browser = 'Other';
  if (/EdgA?\/|EdgiOS\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\/|FxiOS\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS\/|Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome|Chromium/i.test(ua)) browser = 'Safari';
  else if (/Chromium\//i.test(ua)) browser = 'Chromium';

  let os = 'Other';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let device = 'Desktop';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    device = 'Tablet';
  } else if (/Mobile|iPhone|iPod|Android/i.test(ua)) {
    device = 'Mobile';
  }

  return { browser, os, device };
}

export function classifyBot(serverMeta, env, engagement) {
  let score = 0;
  const reasons = [];
  const ua = serverMeta.ua || env?.ua || '';

  if (!ua) { score += 45; reasons.push('missing_ua'); }
  if (BOT_UA_RE.test(ua)) { score += 85; reasons.push('bot_ua'); }
  if (env?.botSignals?.webdriver) { score += 75; reasons.push('webdriver'); }
  if (env?.botSignals?.phantom) { score += 80; reasons.push('phantom'); }
  if (env?.botSignals?.headlessUa) { score += 80; reasons.push('headless_ua'); }
  if (env?.botSignals?.zeroDim) { score += 35; reasons.push('zero_window_dim'); }
  if (env?.botSignals?.langsEmpty) { score += 25; reasons.push('no_languages'); }
  if (!serverMeta.acceptLang && !/Safari/i.test(ua)) { score += 20; reasons.push('no_accept_lang'); }
  if (env?.gpuRenderer && /SwiftShader|llvmpipe|Mesa OffScreen/i.test(env.gpuRenderer)) {
    score += 30;
    reasons.push('software_gpu');
  }
  if (engagement && engagement.wallMs > 4000 && engagement.pointerEvents === 0 && engagement.maxScrollPx === 0 && engagement.tabCount === 0) {
    score += 10;
    reasons.push('zero_interaction');
  }

  score = Math.min(100, score);
  return {
    score,
    isBot: score >= 50,
    classification: score >= 70 ? 'bot' : score >= 50 ? 'likely_bot' : 'human',
    reasons,
  };
}

export function sanitizeIngestBatch(body, request) {
  const now = Date.now();
  const isoNow = new Date(now).toISOString();
  const ua = safeStr(getHeader(request, 'user-agent'), 320);

  const server = {
    ts: now,
    iso: isoNow,
    ip: extractClientIp(request),
    country: safeStr(getHeader(request, 'x-vercel-ip-country'), 8).toUpperCase(),
    region: safeDecode(getHeader(request, 'x-vercel-ip-country-region'), 48),
    city: safeDecode(getHeader(request, 'x-vercel-ip-city'), 80),
    lat: safeNum(getHeader(request, 'x-vercel-ip-latitude'), -90, 90, 4),
    lng: safeNum(getHeader(request, 'x-vercel-ip-longitude'), -180, 180, 4),
    tz: safeDecode(getHeader(request, 'x-vercel-ip-timezone'), 64),
    asn: safeStr(getHeader(request, 'x-vercel-ip-as-number'), 24),
    ua,
    acceptLang: safeStr(getHeader(request, 'accept-language'), 120),
    chUa: safeStr(getHeader(request, 'sec-ch-ua'), 180),
    chPlatform: safeStr(getHeader(request, 'sec-ch-ua-platform'), 48).replace(/^"|"$/g, ''),
    chMobile: safeStr(getHeader(request, 'sec-ch-ua-mobile'), 8),
    parsedUa: parseUserAgent(ua),
  };

  const pageIn = body.page && typeof body.page === 'object' ? body.page : {};
  const utmIn = pageIn.utm && typeof pageIn.utm === 'object' ? pageIn.utm : {};
  const utm = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref']) {
    if (utmIn[k]) utm[k] = safeStr(utmIn[k], 80);
  }

  const page = {
    path: safeStr(pageIn.path || '/', 180) || '/',
    query: safeStr(pageIn.query, 240),
    hash: safeStr(pageIn.hash, 120),
    title: safeStr(pageIn.title, 120),
    referrer: safeStr(pageIn.referrer, 300),
    referrerHost: safeStr(pageIn.referrerHost, 96),
    utm,
    navType: safeStr(pageIn.navType || 'navigate', 24),
    historyLen: safeNum(pageIn.historyLen, 0, 500, 0) ?? 1,
  };

  const engIn = body.engagement && typeof body.engagement === 'object' ? body.engagement : {};
  const sections = {};
  if (engIn.sections && typeof engIn.sections === 'object') {
    let count = 0;
    for (const [k, v] of Object.entries(engIn.sections)) {
      if (count >= 20) break;
      const key = safeStr(k, 48);
      const ms = safeNum(v, 0, 86400000, 0);
      if (key && ms !== null && ms > 0) {
        sections[key] = ms;
        count += 1;
      }
    }
  }

  const engagement = {
    wallMs: safeNum(engIn.wallMs, 0, 86400000, 0) ?? 0,
    activeMs: safeNum(engIn.activeMs, 0, 86400000, 0) ?? 0,
    maxScrollPct: safeNum(engIn.maxScrollPct, 0, 100, 0) ?? 0,
    maxScrollPx: safeNum(engIn.maxScrollPx, 0, 200000, 0) ?? 0,
    docHeight: safeNum(engIn.docHeight, 0, 200000, 0) ?? 0,
    scrollReversals: safeNum(engIn.scrollReversals, 0, 10000, 0) ?? 0,
    mouseDist: safeNum(engIn.mouseDist, 0, 5000000, 0) ?? 0,
    pointerEvents: safeNum(engIn.pointerEvents, 0, 1000000, 0) ?? 0,
    pointerTypes: Array.isArray(engIn.pointerTypes)
      ? engIn.pointerTypes.slice(0, 5).map((t) => safeStr(t, 16)).filter(Boolean)
      : [],
    tabCount: safeNum(engIn.tabCount, 0, 10000, 0) ?? 0,
    rageClicks: safeNum(engIn.rageClicks, 0, 500, 0) ?? 0,
    sections,
  };

  let env = null;
  if (body.env && typeof body.env === 'object') {
    const e = body.env;
    env = {
      sw: safeNum(e.sw, 0, 16000, 0) ?? 0,
      sh: safeNum(e.sh, 0, 16000, 0) ?? 0,
      aw: safeNum(e.aw, 0, 16000, 0) ?? 0,
      ah: safeNum(e.ah, 0, 16000, 0) ?? 0,
      vw: safeNum(e.vw, 0, 16000, 0) ?? 0,
      vh: safeNum(e.vh, 0, 16000, 0) ?? 0,
      dpr: safeNum(e.dpr, 0.25, 10, 2),
      cd: safeNum(e.cd, 0, 64, 0),
      orient: safeStr(e.orient, 32),
      cores: safeNum(e.cores, 0, 256, 0),
      mem: safeNum(e.mem, 0, 256, 2),
      touch: safeNum(e.touch, 0, 32, 0) ?? 0,
      anyPointer: safeStr(e.anyPointer, 16),
      anyHover: safeStr(e.anyHover, 16),
      gpuVendor: safeStr(e.gpuVendor, 96),
      gpuRenderer: safeStr(e.gpuRenderer, 128),
      maxTex: safeNum(e.maxTex, 0, 65536, 0),
      webgl2: Boolean(e.webgl2),
      ua: safeStr(e.ua, 300),
      uaData: e.uaData && typeof e.uaData === 'object' ? {
        platform: safeStr(e.uaData.platform, 48),
        mobile: Boolean(e.uaData.mobile),
        brands: Array.isArray(e.uaData.brands)
          ? e.uaData.brands.slice(0, 6).map((b) => safeStr(b, 48)).filter(Boolean)
          : [],
      } : null,
      platform: safeStr(e.platform, 48),
      tz: safeStr(e.tz, 64),
      tzOffset: safeNum(e.tzOffset, -840, 840, 0),
      langs: Array.isArray(e.langs) ? e.langs.slice(0, 6).map((l) => safeStr(l, 24)).filter(Boolean) : [],
      scheme: safeStr(e.scheme, 16),
      reducedMotion: Boolean(e.reducedMotion),
      contrast: safeStr(e.contrast, 24),
      gamut: safeStr(e.gamut, 16),
      hdr: safeStr(e.hdr, 16),
      cookies: Boolean(e.cookies),
      dnt: safeStr(e.dnt, 12),
      pdf: typeof e.pdf === 'boolean' ? e.pdf : null,
      net: e.net && typeof e.net === 'object' ? {
        type: safeStr(e.net.type, 16),
        downlink: safeNum(e.net.downlink, 0, 10000, 2),
        rtt: safeNum(e.net.rtt, 0, 60000, 0),
        saveData: Boolean(e.net.saveData),
      } : null,
      battery: e.battery && typeof e.battery === 'object' ? {
        level: safeNum(e.battery.level, 0, 1, 2),
        charging: Boolean(e.battery.charging),
      } : null,
      botSignals: e.botSignals && typeof e.botSignals === 'object' ? {
        webdriver: Boolean(e.botSignals.webdriver),
        plugins: safeNum(e.botSignals.plugins, 0, 200, 0),
        langsEmpty: Boolean(e.botSignals.langsEmpty),
        zeroDim: Boolean(e.botSignals.zeroDim),
        phantom: Boolean(e.botSignals.phantom),
        headlessUa: Boolean(e.botSignals.headlessUa),
      } : null,
    };
  }

  const rumIn = body.rum && typeof body.rum === 'object' ? body.rum : {};
  const fluidIn = rumIn.fluid && typeof rumIn.fluid === 'object' ? rumIn.fluid : null;
  const rum = {
    ttfb: safeNum(rumIn.ttfb, 0, 120000, 0),
    fcp: safeNum(rumIn.fcp, 0, 120000, 0),
    lcp: safeNum(rumIn.lcp, 0, 120000, 0),
    cls: safeNum(rumIn.cls, 0, 50, 4),
    inp: safeNum(rumIn.inp, 0, 60000, 0),
    domInteractive: safeNum(rumIn.domInteractive, 0, 120000, 0),
    domLoad: safeNum(rumIn.domLoad, 0, 120000, 0),
    fluid: fluidIn ? {
      active: Boolean(fluidIn.active),
      paused: Boolean(fluidIn.paused),
      reducedMotion: Boolean(fluidIn.reducedMotion),
      qualityTier: safeStr(fluidIn.qualityTier, 24),
      avgFps: safeNum(fluidIn.avgFps, 0, 240, 1),
      simW: safeNum(fluidIn.simW, 0, 4096, 0),
      simH: safeNum(fluidIn.simH, 0, 4096, 0),
      dyeW: safeNum(fluidIn.dyeW, 0, 8192, 0),
      dyeH: safeNum(fluidIn.dyeH, 0, 8192, 0),
    } : null,
  };

  const events = [];
  if (Array.isArray(body.events)) {
    for (const rawEv of body.events.slice(0, 80)) {
      if (!rawEv || typeof rawEv !== 'object') continue;
      const type = safeStr(rawEv.type, 24);
      if (!['click', 'rage_click', 'copy', 'event', 'error'].includes(type)) continue;
      const ev = {
        type,
        ts: safeNum(rawEv.ts, now - 86400000 * 2, now + 60000, 0) ?? now,
      };
      if (type === 'click' || type === 'rage_click') {
        ev.tag = safeStr(rawEv.tag, 24);
        ev.text = safeStr(rawEv.text, 64);
        ev.href = safeStr(rawEv.href, 180);
        ev.section = safeStr(rawEv.section, 48);
        ev.x = safeNum(rawEv.x, 0, 1, 3);
        ev.y = safeNum(rawEv.y, 0, 1, 3);
        ev.dy = safeNum(rawEv.dy, 0, 1, 3);
        if (type === 'rage_click') ev.count = safeNum(rawEv.count, 1, 50, 0) ?? 3;
      } else if (type === 'copy') {
        ev.text = safeStr(rawEv.text, 120);
        ev.section = safeStr(rawEv.section, 48);
      } else if (type === 'error') {
        ev.message = safeStr(rawEv.message, 160);
        ev.source = safeStr(rawEv.source, 140);
        ev.line = safeNum(rawEv.line, 0, 1000000, 0) ?? 0;
        ev.col = safeNum(rawEv.col, 0, 100000, 0) ?? 0;
      } else if (type === 'event') {
        ev.name = safeStr(rawEv.name, 48);
        ev.data = {};
        if (rawEv.data && typeof rawEv.data === 'object') {
          let kCount = 0;
          for (const [k, v] of Object.entries(rawEv.data)) {
            if (kCount >= 12) break;
            const key = safeStr(k, 32);
            if (!key) continue;
            if (typeof v === 'string') ev.data[key] = safeStr(v, 140);
            else if (typeof v === 'number' && Number.isFinite(v)) ev.data[key] = safeNum(v, -1e9, 1e9, 3);
            else if (typeof v === 'boolean') ev.data[key] = v;
            kCount += 1;
          }
        }
      }
      events.push(ev);
    }
  }

  const bot = classifyBot(server, env, engagement);
  const pvId = safeStr(body.pvId, 32) || randomBytes(8).toString('hex');
  const sessionId = safeStr(body.sessionId, 32) || pvId;
  const visitorId = safeStr(body.visitorId, 32) || sessionId;

  return {
    v: 1,
    kind: body.kind === 'pageview' ? 'pageview' : 'flush',
    pvId,
    sessionId,
    visitorId,
    visitCount: safeNum(body.visitCount, 1, 100000, 0) ?? 1,
    firstSeen: safeStr(body.firstSeen, 40) || isoNow,
    fpHash: safeStr(body.fpHash, 24),
    sentAt: safeNum(body.sentAt, now - 86400000 * 2, now + 60000, 0) ?? now,
    server,
    bot,
    page,
    env,
    engagement,
    rum,
    events,
  };
}

function utcDateKey(ts) {
  return new Date(ts).toISOString().slice(0, 10);
}

export async function storeAnalyticsBatch(batch) {
  const ts = batch.server?.ts || Date.now();
  const day = utcDateKey(ts);
  const rand = randomBytes(4).toString('hex');
  const key = `${ANALYTICS_PREFIX}/events/${day}/${ts}-${rand}.json`;

  await s3.send(new PutObjectCommand({
    Bucket: ANALYTICS_BUCKET,
    Key: key,
    Body: JSON.stringify(batch),
    ContentType: 'application/json; charset=utf-8',
    CacheControl: 'no-store',
  }));

  cacheSetBatch(key, batch);
  keyListCache.clear();
  return key;
}

function cacheSetBatch(key, batch) {
  if (immutableBatchCache.size >= OBJECT_CACHE_LIMIT) {
    const oldestKey = immutableBatchCache.keys().next().value;
    if (oldestKey) immutableBatchCache.delete(oldestKey);
  }
  immutableBatchCache.set(key, batch);
}

async function listKeysForPrefix(prefix, forceFresh = false) {
  const now = Date.now();
  const cached = keyListCache.get(prefix);
  if (!forceFresh && cached && now - cached.at < KEY_LIST_TTL_MS) {
    return cached.keys;
  }

  const keys = [];
  let continuationToken;
  do {
    const res = await s3.send(new ListObjectsV2Command({
      Bucket: ANALYTICS_BUCKET,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));
    for (const item of res.Contents || []) {
      if (item.Key && item.Key.endsWith('.json')) {
        keys.push(item.Key);
      }
    }
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken && keys.length < MAX_BATCH_OBJECTS * 2);

  keyListCache.set(prefix, { at: now, keys });
  return keys;
}

function dateKeysBack(daysCount) {
  const keys = [];
  const now = new Date();
  for (let i = 0; i < daysCount; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    keys.push(d.toISOString().slice(0, 10));
  }
  return keys;
}

export function periodWindowMs(period) {
  if (period === '24h') return 24 * 3600 * 1000;
  if (period === '7d') return 7 * 24 * 3600 * 1000;
  if (period === '30d') return 30 * 24 * 3600 * 1000;
  return null;
}

export async function loadAnalyticsBatches(period = '7d', { forceFresh = false } = {}) {
  const now = Date.now();
  const windowMs = periodWindowMs(period);
  const cutoffTs = windowMs ? now - windowMs : 0;

  let allKeys = [];
  if (period === '24h') {
    const lists = await Promise.all(
      dateKeysBack(2).map((d) => listKeysForPrefix(`${ANALYTICS_PREFIX}/events/${d}/`, forceFresh)),
    );
    allKeys = lists.flat();
  } else if (period === '7d') {
    const lists = await Promise.all(
      dateKeysBack(8).map((d) => listKeysForPrefix(`${ANALYTICS_PREFIX}/events/${d}/`, forceFresh)),
    );
    allKeys = lists.flat();
  } else if (period === '30d') {
    const lists = await Promise.all(
      dateKeysBack(31).map((d) => listKeysForPrefix(`${ANALYTICS_PREFIX}/events/${d}/`, forceFresh)),
    );
    allKeys = lists.flat();
  } else {
    allKeys = await listKeysForPrefix(`${ANALYTICS_PREFIX}/events/`, forceFresh);
  }

  allKeys.sort((a, b) => b.localeCompare(a));
  const truncated = allKeys.length > MAX_BATCH_OBJECTS;
  const selectedKeys = allKeys.slice(0, MAX_BATCH_OBJECTS);

  const batches = [];
  const concurrency = 24;
  for (let i = 0; i < selectedKeys.length; i += concurrency) {
    const slice = selectedKeys.slice(i, i + concurrency);
    const loaded = await Promise.all(slice.map(async (key) => {
      if (immutableBatchCache.has(key)) return immutableBatchCache.get(key);
      try {
        const res = await s3.send(new GetObjectCommand({
          Bucket: ANALYTICS_BUCKET,
          Key: key,
        }));
        const parsed = JSON.parse(await res.Body.transformToString());
        cacheSetBatch(key, parsed);
        return parsed;
      } catch {
        return null;
      }
    }));
    for (const b of loaded) {
      if (!b) continue;
      const ts = b.server?.ts || b.sentAt || 0;
      if (!cutoffTs || ts >= cutoffTs) {
        batches.push(b);
      }
    }
  }

  batches.sort((a, b) => (a.server?.ts || 0) - (b.server?.ts || 0));
  return { batches, truncated, totalKeys: allKeys.length };
}

export async function purgeAnalyticsBefore(beforeDays) {
  const days = Number(beforeDays);
  if (!Number.isInteger(days) || days < 0 || days > 3650) {
    throw new AnalyticsHttpError(400, 'beforeDays must be an integer between 0 and 3650.');
  }

  const cutoffDate = days === 0
    ? '9999-99-99'
    : utcDateKey(Date.now() - days * 86400 * 1000);
  const prefix = `${ANALYTICS_PREFIX}/events/`;
  const allKeys = await listKeysForPrefix(prefix, true);
  const toDelete = allKeys.filter((key) => {
    const match = key.match(/\/events\/(\d{4}-\d{2}-\d{2})\//);
    if (!match) return false;
    return days === 0 || match[1] < cutoffDate;
  });

  let deletedCount = 0;
  for (let i = 0; i < toDelete.length; i += 1000) {
    const chunk = toDelete.slice(i, i + 1000);
    await s3.send(new DeleteObjectsCommand({
      Bucket: ANALYTICS_BUCKET,
      Delete: {
        Objects: chunk.map((Key) => ({ Key })),
        Quiet: true,
      },
    }));
    for (const k of chunk) immutableBatchCache.delete(k);
    deletedCount += chunk.length;
  }

  keyListCache.clear();
  return { deletedCount, cutoffDate: days === 0 ? 'all' : cutoffDate };
}

function mergePageviews(batches) {
  const pvMap = new Map();

  for (const batch of batches) {
    const pvId = batch.pvId || `${batch.sessionId}:${batch.page?.path || '/'}:${batch.server?.ts || 0}`;
    const ts = batch.server?.ts || batch.sentAt || Date.now();
    const wallMs = Number.isFinite(batch.engagement?.wallMs) ? Math.min(batch.engagement.wallMs, 86400000) : 0;
    const estStart = Math.max(ts - 86400000, ts - wallMs);
    const evMinTs = (batch.events || []).reduce(
      (min, ev) => (Number.isFinite(ev?.ts) && ev.ts >= ts - 86400000 ? Math.min(min, ev.ts) : min),
      estStart,
    );
    const batchStartTs = Math.min(estStart, evMinTs);
    let pv = pvMap.get(pvId);
    if (!pv) {
      pv = {
        pvId,
        sessionId: batch.sessionId || pvId,
        visitorId: batch.visitorId || batch.sessionId || pvId,
        visitCount: batch.visitCount || 1,
        firstSeen: batch.firstSeen || batch.server?.iso || '',
        fpHash: batch.fpHash || '',
        startedAt: batchStartTs,
        lastSeenAt: ts,
        server: batch.server || {},
        page: batch.page || { path: '/' },
        env: batch.env || null,
        bot: batch.bot || { score: 0, isBot: false, classification: 'human', reasons: [] },
        engagement: {
          wallMs: 0,
          activeMs: 0,
          maxScrollPct: 0,
          maxScrollPx: 0,
          docHeight: 0,
          scrollReversals: 0,
          mouseDist: 0,
          pointerEvents: 0,
          pointerTypes: new Set(),
          tabCount: 0,
          rageClicks: 0,
          sections: {},
        },
        rum: {
          ttfb: null, fcp: null, lcp: null, cls: null, inp: null,
          domInteractive: null, domLoad: null, fluid: null,
        },
        events: [],
        eventDedup: new Set(),
      };
      pvMap.set(pvId, pv);
    }

    pv.startedAt = Math.min(pv.startedAt, batchStartTs);
    pv.lastSeenAt = Math.max(pv.lastSeenAt, ts);
    if (!pv.fpHash && batch.fpHash) pv.fpHash = batch.fpHash;
    if (batch.visitCount > pv.visitCount) pv.visitCount = batch.visitCount;
    if (batch.env) {
      pv.env = pv.env ? { ...pv.env, ...batch.env, battery: batch.env.battery || pv.env.battery } : batch.env;
    }
    if (batch.bot && batch.bot.score > (pv.bot?.score || 0)) {
      pv.bot = batch.bot;
    }

    const eng = batch.engagement || {};
    pv.engagement.wallMs = Math.max(pv.engagement.wallMs, eng.wallMs || 0);
    pv.engagement.activeMs = Math.max(pv.engagement.activeMs, eng.activeMs || 0);
    pv.engagement.maxScrollPct = Math.max(pv.engagement.maxScrollPct, eng.maxScrollPct || 0);
    pv.engagement.maxScrollPx = Math.max(pv.engagement.maxScrollPx, eng.maxScrollPx || 0);
    pv.engagement.docHeight = Math.max(pv.engagement.docHeight, eng.docHeight || 0);
    pv.engagement.scrollReversals = Math.max(pv.engagement.scrollReversals, eng.scrollReversals || 0);
    pv.engagement.mouseDist = Math.max(pv.engagement.mouseDist, eng.mouseDist || 0);
    pv.engagement.pointerEvents = Math.max(pv.engagement.pointerEvents, eng.pointerEvents || 0);
    pv.engagement.tabCount = Math.max(pv.engagement.tabCount, eng.tabCount || 0);
    pv.engagement.rageClicks = Math.max(pv.engagement.rageClicks, eng.rageClicks || 0);
    for (const pt of eng.pointerTypes || []) pv.engagement.pointerTypes.add(pt);
    for (const [sec, ms] of Object.entries(eng.sections || {})) {
      pv.engagement.sections[sec] = Math.max(pv.engagement.sections[sec] || 0, ms);
    }

    const rum = batch.rum || {};
    for (const k of ['ttfb', 'fcp', 'domInteractive', 'domLoad']) {
      if (rum[k] !== null && rum[k] !== undefined) pv.rum[k] = rum[k];
    }
    for (const k of ['lcp', 'cls', 'inp']) {
      if (rum[k] !== null && rum[k] !== undefined) {
        pv.rum[k] = pv.rum[k] === null ? rum[k] : Math.max(pv.rum[k], rum[k]);
      }
    }
    if (rum.fluid) pv.rum.fluid = rum.fluid;

    for (const ev of batch.events || []) {
      const dedupKey = `${ev.ts}|${ev.type}|${ev.name || ''}|${ev.tag || ''}|${ev.x || ''}|${ev.y || ''}|${ev.text || ev.message || ''}`;
      if (!pv.eventDedup.has(dedupKey)) {
        pv.eventDedup.add(dedupKey);
        pv.events.push({ ...ev, path: pv.page.path });
      }
    }
  }

  return Array.from(pvMap.values()).map((pv) => {
    const { eventDedup, ...clean } = pv;
    clean.engagement.pointerTypes = Array.from(pv.engagement.pointerTypes);
    clean.events.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    return clean;
  });
}

function buildSessions(pageviews) {
  const sessionMap = new Map();

  for (const pv of pageviews) {
    let sess = sessionMap.get(pv.sessionId);
    if (!sess) {
      sess = {
        sessionId: pv.sessionId,
        visitorId: pv.visitorId,
        fpHash: pv.fpHash || '',
        visitCount: pv.visitCount || 1,
        firstSeen: pv.firstSeen,
        startedAt: pv.startedAt,
        lastSeenAt: pv.lastSeenAt,
        server: pv.server,
        env: pv.env,
        bot: pv.bot,
        pageviews: [],
      };
      sessionMap.set(pv.sessionId, sess);
    }
    sess.startedAt = Math.min(sess.startedAt, pv.startedAt);
    sess.lastSeenAt = Math.max(sess.lastSeenAt, pv.lastSeenAt);
    if (!sess.fpHash && pv.fpHash) sess.fpHash = pv.fpHash;
    if (!sess.env && pv.env) sess.env = pv.env;
    if (pv.visitCount > sess.visitCount) sess.visitCount = pv.visitCount;
    if (pv.bot && pv.bot.score > (sess.bot?.score || 0)) sess.bot = pv.bot;
    sess.pageviews.push(pv);
  }

  const sessions = [];
  for (const sess of sessionMap.values()) {
    sess.pageviews.sort((a, b) => a.startedAt - b.startedAt);
    const firstPv = sess.pageviews[0];
    const lastPv = sess.pageviews[sess.pageviews.length - 1];
    const env = sess.env || {};
    const srv = sess.server || {};
    const parsedUa = srv.parsedUa || parseUserAgent(srv.ua || env.ua || '');

    let activeMs = 0;
    let wallMs = 0;
    let maxScrollPct = 0;
    let scrollReversals = 0;
    let mouseDist = 0;
    let pointerEvents = 0;
    let tabCount = 0;
    let rageClicks = 0;
    let errorCount = 0;
    let copyCount = 0;
    let audioPlays = 0;
    let photoViews = 0;
    let musicSearches = 0;
    let eventCount = 0;
    const sections = {};
    const allEvents = [];

    for (const pv of sess.pageviews) {
      activeMs += pv.engagement.activeMs || 0;
      wallMs += pv.engagement.wallMs || 0;
      maxScrollPct = Math.max(maxScrollPct, pv.engagement.maxScrollPct || 0);
      scrollReversals += pv.engagement.scrollReversals || 0;
      mouseDist += pv.engagement.mouseDist || 0;
      pointerEvents += pv.engagement.pointerEvents || 0;
      tabCount += pv.engagement.tabCount || 0;
      rageClicks += pv.engagement.rageClicks || 0;
      for (const [sec, ms] of Object.entries(pv.engagement.sections || {})) {
        sections[sec] = (sections[sec] || 0) + ms;
      }
      for (const ev of pv.events) {
        allEvents.push(ev);
        eventCount += 1;
        if (ev.type === 'error') errorCount += 1;
        else if (ev.type === 'copy') copyCount += 1;
        else if (ev.type === 'event') {
          if (ev.name === 'music_play' || ev.name === 'production_play') audioPlays += 1;
          else if (ev.name === 'montana_open') photoViews += 1;
          else if (ev.name === 'music_search') musicSearches += 1;
        }
      }
    }

    const bestFluid = sess.pageviews.map((p) => p.rum.fluid).filter(Boolean).pop() || null;
    const lcpVals = sess.pageviews.map((p) => p.rum.lcp).filter((v) => Number.isFinite(v));
    const fcpVals = sess.pageviews.map((p) => p.rum.fcp).filter((v) => Number.isFinite(v));
    const ttfbVals = sess.pageviews.map((p) => p.rum.ttfb).filter((v) => Number.isFinite(v));
    const isBounce = sess.pageviews.length === 1 && activeMs < 10000 && eventCount === 0 && maxScrollPct < 25;

    sessions.push({
      sessionId: sess.sessionId,
      visitorId: sess.visitorId,
      fpHash: sess.fpHash,
      visitCount: sess.visitCount,
      isReturning: sess.visitCount > 1,
      firstSeen: sess.firstSeen,
      startedAt: sess.startedAt,
      lastSeenAt: sess.lastSeenAt,
      activeMs,
      wallMs,
      pageviewCount: sess.pageviews.length,
      paths: sess.pageviews.map((p) => p.page.path),
      entryPath: firstPv.page.path,
      exitPath: lastPv.page.path,
      referrer: firstPv.page.referrer || '',
      referrerHost: firstPv.page.referrerHost || 'Direct',
      utm: firstPv.page.utm || {},
      ip: srv.ip || 'unknown',
      geo: {
        city: srv.city || '',
        region: srv.region || '',
        country: srv.country || '',
        lat: srv.lat ?? null,
        lng: srv.lng ?? null,
        tz: srv.tz || env.tz || '',
        asn: srv.asn || '',
      },
      browser: parsedUa.browser,
      os: env.uaData?.platform || parsedUa.os,
      device: parsedUa.device,
      gpuRenderer: env.gpuRenderer || '',
      gpuVendor: env.gpuVendor || '',
      screen: env.sw && env.sh ? `${env.sw}x${env.sh}` : '',
      viewport: env.vw && env.vh ? `${env.vw}x${env.vh}` : '',
      dpr: env.dpr ?? null,
      cores: env.cores ?? null,
      mem: env.mem ?? null,
      network: env.net || null,
      scheme: env.scheme || '',
      reducedMotion: Boolean(env.reducedMotion),
      gamut: env.gamut || '',
      hdr: env.hdr || '',
      maxScrollPct,
      scrollReversals,
      mouseDist,
      pointerEvents,
      tabCount,
      rageClicks,
      eventCount,
      errorCount,
      copyCount,
      audioPlays,
      photoViews,
      musicSearches,
      isBounce,
      sections,
      rum: {
        ttfb: ttfbVals.length ? Math.round(ttfbVals[0]) : null,
        fcp: fcpVals.length ? Math.round(fcpVals[0]) : null,
        lcp: lcpVals.length ? Math.round(Math.max(...lcpVals)) : null,
        fluidFps: bestFluid?.avgFps ?? null,
        fluidTier: bestFluid?.qualityTier || '',
      },
      bot: sess.bot || { score: 0, isBot: false, classification: 'human', reasons: [] },
      _pageviews: sess.pageviews,
      _events: allEvents,
    });
  }

  sessions.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  return sessions;
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function topCount(map, limit = 15, total = 1) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, limit)
    .map(([label, count]) => ({
      label,
      count,
      pct: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
    }));
}

function buildTimeseries(sessions, period) {
  const now = Date.now();
  const buckets = [];
  if (period === '24h') {
    const startHour = Math.floor((now - 23 * 3600 * 1000) / 3600000) * 3600000;
    for (let i = 0; i < 24; i++) {
      const ts = startHour + i * 3600000;
      const d = new Date(ts);
      buckets.push({
        ts,
        endTs: ts + 3600000,
        label: `${String(d.getUTCHours()).padStart(2, '0')}:00`,
        sessions: 0,
        pageviews: 0,
        visitors: new Set(),
        bots: 0,
      });
    }
  } else {
    const days = period === '7d' ? 7 : period === '30d' ? 30 : 30;
    const todayUtc = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
    const startDay = todayUtc - (days - 1) * 86400000;
    for (let i = 0; i < days; i++) {
      const ts = startDay + i * 86400000;
      buckets.push({
        ts,
        endTs: ts + 86400000,
        label: new Date(ts).toISOString().slice(5, 10),
        sessions: 0,
        pageviews: 0,
        visitors: new Set(),
        bots: 0,
      });
    }
  }

  for (const s of sessions) {
    for (const b of buckets) {
      if (s.startedAt >= b.ts && s.startedAt < b.endTs) {
        b.sessions += 1;
        b.pageviews += s.pageviewCount;
        b.visitors.add(s.visitorId);
        if (s.bot.isBot) b.bots += 1;
        break;
      }
    }
  }

  return buckets.map((b) => ({
    ts: b.ts,
    label: b.label,
    sessions: b.sessions,
    pageviews: b.pageviews,
    visitors: b.visitors.size,
    bots: b.bots,
  }));
}

export function aggregateAnalytics(batches, { period = '7d', bots = 'all', truncated = false } = {}) {
  const allPageviews = mergePageviews(batches);
  const allSessions = buildSessions(allPageviews);

  const totalSessionsUnfiltered = allSessions.length;
  const totalBotSessions = allSessions.filter((s) => s.bot.isBot).length;
  const totalHumanSessions = totalSessionsUnfiltered - totalBotSessions;

  const sessions = bots === 'humans'
    ? allSessions.filter((s) => !s.bot.isBot)
    : bots === 'bots'
      ? allSessions.filter((s) => s.bot.isBot)
      : allSessions;

  const pageviews = sessions.flatMap((s) => s._pageviews);
  const now = Date.now();

  const visitorIds = new Set(sessions.map((s) => s.visitorId));
  const fpHashes = new Set(sessions.map((s) => s.fpHash).filter(Boolean));
  const returningSessions = sessions.filter((s) => s.isReturning).length;
  const activeDwells = sessions.map((s) => s.activeMs);
  const avgActiveMs = sessions.length
    ? Math.round(activeDwells.reduce((a, b) => a + b, 0) / sessions.length)
    : 0;
  const medianActiveMs = percentile(activeDwells, 50) ?? 0;
  const bounceCount = sessions.filter((s) => s.isBounce).length;
  const avgScrollPct = sessions.length
    ? Math.round(sessions.reduce((a, s) => a + s.maxScrollPct, 0) / sessions.length)
    : 0;
  const audioPlays = sessions.reduce((a, s) => a + s.audioPlays, 0);
  const photoViews = sessions.reduce((a, s) => a + s.photoViews, 0);
  const liveActive5m = sessions.filter((s) => now - s.lastSeenAt <= 5 * 60 * 1000).length;
  const totalErrors = sessions.reduce((a, s) => a + s.errorCount, 0);
  const totalRageClicks = sessions.reduce((a, s) => a + s.rageClicks, 0);

  // 7x24 activity matrix (UTC day-of-week x hour)
  const heatmap7x24 = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const s of sessions) {
    const d = new Date(s.startedAt);
    heatmap7x24[d.getUTCDay()][d.getUTCHours()] += 1;
  }

  // Geo clusters + tables
  const clusterMap = new Map();
  const countryMap = new Map();
  const cityMap = new Map();
  const asnMap = new Map();

  for (const s of sessions) {
    const country = s.geo.country || 'Unknown';
    const cityLabel = s.geo.city ? `${s.geo.city}${s.geo.region ? `, ${s.geo.region}` : ''}` : country;
    countryMap.set(country, (countryMap.get(country) || 0) + 1);
    if (s.geo.city) cityMap.set(`${cityLabel} (${country})`, (cityMap.get(`${cityLabel} (${country})`) || 0) + 1);
    if (s.geo.asn) asnMap.set(`AS${s.geo.asn}`, (asnMap.get(`AS${s.geo.asn}`) || 0) + 1);

    if (Number.isFinite(s.geo.lat) && Number.isFinite(s.geo.lng)) {
      const cKey = `${s.geo.lat.toFixed(1)},${s.geo.lng.toFixed(1)},${s.geo.city},${country}`;
      let c = clusterMap.get(cKey);
      if (!c) {
        c = {
          lat: s.geo.lat,
          lng: s.geo.lng,
          city: s.geo.city || country,
          region: s.geo.region || '',
          country,
          sessions: 0,
          visitors: new Set(),
          ips: new Set(),
          asns: new Set(),
          lastSeenAt: 0,
        };
        clusterMap.set(cKey, c);
      }
      c.sessions += 1;
      c.visitors.add(s.visitorId);
      if (s.ip && s.ip !== 'unknown') c.ips.add(s.ip);
      if (s.geo.asn) c.asns.add(`AS${s.geo.asn}`);
      c.lastSeenAt = Math.max(c.lastSeenAt, s.lastSeenAt);
    }
  }

  const clusters = Array.from(clusterMap.values())
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 120)
    .map((c) => ({
      lat: c.lat,
      lng: c.lng,
      city: c.city,
      region: c.region,
      country: c.country,
      sessions: c.sessions,
      visitors: c.visitors.size,
      ips: Array.from(c.ips).slice(0, 8),
      asns: Array.from(c.asns).slice(0, 5),
      lastSeenAt: c.lastSeenAt,
    }));

  // Pages
  const pageStats = new Map();
  for (const pv of pageviews) {
    const p = pv.page.path || '/';
    let st = pageStats.get(p);
    if (!st) {
      st = { path: p, views: 0, visitors: new Set(), activeSum: 0, scrollSum: 0, bounces: 0 };
      pageStats.set(p, st);
    }
    st.views += 1;
    st.visitors.add(pv.visitorId);
    st.activeSum += pv.engagement.activeMs || 0;
    st.scrollSum += pv.engagement.maxScrollPct || 0;
    if ((pv.engagement.activeMs || 0) < 10000 && pv.events.length === 0 && (pv.engagement.maxScrollPct || 0) < 25) {
      st.bounces += 1;
    }
  }
  const pages = Array.from(pageStats.values())
    .sort((a, b) => b.views - a.views)
    .slice(0, 25)
    .map((st) => ({
      path: st.path,
      views: st.views,
      uniqueVisitors: st.visitors.size,
      avgActiveMs: Math.round(st.activeSum / st.views),
      avgScrollPct: Math.round(st.scrollSum / st.views),
      bouncePct: Math.round((st.bounces / st.views) * 100),
    }));

  // Referrers & UTMs
  const refMap = new Map();
  const utmMap = new Map();
  for (const s of sessions) {
    refMap.set(s.referrerHost || 'Direct', (refMap.get(s.referrerHost || 'Direct') || 0) + 1);
    const u = s.utm || {};
    if (u.utm_source || u.utm_campaign || u.ref) {
      const label = [u.utm_source || u.ref, u.utm_medium, u.utm_campaign].filter(Boolean).join(' / ');
      utmMap.set(label, (utmMap.get(label) || 0) + 1);
    }
  }

  // Section dwell
  const secMap = new Map();
  for (const s of sessions) {
    for (const [sec, ms] of Object.entries(s.sections || {})) {
      let cur = secMap.get(sec);
      if (!cur) {
        cur = { section: sec, sessions: 0, totalMs: 0 };
        secMap.set(sec, cur);
      }
      cur.sessions += 1;
      cur.totalMs += ms;
    }
  }
  const sectionOrder = ['about', 'work', 'music', 'books', 'music-list', 'gallery', 'main'];
  const sectionDwell = Array.from(secMap.values())
    .sort((a, b) => {
      const ia = sectionOrder.indexOf(a.section);
      const ib = sectionOrder.indexOf(b.section);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return b.totalMs - a.totalMs;
    })
    .map((s) => ({
      section: s.section,
      sessions: s.sessions,
      avgMs: Math.round(s.totalMs / s.sessions),
      totalMs: s.totalMs,
      pctSessions: sessions.length ? Math.round((s.sessions / sessions.length) * 100) : 0,
    }));

  // Click heatmap, top links, content events, copied snippets, errors
  const clickHeatmap = {};
  const linkMap = new Map();
  const musicPlayMap = new Map();
  const musicSearchMap = new Map();
  const musicFavMap = new Map();
  const prodMap = new Map();
  const pianoMap = new Map();
  const montanaMap = new Map();
  const copiedSnippets = [];
  const errors = [];
  let fluidToggles = 0;

  for (const s of sessions) {
    for (const ev of s._events) {
      if (ev.type === 'click' || ev.type === 'rage_click') {
        const p = ev.path || '/';
        if (!clickHeatmap[p]) clickHeatmap[p] = [];
        if (clickHeatmap[p].length < 400 && ev.x !== null && ev.y !== null) {
          clickHeatmap[p].push({
            x: ev.x,
            y: ev.y,
            dy: ev.dy ?? ev.y,
            tag: ev.tag || '',
            text: ev.text || '',
            href: ev.href || '',
            section: ev.section || '',
            rage: ev.type === 'rage_click',
          });
        }
        const linkKey = ev.href || `${ev.tag}:${ev.text || ev.section || 'unlabeled'}`;
        let item = linkMap.get(linkKey);
        if (!item) {
          item = { label: ev.text || ev.href || `<${ev.tag}>`, href: ev.href || '', tag: ev.tag || '', clicks: 0, rageClicks: 0 };
          linkMap.set(linkKey, item);
        }
        item.clicks += 1;
        if (ev.type === 'rage_click') item.rageClicks += 1;
      } else if (ev.type === 'copy' && ev.text) {
        copiedSnippets.push({
          text: ev.text,
          path: ev.path || '/',
          section: ev.section || '',
          ts: ev.ts,
          ip: s.ip,
          city: s.geo.city,
          country: s.geo.country,
          sessionId: s.sessionId,
        });
      } else if (ev.type === 'error') {
        errors.push({
          message: ev.message || 'Error',
          source: ev.source || '',
          line: ev.line || 0,
          path: ev.path || '/',
          browser: s.browser,
          os: s.os,
          ts: ev.ts,
          sessionId: s.sessionId,
        });
      } else if (ev.type === 'event') {
        const d = ev.data || {};
        if (ev.name === 'music_play') {
          const k = d.title || d.id || 'Untitled';
          musicPlayMap.set(k, (musicPlayMap.get(k) || 0) + 1);
        } else if (ev.name === 'music_search' && d.query) {
          const q = String(d.query).toLowerCase();
          const cur = musicSearchMap.get(q) || { query: q, count: 0, resultsSum: 0 };
          cur.count += 1;
          cur.resultsSum += Number(d.results) || 0;
          musicSearchMap.set(q, cur);
        } else if (ev.name === 'music_favorite') {
          const k = d.title || d.id || 'Untitled';
          musicFavMap.set(k, (musicFavMap.get(k) || 0) + (d.active === false ? 0 : 1));
        } else if (ev.name === 'production_play') {
          const k = d.title || 'Production';
          prodMap.set(k, (prodMap.get(k) || 0) + 1);
        } else if (ev.name === 'piano_click') {
          const k = d.title || 'Piano';
          pianoMap.set(k, (pianoMap.get(k) || 0) + 1);
        } else if (ev.name === 'montana_open' || ev.name === 'montana_dwell') {
          const key = d.file || (Number.isFinite(d.index) ? `photo-${d.index}` : (d.caption || 'Photo'));
          const cur = montanaMap.get(key) || {
            label: d.caption || d.file || `Photo ${d.index ?? ''}`,
            file: d.file || '',
            opens: 0,
            dwellMs: 0,
            dwellCount: 0,
          };
          if (d.caption) cur.label = d.caption;
          if (d.file && !cur.file) cur.file = d.file;
          if (ev.name === 'montana_open') cur.opens += 1;
          if (ev.name === 'montana_dwell' && Number.isFinite(d.ms)) {
            cur.dwellMs += d.ms;
            cur.dwellCount += 1;
          }
          montanaMap.set(key, cur);
        } else if (ev.name === 'fluid_toggle') {
          fluidToggles += 1;
        }
      }
    }
  }

  // Tech & hardware
  const gpuMap = new Map();
  const browserMap = new Map();
  const osMap = new Map();
  const deviceMap = new Map();
  const viewportMap = new Map();
  const netMap = new Map();
  const rttVals = [];
  const downlinkVals = [];
  let darkCount = 0;
  let reducedMotionCount = 0;
  let p3Count = 0;
  let hdrCount = 0;

  for (const s of sessions) {
    if (s.gpuRenderer) gpuMap.set(s.gpuRenderer, (gpuMap.get(s.gpuRenderer) || 0) + 1);
    browserMap.set(s.browser || 'Unknown', (browserMap.get(s.browser || 'Unknown') || 0) + 1);
    osMap.set(s.os || 'Unknown', (osMap.get(s.os || 'Unknown') || 0) + 1);
    deviceMap.set(s.device || 'Unknown', (deviceMap.get(s.device || 'Unknown') || 0) + 1);
    if (s.viewport) viewportMap.set(s.viewport, (viewportMap.get(s.viewport) || 0) + 1);
    if (s.network?.type) netMap.set(s.network.type, (netMap.get(s.network.type) || 0) + 1);
    if (Number.isFinite(s.network?.rtt)) rttVals.push(s.network.rtt);
    if (Number.isFinite(s.network?.downlink)) downlinkVals.push(s.network.downlink);
    if (s.scheme === 'dark') darkCount += 1;
    if (s.reducedMotion) reducedMotionCount += 1;
    if (s.gamut === 'p3' || s.gamut === 'rec2020') p3Count += 1;
    if (s.hdr === 'high') hdrCount += 1;
  }

  // RUM & WebGL fluid metrics
  const ttfb = [];
  const fcp = [];
  const lcp = [];
  const cls = [];
  const inp = [];
  const domLoad = [];
  const fluidFps = [];
  const fluidTierMap = new Map();
  let fluidActive = 0;
  let fluidReported = 0;

  for (const pv of pageviews) {
    if (Number.isFinite(pv.rum.ttfb)) ttfb.push(pv.rum.ttfb);
    if (Number.isFinite(pv.rum.fcp)) fcp.push(pv.rum.fcp);
    if (Number.isFinite(pv.rum.lcp)) lcp.push(pv.rum.lcp);
    if (Number.isFinite(pv.rum.cls)) cls.push(pv.rum.cls);
    if (Number.isFinite(pv.rum.inp)) inp.push(pv.rum.inp);
    if (Number.isFinite(pv.rum.domLoad)) domLoad.push(pv.rum.domLoad);
    if (pv.rum.fluid) {
      fluidReported += 1;
      if (pv.rum.fluid.active) fluidActive += 1;
      if (Number.isFinite(pv.rum.fluid.avgFps)) fluidFps.push(pv.rum.fluid.avgFps);
      const tier = pv.rum.fluid.paused ? 'paused' : (pv.rum.fluid.qualityTier || 'unknown');
      fluidTierMap.set(tier, (fluidTierMap.get(tier) || 0) + 1);
    }
  }

  const metricSummary = (arr, decimals = 0) => {
    const fmt = (v) => (v === null ? null : (decimals ? Number(v.toFixed(decimals)) : Math.round(v)));
    return { p50: fmt(percentile(arr, 50)), p75: fmt(percentile(arr, 75)), n: arr.length };
  };

  return {
    meta: {
      period,
      bots,
      generatedAt: new Date(now).toISOString(),
      batchCount: batches.length,
      truncated,
      counts: {
        all: totalSessionsUnfiltered,
        humans: totalHumanSessions,
        bots: totalBotSessions,
      },
    },
    kpis: {
      uniqueVisitors: visitorIds.size,
      uniqueFingerprints: fpHashes.size,
      returningPct: sessions.length ? Math.round((returningSessions / sessions.length) * 1000) / 10 : 0,
      sessions: sessions.length,
      pageviews: pageviews.length,
      avgActiveMs,
      medianActiveMs,
      bounceRatePct: sessions.length ? Math.round((bounceCount / sessions.length) * 1000) / 10 : 0,
      avgScrollPct,
      audioPlays,
      photoViews,
      liveActive5m,
      botSessions: totalBotSessions,
      botPct: totalSessionsUnfiltered ? Math.round((totalBotSessions / totalSessionsUnfiltered) * 1000) / 10 : 0,
      totalErrors,
      totalRageClicks,
    },
    timeseries: buildTimeseries(sessions, period),
    heatmap7x24,
    geo: {
      clusters,
      countries: topCount(countryMap, 20, sessions.length),
      cities: topCount(cityMap, 20, sessions.length),
      asns: topCount(asnMap, 15, sessions.length),
    },
    pages,
    referrers: topCount(refMap, 15, sessions.length),
    utms: topCount(utmMap, 15, sessions.length),
    sectionDwell,
    clickHeatmap,
    topLinks: Array.from(linkMap.values()).sort((a, b) => b.clicks - a.clicks).slice(0, 20),
    content: {
      musicTracks: topCount(musicPlayMap, 20, Math.max(1, audioPlays)),
      musicSearches: Array.from(musicSearchMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 20)
        .map((q) => ({ query: q.query, count: q.count, avgResults: Math.round(q.resultsSum / q.count) })),
      musicFavorites: topCount(musicFavMap, 15, Math.max(1, sessions.length)),
      productions: topCount(prodMap, 15, Math.max(1, audioPlays)),
      pianoClicks: topCount(pianoMap, 15, Math.max(1, sessions.length)),
      montanaPhotos: Array.from(montanaMap.values())
        .sort((a, b) => b.opens - a.opens)
        .slice(0, 18)
        .map((m) => ({
          label: m.label,
          file: m.file,
          opens: m.opens,
          avgDwellMs: m.dwellCount ? Math.round(m.dwellMs / m.dwellCount) : 0,
        })),
      copiedSnippets: copiedSnippets.sort((a, b) => b.ts - a.ts).slice(0, 40),
      fluidToggles,
    },
    tech: {
      gpus: topCount(gpuMap, 15, sessions.length),
      browsers: topCount(browserMap, 12, sessions.length),
      oses: topCount(osMap, 12, sessions.length),
      devices: topCount(deviceMap, 8, sessions.length),
      viewports: topCount(viewportMap, 12, sessions.length),
      networks: topCount(netMap, 8, sessions.length),
      medianRtt: percentile(rttVals, 50),
      medianDownlink: percentile(downlinkVals, 50),
      preferences: {
        darkPct: sessions.length ? Math.round((darkCount / sessions.length) * 100) : 0,
        reducedMotionPct: sessions.length ? Math.round((reducedMotionCount / sessions.length) * 100) : 0,
        p3Pct: sessions.length ? Math.round((p3Count / sessions.length) * 100) : 0,
        hdrPct: sessions.length ? Math.round((hdrCount / sessions.length) * 100) : 0,
      },
    },
    rum: {
      ttfb: metricSummary(ttfb, 0),
      fcp: metricSummary(fcp, 0),
      lcp: metricSummary(lcp, 0),
      cls: metricSummary(cls, 3),
      inp: metricSummary(inp, 0),
      domLoad: metricSummary(domLoad, 0),
      fluid: {
        reported: fluidReported,
        activePct: fluidReported ? Math.round((fluidActive / fluidReported) * 100) : 0,
        avgFps: fluidFps.length ? Math.round((fluidFps.reduce((a, b) => a + b, 0) / fluidFps.length) * 10) / 10 : null,
        p25Fps: percentile(fluidFps, 25),
        tiers: topCount(fluidTierMap, 8, Math.max(1, fluidReported)),
      },
      errors: errors.sort((a, b) => b.ts - a.ts).slice(0, 30),
    },
    sessions: sessions.slice(0, 150).map(({ _pageviews, _events, ...summary }) => summary),
  };
}

export function buildSessionDossier(batches, sessionId) {
  const allPageviews = mergePageviews(batches);
  const allSessions = buildSessions(allPageviews);
  const target = allSessions.find((s) => s.sessionId === sessionId);
  if (!target) return null;

  const relatedSessions = allSessions
    .filter((s) => s.sessionId !== sessionId && (
      s.visitorId === target.visitorId
      || (target.fpHash && s.fpHash === target.fpHash)
    ))
    .slice(0, 15)
    .map((s) => ({
      sessionId: s.sessionId,
      startedAt: s.startedAt,
      entryPath: s.entryPath,
      activeMs: s.activeMs,
      ip: s.ip,
      city: s.geo.city,
      country: s.geo.country,
      matchedBy: s.visitorId === target.visitorId ? 'visitorId' : 'fpHash',
    }));

  const timeline = [];
  for (const pv of target._pageviews) {
    timeline.push({
      ts: pv.startedAt,
      kind: 'pageview',
      path: pv.page.path,
      detail: pv.page.title || pv.page.path,
      meta: {
        query: pv.page.query,
        referrer: pv.page.referrer,
        utm: pv.page.utm,
        navType: pv.page.navType,
      },
    });
    for (const ev of pv.events) {
      timeline.push({
        ts: ev.ts,
        kind: ev.type === 'event' ? ev.name : ev.type,
        path: pv.page.path,
        detail: ev.text || ev.message || ev.href || ev.data?.title || ev.data?.query || ev.data?.file || ev.tag || '',
        meta: ev,
      });
    }
    if (pv.lastSeenAt > pv.startedAt) {
      timeline.push({
        ts: pv.lastSeenAt,
        kind: 'leave',
        path: pv.page.path,
        detail: `Active ${Math.round((pv.engagement.activeMs || 0) / 1000)}s · Scroll ${pv.engagement.maxScrollPct}%`,
        meta: {
          activeMs: pv.engagement.activeMs,
          wallMs: pv.engagement.wallMs,
          maxScrollPct: pv.engagement.maxScrollPct,
          sections: pv.engagement.sections,
        },
      });
    }
  }
  const kindRank = (k) => (k === 'pageview' ? 0 : k === 'leave' ? 2 : 1);
  timeline.sort((a, b) => (a.ts - b.ts) || (kindRank(a.kind) - kindRank(b.kind)));

  const firstPv = target._pageviews[0];
  const { _pageviews, _events, ...summary } = target;

  return {
    summary,
    headers: {
      ip: firstPv.server?.ip || '',
      asn: firstPv.server?.asn || '',
      ua: firstPv.server?.ua || '',
      acceptLang: firstPv.server?.acceptLang || '',
      chUa: firstPv.server?.chUa || '',
      chPlatform: firstPv.server?.chPlatform || '',
      chMobile: firstPv.server?.chMobile || '',
    },
    env: firstPv.env || {},
    pageviews: _pageviews.map((pv) => ({
      pvId: pv.pvId,
      startedAt: pv.startedAt,
      lastSeenAt: pv.lastSeenAt,
      page: pv.page,
      engagement: pv.engagement,
      rum: pv.rum,
      eventCount: pv.events.length,
    })),
    timeline,
    relatedSessions,
    rawBatches: batches.filter((b) => b.sessionId === sessionId),
  };
}
