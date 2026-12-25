const IG = 'yngAnalyticsIgnore';
const LOC = 'yngAnalyticsTrackLocal';
const ENDPOINT = '/api/analytics-ingest';
const IDLE = 30000;
const INTERVAL = 20000;
const MAX_EV = 60;

let booted = false;
let st = null;
const earlyQ = [];

const stor = (s, k, v) => {
  try {
    return v === undefined ? s.getItem(k) : (s.setItem(k, v), v);
  } catch {
    return null;
  }
};
const cap = (v, n = 120) => {
  if (v == null) return '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) : s;
};
const rnd = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const mq = (q) => {
  try { return Boolean(matchMedia(q).matches); } catch { return false; }
};
const on = (t, e, fn, o) => t.addEventListener(e, fn, o);

function rid(len = 16) {
  try {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').slice(0, len);
  } catch {
    return (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, len);
  }
}

function hash12(str) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c ^ (i & 255), 0x85ebca6b);
  }
  return ((a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
}

function isIgnored() {
  if (stor(localStorage, IG) === '1') return true;
  const p = location.pathname || '';
  return p === '/analytics' || p === '/analytics.html' || p.startsWith('/analytics/');
}

function canSend(opts) {
  if (isIgnored()) return false;
  const h = location.hostname;
  const local = location.protocol === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  return !local || Boolean(opts?.allowLocal) || stor(localStorage, LOC) === '1';
}

function sectionOf(el) {
  const m = el?.closest?.('section[id],#music-list,#gallery,header,footer,main');
  return m ? cap(m.id || m.tagName.toLowerCase(), 48) : '';
}

function probeGl() {
  try {
    const fs = window.__yngFluid?.getStats?.();
    if (fs && (fs.renderer || fs.vendor) && Number.isFinite(fs.maxTextureSize)) {
      return {
        gpuVendor: cap(fs.vendor, 96),
        gpuRenderer: cap(fs.renderer, 128),
        maxTex: rnd(fs.maxTextureSize, 0),
        webgl2: Boolean(fs.webgl2),
      };
    }
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const gl2 = c.getContext('webgl2');
    const gl = gl2 || c.getContext('webgl') || c.getContext('experimental-webgl');
    const dbg = gl && !fs?.renderer ? gl.getExtension('WEBGL_debug_renderer_info') : null;
    const gpuVendor = cap(fs?.vendor || (gl ? gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR) : ''), 96);
    const gpuRenderer = cap(fs?.renderer || (gl ? gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : ''), 128);
    const maxTex = gl ? rnd(gl.getParameter(gl.MAX_TEXTURE_SIZE), 0) : null;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return { gpuVendor, gpuRenderer, maxTex, webgl2: Boolean(gl2) };
  } catch {
    return { gpuVendor: '', gpuRenderer: '', maxTex: null, webgl2: false };
  }
}

function canvasSig() {
  try {
    const c = document.createElement('canvas');
    c.width = 180;
    c.height = 28;
    const x = c.getContext('2d');
    if (!x) return '';
    const g = x.createLinearGradient(0, 0, 180, 0);
    g.addColorStop(0, '#00000d');
    g.addColorStop(1, '#6384ff');
    x.fillStyle = g;
    x.fillRect(0, 0, 180, 28);
    x.fillStyle = '#fffff0';
    x.font = '14px "Times New Roman",serif';
    x.fillText('yng.sh 0123456789', 4, 18);
    x.beginPath();
    x.arc(162, 14, 7, 0, 6.28);
    x.strokeStyle = '#a5b4fc';
    x.stroke();
    return hash12(c.toDataURL());
  } catch {
    return '';
  }
}

