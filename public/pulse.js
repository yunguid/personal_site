// Counts visits: <script async src="https://yng.sh/pulse.js" data-site="art"></script>
// A page adds what happened with window.pulse?.(name, what, number). Kept: see api/pulse.mjs
(() => {
  const script = document.currentScript;
  const IDLE = 30_000;
  const EVERY = 20_000;
  const AWAY = 1_800_000;
  const DAY = 86_400_000;
  let report, opened, counted, until, next, errors, unseen, seen;

  const safe = (fn) => (...args) => { try { return fn(...args); } catch {} };
  const on = (names, fn) => names.split(' ').forEach((name) => addEventListener(name, safe(fn), { capture: true, passive: true }));
  const watch = safe((type, fn) => new PerformanceObserver(safe((list) => list.getEntries().forEach(fn))).observe({ type, buffered: true, durationThreshold: 16 }));
  const ours = (host) => /(^|\.)yng\.sh$/.test(host);
  const where = () => (location.hash[1] === '/' ? location.hash.slice(1) : location.pathname).split(/[?#]/)[0]; // Synth: #/editor

  // Stays in the browser: how many visits, days between the last two, the time of the last sign of life.
  const visits = safe((arrives) => {
    if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
    const now = Date.now();
    let [times, away, last] = (localStorage.pulse || '0,0,0').split(',').map(Number);
    const gone = now - last;
    if (arrives && gone > AWAY) {
      times++;
      away = last && Math.floor(gone / DAY);
    }
    localStorage.pulse = [times, away, now];
    return { times, away, gone: gone < AWAY ? gone : undefined };
  });

  const start = (from) => {
    report = {
      v: 2, site: script.dataset.site, view: crypto.randomUUID().slice(-17).replace('-', ''), n: 0, path: where(), ...from, ...visits(true),
      dpr: devicePixelRatio, touch: matchMedia('(pointer: coarse)').matches,
      lang: navigator.language, robot: navigator.webdriver,
      used: 0, depth: 0, parts: {}, speed: window.LayoutShift ? { cls: 0 } : {}, did: [],
    };
    opened = counted = Date.now();
    until = counted + IDLE;
    next = counted + 1500;
    errors = unseen = seen = 0;
  };

  // In use until half a minute after the last sign of life.
  const count = (alive) => {
    const now = Date.now();
    const ms = Math.max(0, Math.min(now, until) - counted);
    counted = now;
    report.used += ms;
    if (alive || navigator.mediaSession?.playbackState === 'playing') until = now + IDLE;
    if (!unseen) seen += ms;
    unseen = document.hidden;
  };

  // Reads the layout, so never inside a key press.
  const look = () => {
    count();
    if (seen) {
      const section = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('section');
      const part = section?.id || section?.getAttribute('aria-labelledby');
      if (part) report.parts[part] = (report.parts[part] || 0) + seen;
      report.depth = Math.max(report.depth, ((scrollY + innerHeight) / document.documentElement.scrollHeight) * 100);
    }
    seen = 0;
  };

  const act = () => {
    const now = Date.now();
    if (now > until + AWAY) start();
    else if (now > until - IDLE + 1000) count(true);
  };

  const send = () => {
    look();
    visits();
    // Slow the first time, so not while the page loads.
    const now = { open: counted - opened, w: innerWidth, h: innerHeight, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
    navigator.sendBeacon(new URL('/api/pulse', script.src), JSON.stringify({ ...report, ...now }));
    report.n++;
    report.did = [];
    next = counted + EVERY;
  };

  const moved = () => {
    if (where() === report.path) return;
    send();
    start();
  };

  const note = (name, what, number) => {
    if (report.did.length < 40) report.did.push([name, Date.now() - opened, what, number]);
    if (document.hidden) send();
    else count(true);
  };

  const begin = () => {
    const { type, responseStart } = performance.getEntriesByType('navigation')[0] || {};
    const query = new URLSearchParams(location.search);
    const from = document.referrer && new URL(document.referrer);
    start(!/reload|back/.test(type) && {
      tag: query.get('utm_source') || query.get('ref'),
      ...(from && !ours(from.hostname) && { host: from.hostname, link: from.hostname + from.pathname }),
    });
    report.speed.ttfb = responseStart;
    watch('layout-shift', (e) => { if (!e.hadRecentInput) report.speed.cls += e.value; });
    watch('event', (e) => { if (e.interactionId) report.speed.inp = Math.max(report.speed.inp || 0, e.duration); });

    setInterval(safe(() => {
      if (counted < until) look();
      if (document.readyState === 'complete' && Date.now() > next && (report.did[0] || until > next - EVERY)) send();
    }), 1000);
    on('pointermove pointerdown keydown wheel scroll timeupdate', act);
    on('pageshow', (e) => { if (e.persisted) start(); });
    on('popstate hashchange', moved);
    const { pushState } = history;
    history.pushState = (...args) => {
      pushState.apply(history, args);
      safe(moved)();
    };
    on('click auxclick', (e) => {
      const a = e.button < 2 && e.target.closest('a[href]');
      if (!a) return;
      const file = a.download || (ours(a.hostname) && /[^/]+\.(?!html?$)\w{2,4}$/.exec(a.pathname)?.[0]);
      if (file) note('file', file);
      else if (!ours(a.hostname)) note('go', a.hostname + a.pathname);
    });
    on('error unhandledrejection', (e) => {
      const { message, stack } = e.error || e.reason || {};
      const place = /yng\.sh(\/\S+?:\d+:\d+)/.exec(stack);
      if (place && errors++ < 5) note('error', `${message.slice(0, 99)} at ${place[1]}`);
    });
    window.pulse = safe(note);
  };

  // In a frame the page around it counts.
  if (window.pulse || self !== top || !(ours(location.hostname) || safe(() => localStorage.pulseLocal === '1')())) return;
  on('visibilitychange', () => {
    if (!report) return begin();
    if (!document.hidden) return act();
    until = Math.min(until, Date.now());
    send();
  });
  // A page opened in the background counts when it is seen.
  if (document.hidden) return;
  safe(() => { begin(); opened -= performance.now(); })();
  watch('paint', (e) => { if (/contentful/.test(e.name)) report.speed.fcp = e.startTime; });
  watch('largest-contentful-paint', (e) => { report.speed.lcp = e.startTime; });
})();