function collectEnv() {
  const n = navigator;
  const s = screen;
  const gl = probeGl();
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
  const langs = Array.isArray(n.languages) ? n.languages.slice(0, 6).map((l) => cap(l, 24)) : [];
  const cn = n.connection || n.mozConnection || n.webkitConnection;
  const ua = cap(n.userAgent || '', 300);
  const ud = n.userAgentData;
  const env = {
    sw: s?.width || 0,
    sh: s?.height || 0,
    aw: s?.availWidth || 0,
    ah: s?.availHeight || 0,
    vw: innerWidth || 0,
    vh: innerHeight || 0,
    dpr: rnd(devicePixelRatio || 1, 2),
    cd: s?.colorDepth || 0,
    orient: cap(s?.orientation?.type, 32),
    cores: rnd(n.hardwareConcurrency, 0),
    mem: rnd(n.deviceMemory, 2),
    touch: Number.isFinite(n.maxTouchPoints) ? n.maxTouchPoints : 0,
    anyPointer: mq('(any-pointer:fine)') ? 'fine' : mq('(any-pointer:coarse)') ? 'coarse' : 'none',
    anyHover: mq('(any-hover:hover)') ? 'hover' : 'none',
    ...gl,
    ua,
    uaData: ud ? {
      platform: cap(ud.platform, 48),
      mobile: Boolean(ud.mobile),
      brands: (ud.brands || []).slice(0, 5).map((b) => `${cap(b.brand, 32)}/${cap(b.version, 16)}`),
    } : null,
    platform: cap(n.platform, 48),
    tz: cap(tz, 64),
    tzOffset: new Date().getTimezoneOffset(),
    langs,
    scheme: mq('(prefers-color-scheme:dark)') ? 'dark' : mq('(prefers-color-scheme:light)') ? 'light' : 'unknown',
    reducedMotion: mq('(prefers-reduced-motion:reduce)'),
    contrast: mq('(prefers-contrast:more)') ? 'more' : mq('(prefers-contrast:less)') ? 'less' : 'no-preference',
    gamut: mq('(color-gamut:p3)') ? 'p3' : mq('(color-gamut:rec2020)') ? 'rec2020' : 'srgb',
    hdr: mq('(dynamic-range:high)') ? 'high' : 'standard',
    cookies: Boolean(n.cookieEnabled),
    dnt: cap(n.doNotTrack || window.doNotTrack, 12),
    pdf: typeof n.pdfViewerEnabled === 'boolean' ? n.pdfViewerEnabled : null,
    net: cn ? {
      type: cap(cn.effectiveType, 16),
      downlink: rnd(cn.downlink, 2),
      rtt: rnd(cn.rtt, 0),
      saveData: Boolean(cn.saveData),
    } : null,
    battery: null,
    botSignals: {
      webdriver: Boolean(n.webdriver),
      plugins: typeof n.plugins?.length === 'number' ? n.plugins.length : null,
      langsEmpty: langs.length === 0,
      zeroDim: outerWidth === 0 && outerHeight === 0,
      phantom: Boolean(window._phantom || window.__nightmare || window.callPhantom),
      headlessUa: /HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium/i.test(ua),
    },
  };
  const fpHash = hash12([
    gl.gpuRenderer, gl.gpuVendor, gl.maxTex, gl.webgl2,
    env.sw, env.sh, env.cd, env.dpr, env.cores, env.mem,
    env.touch, env.platform, env.tz, langs.join(','), env.gamut, canvasSig(),
  ].join('|'));
  return { env, fpHash };
}

function pushEv(ev) {
  if (!st) return;
  if (st.ev.length >= MAX_EV) st.ev.shift();
  st.ev.push(ev);
  st.dirty = true;
}

export function trackEvent(name, data = {}) {
  if (isIgnored()) return;
  const clean = cap(name, 48);
  if (!clean) return;
  const out = {};
  if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data).slice(0, 12)) {
      const ck = cap(k, 32);
      if (!ck) continue;
      if (typeof v === 'string') out[ck] = cap(v, 140);
      else if (typeof v === 'number' && Number.isFinite(v)) out[ck] = rnd(v, 3);
      else if (typeof v === 'boolean') out[ck] = v;
    }
  }
  const item = { type: 'event', name: clean, data: out, ts: Date.now() };
  if (!st) {
    if (earlyQ.length < 30) earlyQ.push(item);
    return;
  }
  pushEv(item);
}

function readNavRum(rum) {
  try {
    const nav = performance.getEntriesByType('navigation')?.[0];
    if (!nav) return;
    if (nav.responseStart > 0 && nav.requestStart >= 0) rum.ttfb = Math.round(nav.responseStart - nav.requestStart);
    if (nav.domInteractive > 0) rum.domInteractive = Math.round(nav.domInteractive);
    if (nav.loadEventEnd > 0) rum.domLoad = Math.round(nav.loadEventEnd);
  } catch {}
}

function flush(reason) {
  if (!st || isIgnored()) return;
  const now = Date.now();
  const fin = reason === 'hidden' || reason === 'pagehide';
  if (fin && now - st.lastFin < 600 && !st.ev.length) return;
  const kind = st.sentInit ? 'flush' : 'pageview';
  if (kind === 'flush' && !fin && !st.dirty && now - st.lastFlush < INTERVAL - 1000) return;

  st.tick(now);
  readNavRum(st.rum);
  try {
    const f = window.__yngFluid?.getStats?.();
    if (f) {
      st.rum.fluid = {
        active: Boolean(f.active),
        paused: Boolean(f.paused),
        reducedMotion: Boolean(f.reducedMotion),
        qualityTier: cap(f.qualityTier, 24),
        avgFps: rnd(f.avgFps, 1),
        simW: rnd(f.simWidth, 0),
        simH: rnd(f.simHeight, 0),
        dyeW: rnd(f.dyeWidth, 0),
        dyeH: rnd(f.dyeHeight, 0),
      };
    }
  } catch {}

  const sections = {};
  for (const [k, v] of st.sec.entries()) {
    if (v >= 100) sections[k] = Math.round(v);
  }

  const payload = {
    v: 1,
    kind,
    pvId: st.pvId,
    sessionId: st.sid,
    visitorId: st.vid,
    visitCount: st.vc,
    firstSeen: st.fs,
    fpHash: st.fp,
    sentAt: now,
    page: st.page,
    engagement: {
      wallMs: Math.max(0, Math.round(now - st.t0)),
      activeMs: Math.max(0, Math.round(st.actMs)),
      maxScrollPct: st.maxPct,
      maxScrollPx: st.maxPx,
      docHeight: st.docH,
      scrollReversals: st.revs,
      mouseDist: Math.round(st.dist),
      pointerEvents: st.pEv,
      pointerTypes: Array.from(st.pTypes),
      tabCount: st.tabs,
      rageClicks: st.rage,
      sections,
    },
    rum: { ...st.rum },
    events: st.ev.splice(0, MAX_EV),
  };

  if (kind === 'pageview' || !st.envSent || st.envUpd) {
    payload.env = st.env;
    st.envSent = true;
    st.envUpd = false;
  }

  st.sentInit = true;
  st.dirty = false;
  st.lastFlush = now;
  if (fin) st.lastFin = now;
  st.lastPayload = payload;

  if (canSend(st.opts)) {
    const body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon?.(st.ep, new Blob([body], { type: 'text/plain;charset=UTF-8' }))) return;
    } catch {}
    try {
      fetch(st.ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'omit',
      }).catch(() => {});
    } catch {}
  }
}

export function initAnalytics(opts = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  window.yngTrack = trackEvent;
  if (booted) return window.__yngTracker;
  if (isIgnored()) return null;
  booted = true;

  const freshVid = rid();
  const vid = stor(localStorage, 'yng_vid') || (stor(localStorage, 'yng_vid', freshVid), freshVid);
  const freshFs = new Date().toISOString();
  const fs = stor(localStorage, 'yng_fs') || (stor(localStorage, 'yng_fs', freshFs), freshFs);
  let vc = parseInt(stor(localStorage, 'yng_vc') || '0', 10) || 0;
  let sid = stor(sessionStorage, 'yng_sid');
  if (!sid) {
    const freshSid = rid();
    stor(sessionStorage, 'yng_sid', freshSid);
    sid = freshSid;
    vc = Math.max(1, vc + 1);
    stor(localStorage, 'yng_vc', String(vc));
  } else if (vc < 1) {
    vc = 1;
    stor(localStorage, 'yng_vc', '1');
  }

  const ref = cap(document.referrer, 300);
  let refHost = '';
  try { if (ref) refHost = new URL(ref).hostname.replace(/^www\./, ''); } catch {}
  const utm = {};
  try {
    const sp = new URLSearchParams(location.search);
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref']) {
      if (sp.get(k)) utm[k] = cap(sp.get(k), 80);
    }
  } catch {}
  const navType = (() => { try { return performance.getEntriesByType('navigation')?.[0]?.type || 'navigate'; } catch { return 'navigate'; } })();

  const t0 = Date.now();
  let lastTick = t0;
  let lastAct = t0;
  let active = document.visibilityState === 'visible';
  const visSec = new Set();
  const sec = new Map();

  const tick = (now = Date.now()) => {
    const dt = Math.max(0, Math.min(now - lastTick, 5000));
    lastTick = now;
    if (active && document.visibilityState === 'visible' && now - lastAct <= IDLE) {
      st.actMs += dt;
      for (const id of visSec) sec.set(id, (sec.get(id) || 0) + dt);
    }
  };
  const touch = () => {
    const now = Date.now();
    tick(now);
    lastAct = now;
    active = document.visibilityState === 'visible';
  };

  st = {
    pvId: rid(),
    sid,
    vid,
    vc,
    fs,
    fp: '',
    env: null,
    envSent: false,
    envUpd: false,
    page: {
      path: cap(location.pathname || '/', 180),
      query: cap(location.search, 240),
      hash: cap(location.hash, 120),
      title: cap(document.title, 120),
      referrer: ref,
      referrerHost: cap(refHost, 96),
      utm,
      navType,
      historyLen: history.length || 1,
    },
    t0,
    actMs: 0,
    maxPct: 0,
    maxPx: 0,
    docH: Math.max(document.documentElement?.scrollHeight || 0, innerHeight || 0),
    revs: 0,
    dist: 0,
    pEv: 0,
    pTypes: new Set(),
    tabs: 0,
    rage: 0,
    errs: 0,
    sec,
    rum: { ttfb: null, fcp: null, lcp: null, cls: 0, inp: null, domInteractive: null, domLoad: null, fluid: null },
    ev: earlyQ.splice(0, MAX_EV),
    sentInit: false,
    dirty: earlyQ.length > 0,
    lastFlush: 0,
    lastFin: 0,
    lastPayload: null,
    opts,
    ep: opts.endpoint || ENDPOINT,
    tick,
  };

  // RUM observers
  readNavRum(st.rum);
  if (typeof PerformanceObserver === 'function') {
    const obs = (type, fn, extra = {}) => {
      try { new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true, ...extra }); } catch {}
    };
    obs('paint', (e) => { if (e.name === 'first-contentful-paint') st.rum.fcp = Math.round(e.startTime); });
    obs('largest-contentful-paint', (e) => { st.rum.lcp = Math.round(e.startTime); });
    obs('layout-shift', (e) => { if (!e.hadRecentInput) st.rum.cls = rnd((st.rum.cls || 0) + e.value, 4); });
    obs('event', (e) => { if (e.duration > (st.rum.inp || 0)) st.rum.inp = Math.round(e.duration); }, { durationThreshold: 40 });
  }

  // Deferred hardware & battery probe
  const probe = () => {
    const res = collectEnv();
    st.env = res.env;
    st.fp = res.fpHash;
    st.envUpd = true;
    navigator.getBattery?.().then((b) => {
      if (st?.env && b) {
        st.env.battery = { level: rnd(b.level, 2), charging: Boolean(b.charging) };
        st.envUpd = true;
      }
    }).catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(probe, { timeout: 1000 });
  else setTimeout(probe, 80);

  // Scroll depth & reversals
  let lastY = scrollY || 0;
  let lastDir = 0;
  let anchor = lastY;
  let raf = 0;
  const onScroll = () => {
    raf = 0;
    const sy = Math.max(0, scrollY || 0);
    const vh = innerHeight || 1;
    const dh = Math.max(document.documentElement?.scrollHeight || 0, vh);
    st.docH = dh;
    const bot = Math.min(dh, sy + vh);
    if (bot > st.maxPx) st.maxPx = Math.round(bot);
    const pct = Math.min(100, Math.round((bot / dh) * 100));
    if (pct > st.maxPct) st.maxPct = pct;
    if (Math.abs(sy - lastY) > 4) {
      const dir = sy > lastY ? 1 : -1;
      if (lastDir && dir !== lastDir && Math.abs(sy - anchor) > 40) {
        st.revs += 1;
        anchor = sy;
      } else if (!lastDir) anchor = sy;
      lastDir = dir;
      lastY = sy;
    }
    touch();
  };
  onScroll();
  on(window, 'scroll', () => { if (!raf) raf = requestAnimationFrame(onScroll); }, { passive: true });

  // Pointer travel (human vs bot signal)
  let lx = null;
  let ly = null;
  let lmt = 0;
  on(window, 'pointermove', (e) => {
    const now = Date.now();
    if (now - lmt < 80) return;
    lmt = now;
    st.pEv += 1;
    if (e.pointerType) st.pTypes.add(e.pointerType);
    if (lx !== null) st.dist += Math.hypot(e.clientX - lx, e.clientY - ly);
    lx = e.clientX;
    ly = e.clientY;
    touch();
  }, { passive: true });

  // Click stream & rage-click detection
  const rClicks = [];
  on(document, 'click', (e) => {
    touch();
    const now = Date.now();
    const t = e.target instanceof Element ? e.target : null;
    const el = t?.closest('a,button,summary,[role="button"],article') || t;
    const a = t?.closest('a');
    const tag = el?.tagName?.toLowerCase() || '';
    const text = /^(input|textarea|select)$/.test(tag) ? '' : cap(el?.getAttribute?.('aria-label') || el?.textContent, 64);
    const href = a?.getAttribute('href') ? cap(a.getAttribute('href'), 180) : '';
    const section = sectionOf(t);
    const vw = innerWidth || 1;
    const vh = innerHeight || 1;
    const dh = Math.max(document.documentElement?.scrollHeight || 0, vh);
    const x = rnd(Math.max(0, Math.min(1, e.clientX / vw)), 3);
    const y = rnd(Math.max(0, Math.min(1, e.clientY / vh)), 3);
    const dy = rnd(Math.max(0, Math.min(1, (e.clientY + (scrollY || 0)) / dh)), 3);
    pushEv({ type: 'click', tag, text, href, section, x, y, dy, ts: now });

    rClicks.push({ x: e.clientX, y: e.clientY, ts: now });
    while (rClicks.length && now - rClicks[0].ts > 500) rClicks.shift();
    if (rClicks.length >= 3) {
      const cl = rClicks.filter((c) => Math.hypot(c.x - rClicks[0].x, c.y - rClicks[0].y) <= 40);
      if (cl.length >= 3) {
        st.rage += 1;
        pushEv({ type: 'rage_click', tag, text, section, x, y, dy, count: cl.length, ts: now });
        rClicks.length = 0;
      }
    }
  }, { passive: true });

  // Copy snippets (never read input fields)
  on(document, 'copy', () => {
    touch();
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
    const text = cap(getSelection?.()?.toString(), 120);
    if (text) pushEv({ type: 'copy', text, section: sectionOf(getSelection?.()?.anchorNode?.parentElement), ts: Date.now() });
  }, { passive: true });

  on(window, 'keydown', (e) => {
    touch();
    if (e.key === 'Tab') st.tabs += 1;
  }, { passive: true });

  // Per-section dwell observer
  if (typeof IntersectionObserver === 'function') {
    const io = new IntersectionObserver((entries) => {
      tick();
      for (const en of entries) {
        const id = en.target.id || en.target.tagName.toLowerCase();
        if (id) en.isIntersecting ? visSec.add(id) : visSec.delete(id);
      }
    }, { threshold: 0.25 });
    document.querySelectorAll('section[id],main,#music-list,#gallery').forEach((n) => io.observe(n));
  }

  // Runtime errors
  on(window, 'error', (e) => {
    if (st.errs >= 8) return;
    st.errs += 1;
    pushEv({ type: 'error', message: cap(e.message || 'Script error', 160), source: cap(e.filename, 140), line: e.lineno || 0, col: e.colno || 0, ts: Date.now() });
  });
  on(window, 'unhandledrejection', (e) => {
    if (st.errs >= 8) return;
    st.errs += 1;
    const msg = e.reason instanceof Error ? e.reason.message : String(e.reason || 'Unhandled rejection');
    pushEv({ type: 'error', message: cap(msg, 160), source: 'promise', line: 0, col: 0, ts: Date.now() });
  });

  // Lifecycle & periodic flushes
  on(window, 'focus', () => { active = true; touch(); }, { passive: true });
  on(window, 'blur', () => { tick(); active = false; }, { passive: true });
  on(document, 'visibilitychange', () => {
    tick();
    if (document.visibilityState === 'hidden') {
      active = false;
      flush('hidden');
    } else {
      active = true;
      lastAct = lastTick = Date.now();
    }
  });
  on(window, 'pagehide', () => flush('pagehide'));

  setTimeout(() => { if (!st.env) probe(); flush('initial'); }, 1500);
  const timer = setInterval(() => {
    tick();
    if (document.visibilityState === 'visible' && (st.dirty || Date.now() - lastAct < IDLE)) flush('interval');
  }, INTERVAL);
  timer.unref?.();

  window.__yngTracker = { flush: () => flush('manual'), trackEvent, getState: () => ({ ...st, eventsCount: st.ev.length }) };
  return window.__yngTracker;
}

if (typeof window !== 'undefined' && !window.yngTrack) window.yngTrack = trackEvent;
