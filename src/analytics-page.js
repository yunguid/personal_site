const STORAGE_KEY_LOCAL = 'yngAnalyticsOwnerKey';
const STORAGE_KEY_SESSION = 'yngAnalyticsOwnerKeySession';
const IGNORE_KEY = 'yngAnalyticsIgnore';

// Clean low-poly world landmass polygons in equirectangular projection (viewBox 0 0 1000 500)
// x = (lng + 180) / 360 * 1000, y = (90 - lat) / 180 * 500
const WORLD_POLYGONS = [
  // North America
  '44,72 95,56 155,64 218,52 285,68 332,96 320,124 294,145 275,168 258,186 244,182 224,204 205,208 186,184 166,158 148,130 112,112 72,96 42,88',
  // Central America & Caribbean
  '205,208 228,214 252,226 268,236 276,244 264,248 242,232 216,220',
  '264,196 292,200 288,208 262,204',
  // Greenland
  '326,24 398,18 424,42 406,74 378,96 346,82 324,52',
  // South America
  '274,244 306,240 342,256 382,276 402,302 384,344 352,386 324,424 308,438 296,422 292,374 276,332 262,286 266,258',
  // UK & Ireland
  '476,102 492,98 498,116 482,124 472,114',
  // Europe + Scandinavia
  '492,126 516,112 536,112 544,96 522,88 534,62 562,56 584,74 576,102 558,112 588,112 612,130 598,152 574,158 552,150 542,162 528,156 516,144 494,148 476,144 478,132',
  // Africa
  '476,162 518,158 564,166 592,178 608,212 634,232 622,262 606,296 592,334 562,366 542,362 528,324 518,284 494,254 466,244 452,218 456,184',
  // Madagascar
  '624,306 636,304 632,338 618,334',
  // Asia & Middle East
  '584,74 648,54 736,52 826,64 906,74 946,90 916,114 878,128 866,158 848,184 824,206 792,216 774,236 756,228 738,204 714,226 694,218 672,188 646,198 624,210 606,192 614,166 588,152 598,122 576,102',
  // Japan
  '878,138 896,136 902,156 882,168 872,156',
  // SE Asia / Indonesia / Philippines
  '786,246 822,256 854,264 888,266 884,278 844,276 798,266',
  '838,212 852,216 850,238 836,232',
  // Australia
  '816,314 858,308 896,322 918,354 904,386 868,396 832,384 808,358 806,332',
  // New Zealand
  '944,394 958,398 948,426 934,422',
];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const appState = {
  key: '',
  period: '7d',
  bots: 'all',
  geoTab: 'countries',
  refTab: 'referrers',
  musicTab: 'tracks',
  techTab: 'gpus',
  coordMode: 'dy',
  heatmapPage: '',
  sessionQuery: '',
  sessionSort: 'newest',
  sessionFilter: null, // { type: 'country'|'city'|'asn', value: string, label: string }
  data: null,
  lastClickPoints: [],
  lastTimelineBuckets: [],
  drawerReturnFocus: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtNum(n) {
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US');
}

function plural(n, singular, pluralForm = `${singular}s`) {
  const count = Number.isFinite(n) ? n : 0;
  return `${fmtNum(count)} ${count === 1 ? singular : pluralForm}`;
}

function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function fmtRelTime(ts) {
  if (!ts) return '—';
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}

function fmtIsoShort(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function fmtMs(val, unit = 'ms') {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return unit ? `${val}${unit}` : String(val);
}

function getStoredKey() {
  try {
    return sessionStorage.getItem(STORAGE_KEY_SESSION) || localStorage.getItem(STORAGE_KEY_LOCAL) || '';
  } catch {
    return '';
  }
}

function saveStoredKey(key, remember) {
  try {
    sessionStorage.setItem(STORAGE_KEY_SESSION, key);
    if (remember) localStorage.setItem(STORAGE_KEY_LOCAL, key);
    else localStorage.removeItem(STORAGE_KEY_LOCAL);
  } catch {}
}

function clearStoredKey() {
  try {
    sessionStorage.removeItem(STORAGE_KEY_SESSION);
    localStorage.removeItem(STORAGE_KEY_LOCAL);
  } catch {}
}

function isBrowserIgnored() {
  try {
    return localStorage.getItem(IGNORE_KEY) === '1';
  } catch {
    return false;
  }
}

function toggleBrowserIgnore() {
  const next = !isBrowserIgnored();
  try {
    if (next) localStorage.setItem(IGNORE_KEY, '1');
    else localStorage.removeItem(IGNORE_KEY);
  } catch {}
  syncIgnoreButtons();
}

function syncIgnoreButtons() {
  const ignored = isBrowserIgnored();
  const gateBtn = $('gate-ignore-btn');
  const consoleBtn = $('btn-ignore');
  if (gateBtn) {
    gateBtn.dataset.ignored = String(ignored);
    gateBtn.textContent = ignored ? 'Resume tracking' : 'Ignore this browser';
  }
  if (consoleBtn) {
    consoleBtn.dataset.ignored = String(ignored);
    consoleBtn.textContent = ignored ? 'Resume tracking' : 'Ignore this browser';
  }
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${appState.key}`,
      'x-yng-analytics-key': appState.key,
      ...(options.headers || {}),
    },
    cache: 'no-store',
  });

  if (res.status === 401) {
    const err = new Error('Unauthorized — invalid or unconfigured analytics key.');
    err.status = 401;
    throw err;
  }
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {}
  if (!res.ok) {
    const err = new Error(json.error || `Request failed (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return json;
}

function showBanner(message, isError = false) {
  const el = $('console-banner');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.style.borderColor = isError ? 'rgba(252, 165, 165, 0.5)' : 'rgba(165, 180, 252, 0.35)';
  el.style.color = isError ? '#fca5a5' : '#fffff0';
}

function showAuthGate(errorMsg = '') {
  $('console-shell').hidden = true;
  $('auth-gate').hidden = false;
  closeDossier();
  const errEl = $('auth-error');
  if (errorMsg) {
    errEl.textContent = errorMsg;
    errEl.hidden = false;
  } else {
    errEl.hidden = true;
    errEl.textContent = '';
  }
  $('auth-key-input')?.focus();
}

function showConsole() {
  $('auth-gate').hidden = true;
  $('console-shell').hidden = false;
}

async function loadDashboard({ fresh = false } = {}) {
  const statusEl = $('console-status-text');
  if (statusEl) statusEl.textContent = 'Refreshing telemetry...';
  showBanner('');

  const qs = new URLSearchParams({
    period: appState.period,
    bots: appState.bots,
    ...(fresh ? { fresh: '1' } : {}),
  });

  try {
    const data = await apiFetch(`/api/analytics-data?${qs.toString()}`);
    appState.data = data;
    showConsole();
    renderAll();
    const nowStr = new Date().toLocaleTimeString('en-US', { hour12: false });
    updateStatusBar(data, nowStr);
    if (data.meta.truncated) {
      showBanner('Showing the latest 2,500 S3 telemetry batches for fast aggregation.');
    }
  } catch (error) {
    if (error.status === 401) {
      appState.key = '';
      clearStoredKey();
      showAuthGate(error.message);
      return;
    }
    showBanner(error.message || 'Could not load telemetry.', true);
    if (statusEl) statusEl.textContent = 'Error loading telemetry';
  }
}

function updateStatusBar(data, timeStr) {
  const liveCount = data?.kpis?.liveActive5m ?? 0;
  const dot = document.querySelector('#console-status .live-dot');
  if (dot) dot.classList.toggle('is-live', liveCount > 0);
  const statusEl = $('console-status-text');
  if (statusEl) {
    statusEl.textContent = `${fmtNum(liveCount)} active (5m) · ${plural(data?.meta?.batchCount ?? 0, 'batch', 'batches')} · updated ${timeStr}`;
  }
}

function renderAll() {
  const d = appState.data;
  if (!d) return;

  // Update traffic counts on segmented buttons
  $('cnt-humans').textContent = `(${d.meta.counts?.humans ?? 0})`;
  $('cnt-all').textContent = `(${d.meta.counts?.all ?? 0})`;
  $('cnt-bots').textContent = `(${d.meta.counts?.bots ?? 0})`;

  renderKpis(d.kpis);
  renderWorldMap(d.geo.clusters);
  renderGeoList();
  renderTimelineChart(d.timeseries);
  renderHeatmap7x24(d.heatmap7x24);
  renderPagesTable(d.pages);
  renderRefList();
  renderSectionDwell(d.sectionDwell);
  renderClickHeatmapSetup();
  renderTopLinks(d.topLinks);
  renderMusicContent();
  renderMontanaList(d.content.montanaPhotos);
  renderCopiedSnippets(d.content.copiedSnippets);
  renderVitalsAndFluid(d.rum, d.content.fluidToggles);
  renderTechList();
  renderSessionsTable();
}

function renderKpis(k) {
  const pagesPerSession = k.sessions ? (k.pageviews / k.sessions).toFixed(2) : '0.00';
  const cards = [
    {
      label: 'Unique Visitors',
      value: fmtNum(k.uniqueVisitors),
      sub: `${k.returningPct}% returning · ${fmtNum(k.uniqueFingerprints)} HW FPs`,
    },
    {
      label: 'Sessions',
      value: fmtNum(k.sessions),
      sub: `${fmtNum(k.liveActive5m)} live in last 5m`,
    },
    {
      label: 'Pageviews',
      value: fmtNum(k.pageviews),
      sub: `${pagesPerSession} pages / session`,
    },
    {
      label: 'Avg Active Dwell',
      value: fmtDuration(k.avgActiveMs),
      sub: `Median ${fmtDuration(k.medianActiveMs)}`,
    },
    {
      label: 'Bounce / Scroll',
      value: `${k.bounceRatePct}%`,
      sub: `Avg scroll ${k.avgScrollPct}%`,
    },
    {
      label: 'Audio Plays',
      value: fmtNum(k.audioPlays),
      sub: 'YNG Music + Home',
    },
    {
      label: 'Photo Views',
      value: fmtNum(k.photoViews),
      sub: 'Montana lightbox opens',
    },
    {
      label: 'Bot Share',
      value: `${k.botPct}%`,
      sub: `${plural(k.totalErrors, 'error')} · ${plural(k.totalRageClicks, 'rage click')}`,
    },
  ];

  $('kpi-grid').innerHTML = cards.map((c) => `
    <article class="kpi-card">
      <p class="kpi-label">${escapeHtml(c.label)}</p>
      <p class="kpi-value">${escapeHtml(c.value)}</p>
      <p class="kpi-sub">${escapeHtml(c.sub)}</p>
    </article>
  `).join('');
}

function projectLatLng(lat, lng) {
  const x = ((lng + 180) / 360) * 1000;
  const y = ((90 - lat) / 180) * 500;
  return { x: Math.max(8, Math.min(992, x)), y: Math.max(8, Math.min(492, y)) };
}

function renderWorldMap(clusters) {
  const svg = $('geo-world-svg');
  const tooltip = $('map-tooltip');
  $('map-cluster-count').textContent = plural(clusters.length, 'geo cluster');

  const gratLines = [];
  for (const lat of [-60, -30, 0, 30, 60]) {
    const y = ((90 - lat) / 180) * 500;
    gratLines.push(`<line class="map-graticule" x1="0" y1="${y}" x2="1000" y2="${y}" />`);
  }
  for (const lng of [-120, -60, 0, 60, 120]) {
    const x = ((lng + 180) / 360) * 1000;
    gratLines.push(`<line class="map-graticule" x1="${x}" y1="0" x2="${x}" y2="500" />`);
  }

  const landPaths = WORLD_POLYGONS.map((pts) => `<polygon class="map-land" points="${pts}" />`).join('');

  const pins = clusters.map((c, idx) => {
    const { x, y } = projectLatLng(c.lat, c.lng);
    const haloR = Math.min(28, 7 + Math.log2(c.sessions + 1) * 5.2);
    const coreR = Math.min(7.5, 2.8 + Math.log2(c.sessions + 1) * 1.1);
    const label = `${c.city}${c.region ? `, ${c.region}` : ''}, ${c.country} (${plural(c.sessions, 'session')})`;
    return `
      <g class="map-pin-group" data-cluster-idx="${idx}" tabindex="0" role="button" aria-label="${escapeHtml(label)}">
        <circle class="map-pin-halo" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${haloR.toFixed(1)}" />
        <circle class="map-pin-core" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${coreR.toFixed(1)}" />
      </g>
    `;
  }).join('');

  svg.innerHTML = `<g aria-hidden="true">${gratLines.join('')}${landPaths}</g><g>${pins}</g>`;

  const showTip = (idx) => {
    const c = clusters[idx];
    if (!c) return;
    const { x, y } = projectLatLng(c.lat, c.lng);
    tooltip.innerHTML = `
      <strong>${escapeHtml(c.city)}${c.region ? `, ${escapeHtml(c.region)}` : ''} (${escapeHtml(c.country)})</strong>
      <div>Sessions: ${fmtNum(c.sessions)} · Visitors: ${fmtNum(c.visitors)}</div>
      ${c.ips.length ? `<div>IPs: ${escapeHtml(c.ips.slice(0, 3).join(', '))}${c.ips.length > 3 ? ` +${c.ips.length - 3}` : ''}</div>` : ''}
      ${c.asns.length ? `<div>ASN: ${escapeHtml(c.asns.join(', '))}</div>` : ''}
      <div>Last seen: ${escapeHtml(fmtRelTime(c.lastSeenAt))}</div>
    `;
    tooltip.hidden = false;
    const pctX = (x / 1000) * 100;
    const pctY = (y / 500) * 100;
    tooltip.style.left = pctX > 65 ? 'auto' : `calc(${pctX}% + 10px)`;
    tooltip.style.right = pctX > 65 ? `calc(${100 - pctX}% + 10px)` : 'auto';
    tooltip.style.top = pctY > 68 ? 'auto' : `calc(${pctY}% + 8px)`;
    tooltip.style.bottom = pctY > 68 ? `calc(${100 - pctY}% + 8px)` : 'auto';
  };

  const hideTip = () => {
    tooltip.hidden = true;
  };

  svg.querySelectorAll('.map-pin-group').forEach((el) => {
    const idx = Number(el.dataset.clusterIdx);
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') showTip(idx);
    });
    el.addEventListener('focus', () => showTip(idx));
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') hideTip();
    });
    el.addEventListener('blur', hideTip);
    const applyPinFilter = () => {
      const c = clusters[idx];
      if (!c) return;
      setSessionFilter(c.city && c.city !== c.country
        ? { type: 'city', value: c.city, label: `City: ${c.city} (${c.country})` }
        : { type: 'country', value: c.country, label: `Country: ${c.country}` });
    };
    el.addEventListener('click', applyPinFilter);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        applyPinFilter();
      }
    });
  });
}

function renderBarItems(container, items, { empty = 'No data in this period.', onClick = null } = {}) {
  if (!items || !items.length) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(empty)}</p>`;
    return;
  }
  const maxVal = Math.max(1, ...items.map((i) => i.barValue ?? i.count ?? 0));
  container.innerHTML = items.map((item, idx) => {
    const pct = Math.max(3, Math.round(((item.barValue ?? item.count ?? 0) / maxVal) * 100));
    const tag = onClick ? 'button' : 'div';
    const extraAttr = onClick ? `type="button" data-idx="${idx}"` : '';
    return `
      <${tag} class="bar-item" ${extraAttr}>
        <span class="bar-fill" style="width:${pct}%"></span>
        <span class="bar-label" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
        <span class="bar-meta">${escapeHtml(item.meta)}</span>
      </${tag}>
    `;
  }).join('');

  if (onClick) {
    container.querySelectorAll('button.bar-item').forEach((btn) => {
      btn.addEventListener('click', () => onClick(items[Number(btn.dataset.idx)]));
    });
  }
}

function renderGeoList() {
  const geo = appState.data?.geo;
  if (!geo) return;
  const tab = appState.geoTab;
  const rows = (geo[tab] || []).map((r) => ({
    label: r.label,
    count: r.count,
    meta: `${fmtNum(r.count)} (${r.pct}%)`,
  }));
  renderBarItems($('geo-list'), rows, {
    empty: 'No geo data recorded yet.',
    onClick: (item) => {
      if (tab === 'countries') {
        setSessionFilter({ type: 'country', value: item.label, label: `Country: ${item.label}` });
      } else if (tab === 'cities') {
        const cityOnly = item.label.split(',')[0].split(' (')[0].trim();
        setSessionFilter({ type: 'city', value: cityOnly, label: `City: ${item.label}` });
      } else {
        const asnNum = item.label.replace(/^AS/i, '');
        setSessionFilter({ type: 'asn', value: asnNum, label: `ASN: ${item.label}` });
      }
    },
  });
}

function renderTimelineChart(buckets) {
  appState.lastTimelineBuckets = buckets || [];
  const canvas = $('timeline-canvas');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(300, Math.round(rect.width || 560));
  const h = 220;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#03040a';
  ctx.fillRect(0, 0, w, h);

  if (!buckets.length) return;
  const padL = 36;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxVal = Math.max(1, ...buckets.map((b) => Math.max(b.pageviews, b.sessions)));
  const yMax = Math.max(4, Math.ceil(maxVal / 4) * 4);

  const totalSess = buckets.reduce((a, b) => a + b.sessions, 0);
  const totalPv = buckets.reduce((a, b) => a + b.pageviews, 0);
  canvas.setAttribute(
    'aria-label',
    `Traffic timeline across ${plural(buckets.length, 'bucket')}: ${plural(totalSess, 'session')}, ${plural(totalPv, 'pageview')}. Use left and right arrow keys to inspect buckets.`,
  );

  // Gridlines (exact integer ticks)
  ctx.strokeStyle = 'rgba(255, 255, 240, 0.08)';
  ctx.fillStyle = 'rgba(255, 255, 240, 0.56)';
  ctx.font = '11px "Courier New", monospace';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    const val = yMax - (yMax / 4) * i;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(String(val), padL - 6, y + 4);
  }

  const slotW = plotW / buckets.length;
  const barW = Math.max(3, slotW * 0.62);

  // Session bars + bot bottom slice
  buckets.forEach((b, i) => {
    const x = padL + i * slotW + (slotW - barW) / 2;
    const sessH = (b.sessions / yMax) * plotH;
    const botH = (b.bots / yMax) * plotH;
    ctx.fillStyle = 'rgba(99, 132, 255, 0.55)';
    ctx.fillRect(x, padT + plotH - sessH, barW, sessH);
    if (b.bots > 0) {
      ctx.fillStyle = 'rgba(252, 165, 165, 0.65)';
      ctx.fillRect(x, padT + plotH - botH, barW, botH);
    }
  });

  // Pageview line
  ctx.beginPath();
  ctx.strokeStyle = '#fffff0';
  ctx.lineWidth = 1.6;
  buckets.forEach((b, i) => {
    const x = padL + i * slotW + slotW / 2;
    const y = padT + plotH - (b.pageviews / yMax) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // X labels
  ctx.fillStyle = 'rgba(255, 255, 240, 0.58)';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.ceil(buckets.length / 8));
  buckets.forEach((b, i) => {
    if (i % step === 0 || i === buckets.length - 1) {
      const x = padL + i * slotW + slotW / 2;
      ctx.fillText(b.label, x, h - 8);
    }
  });
}

function bindTimelineHover() {
  const canvas = $('timeline-canvas');
  const readout = $('timeline-hover-readout');
  if (!canvas) return;
  let focusedIdx = -1;
  const showBucket = (idx) => {
    const buckets = appState.lastTimelineBuckets;
    if (!buckets.length) return;
    const b = buckets[Math.max(0, Math.min(buckets.length - 1, idx))];
    if (b) {
      readout.textContent = `${b.label} · ${plural(b.sessions, 'sess', 'sess')} · ${b.pageviews} pv · ${b.visitors} vis · ${b.bots} bot`;
    }
  };
  canvas.addEventListener('mousemove', (e) => {
    const buckets = appState.lastTimelineBuckets;
    if (!buckets.length) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padL = 36;
    const padR = 14;
    const idx = Math.floor(((x - padL) / Math.max(1, rect.width - padL - padR)) * buckets.length);
    showBucket(idx);
  });
  canvas.addEventListener('focus', () => {
    const buckets = appState.lastTimelineBuckets;
    if (!buckets.length) return;
    focusedIdx = buckets.length - 1;
    showBucket(focusedIdx);
  });
  canvas.addEventListener('keydown', (e) => {
    const buckets = appState.lastTimelineBuckets;
    if (!buckets.length) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusedIdx = focusedIdx <= 0 ? buckets.length - 1 : focusedIdx - 1;
      showBucket(focusedIdx);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusedIdx = focusedIdx >= buckets.length - 1 ? 0 : focusedIdx + 1;
      showBucket(focusedIdx);
    }
  });
  canvas.addEventListener('mouseleave', () => {
    readout.textContent = 'Hover or focus chart';
  });
}

function renderHeatmap7x24(matrix) {
  const wrap = $('heatmap-7x24');
  const readout = $('heatmap-7x24-readout');
  if (!matrix || !matrix.length) {
    wrap.innerHTML = '<p class="empty-state">No activity data.</p>';
    return;
  }
  const maxVal = Math.max(1, ...matrix.flat());
  const headerCells = ['<span></span>'];
  for (let h = 0; h < 24; h++) {
    headerCells.push(`<span>${h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>`);
  }
  const rows = matrix.map((row, dayIdx) => {
    const cells = row.map((count, hour) => {
      const alpha = count === 0 ? 0.04 : Math.min(0.92, 0.18 + (count / maxVal) * 0.76);
      const bg = count === 0 ? '#060916' : `rgba(99, 132, 255, ${alpha.toFixed(2)})`;
      const label = `${DAYS[dayIdx]} ${String(hour).padStart(2, '0')}:00 UTC · ${plural(count, 'session')}`;
      return `<span class="hm-cell" tabindex="0" role="img" aria-label="${escapeHtml(label)}" style="background:${bg}" data-hm-label="${escapeHtml(label)}" title="${escapeHtml(label)}"></span>`;
    }).join('');
    return `<div class="hm-row"><span class="hm-day">${DAYS[dayIdx]}</span>${cells}</div>`;
  }).join('');

  wrap.innerHTML = `<div class="hm-hour-labels">${headerCells.join('')}</div>${rows}`;
  wrap.querySelectorAll('.hm-cell').forEach((cell) => {
    const show = () => { readout.textContent = cell.dataset.hmLabel; };
    cell.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') show(); });
    cell.addEventListener('focus', show);
  });
  wrap.addEventListener('mouseleave', () => {
    readout.textContent = 'UTC hours';
  });
}

function renderPagesTable(pages) {
  const wrap = $('pages-table');
  if (!pages || !pages.length) {
    wrap.innerHTML = '<p class="empty-state">No pageviews recorded.</p>';
    return;
  }
  wrap.innerHTML = `
    <table class="compact-table">
      <thead>
        <tr>
          <th scope="col">Path</th>
          <th scope="col" class="num">Views</th>
          <th scope="col" class="num">Dwell</th>
          <th scope="col" class="num">Scroll</th>
        </tr>
      </thead>
      <tbody>
        ${pages.map((p) => `
          <tr>
            <td>${escapeHtml(p.path)}</td>
            <td class="num">${fmtNum(p.views)}</td>
            <td class="num">${escapeHtml(fmtDuration(p.avgActiveMs))}</td>
            <td class="num">${p.avgScrollPct}%</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderRefList() {
  const d = appState.data;
  if (!d) return;
  const rows = (appState.refTab === 'referrers' ? d.referrers : d.utms) || [];
  renderBarItems(
    $('ref-list'),
    rows.map((r) => ({ label: r.label, count: r.count, meta: `${fmtNum(r.count)} (${r.pct}%)` })),
    { empty: appState.refTab === 'referrers' ? 'No referrers yet.' : 'No UTM campaigns recorded.' },
  );
}

function renderSectionDwell(sections) {
  const container = $('section-dwell-list');
  if (!sections || !sections.length) {
    container.innerHTML = '<p class="empty-state">No section dwell recorded yet.</p>';
    return;
  }
  const maxVal = Math.max(1, ...sections.map((s) => s.avgMs || 0));
  container.innerHTML = sections.map((s) => {
    const pct = Math.max(3, Math.round(((s.avgMs || 0) / maxVal) * 100));
    return `
      <div class="bar-item bar-item-track">
        <div class="bar-track-head">
          <span class="bar-label">#${escapeHtml(s.section)}</span>
          <span class="bar-meta">${escapeHtml(fmtDuration(s.avgMs))} avg · ${s.pctSessions}% reach</span>
        </div>
        <div class="bar-track-rail" aria-hidden="true">
          <span class="bar-track-fill" style="width:${pct}%"></span>
        </div>
      </div>
    `;
  }).join('');
}

function renderClickHeatmapSetup() {
  const heatmap = appState.data?.clickHeatmap || {};
  const pages = Object.keys(heatmap);
  const select = $('heatmap-page-select');
  if (!pages.length) {
    select.innerHTML = '<option value="">No click data</option>';
    appState.heatmapPage = '';
    drawClickHeatmap();
    return;
  }
  if (!appState.heatmapPage || !heatmap[appState.heatmapPage]) {
    appState.heatmapPage = pages[0];
  }
  select.innerHTML = pages.map((p) => (
    `<option value="${escapeHtml(p)}" ${p === appState.heatmapPage ? 'selected' : ''}>${escapeHtml(p)} (${heatmap[p].length})</option>`
  )).join('');
  drawClickHeatmap();
}

function drawClickHeatmap() {
  const canvas = $('click-heatmap-canvas');
  if (!canvas) return;
  const points = appState.data?.clickHeatmap?.[appState.heatmapPage] || [];
  appState.lastClickPoints = points;
  const rageTotal = points.filter((p) => p.rage).length;
  canvas.setAttribute(
    'aria-label',
    `Click heatmap for ${appState.heatmapPage || 'selected page'}: ${plural(points.length, 'click')}${rageTotal ? `, ${plural(rageTotal, 'rage click')}` : ''}. Use left and right arrow keys to inspect click points.`,
  );

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(300, Math.round(rect.width || 620));
  const h = 280;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#03040a';
  ctx.fillRect(0, 0, w, h);

  // Subtle normalized wireframe grid
  ctx.strokeStyle = 'rgba(255, 255, 240, 0.06)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const gx = (w * i) / 4;
    const gy = (h * i) / 4;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(255, 255, 240, 0.42)';
  ctx.font = '11px "Courier New", monospace';
  ctx.fillText('0%', 6, 14);
  ctx.fillText('50%', 6, h / 2 - 4);
  ctx.fillText('100%', 6, h - 6);

  if (!points.length) {
    ctx.fillStyle = 'rgba(255, 255, 240, 0.55)';
    ctx.textAlign = 'center';
    ctx.fillText('No clicks captured for this page in the selected period.', w / 2, h / 2);
    return;
  }

  const useDocY = appState.coordMode === 'dy';
  for (const pt of points) {
    const px = pt.x * w;
    const py = (useDocY ? (pt.dy ?? pt.y) : pt.y) * h;
    const grad = ctx.createRadialGradient(px, py, 1, px, py, pt.rage ? 26 : 18);
    if (pt.rage) {
      grad.addColorStop(0, 'rgba(252, 165, 165, 0.52)');
      grad.addColorStop(1, 'rgba(252, 165, 165, 0)');
    } else {
      grad.addColorStop(0, 'rgba(99, 132, 255, 0.42)');
      grad.addColorStop(1, 'rgba(99, 132, 255, 0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, pt.rage ? 26 : 18, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const pt of points) {
    const px = pt.x * w;
    const py = (useDocY ? (pt.dy ?? pt.y) : pt.y) * h;
    ctx.beginPath();
    ctx.arc(px, py, pt.rage ? 4 : 2.5, 0, Math.PI * 2);
    ctx.fillStyle = pt.rage ? '#fca5a5' : '#fffff0';
    ctx.fill();
  }
}

function bindClickHeatmapHover() {
  const canvas = $('click-heatmap-canvas');
  const inspector = $('click-inspector');
  if (!canvas) return;
  let focusedPt = -1;
  const describePoint = (pt) => {
    const useDocY = appState.coordMode === 'dy';
    const yVal = useDocY ? (pt.dy ?? pt.y) : pt.y;
    inspector.textContent = `${pt.rage ? '[RAGE] ' : ''}<${pt.tag || 'el'}> "${pt.text || pt.href || 'unlabeled'}" · #${pt.section || 'page'} · (${Math.round(pt.x * 100)}%, ${Math.round(yVal * 100)}%)`;
  };
  canvas.addEventListener('mousemove', (e) => {
    const points = appState.lastClickPoints;
    if (!points.length) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const useDocY = appState.coordMode === 'dy';
    let best = null;
    let bestDist = 20;
    for (const pt of points) {
      const px = pt.x * rect.width;
      const py = (useDocY ? (pt.dy ?? pt.y) : pt.y) * rect.height;
      const dist = Math.hypot(px - mx, py - my);
      if (dist < bestDist) {
        bestDist = dist;
        best = pt;
      }
    }
    if (best) describePoint(best);
    else inspector.textContent = `${plural(points.length, 'click')} mapped on ${appState.heatmapPage}`;
  });
  canvas.addEventListener('focus', () => {
    const points = appState.lastClickPoints;
    if (!points.length) return;
    focusedPt = 0;
    describePoint(points[0]);
  });
  canvas.addEventListener('keydown', (e) => {
    const points = appState.lastClickPoints;
    if (!points.length) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusedPt = focusedPt <= 0 ? points.length - 1 : focusedPt - 1;
      describePoint(points[focusedPt]);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusedPt = focusedPt >= points.length - 1 ? 0 : focusedPt + 1;
      describePoint(points[focusedPt]);
    }
  });
}

function renderTopLinks(links) {
  renderBarItems(
    $('top-links-list'),
    (links || []).map((l) => ({
      label: l.label,
      barValue: l.clicks,
      meta: `${fmtNum(l.clicks)}${l.rageClicks ? ` · ${l.rageClicks} rage` : ''}`,
    })),
    { empty: 'No clicked elements recorded yet.' },
  );
}

function renderMusicContent() {
  const c = appState.data?.content;
  if (!c) return;
  const tab = appState.musicTab;
  if (tab === 'tracks') {
    renderBarItems(
      $('music-content-list'),
      c.musicTracks.map((t) => ({ label: t.label, barValue: t.count, meta: plural(t.count, 'play') })),
      { empty: 'No YNG Music plays recorded yet.' },
    );
  } else if (tab === 'searches') {
    renderBarItems(
      $('music-content-list'),
      c.musicSearches.map((s) => ({
        label: `"${s.query}"`,
        barValue: s.count,
        meta: `${fmtNum(s.count)}× · avg ${plural(s.avgResults, 'hit')}`,
      })),
      { empty: 'No YNG Music search queries recorded yet.' },
    );
  } else {
    const combined = [
      ...c.productions.map((p) => ({ label: `[Prod] ${p.label}`, barValue: p.count, meta: plural(p.count, 'play') })),
      ...c.pianoClicks.map((p) => ({ label: `[Piano] ${p.label}`, barValue: p.count, meta: plural(p.count, 'click') })),
      ...c.musicFavorites.map((p) => ({ label: `[Fav] ${p.label}`, barValue: p.count, meta: plural(p.count, 'fav') })),
    ];
    renderBarItems($('music-content-list'), combined, { empty: 'No homepage audio or piano events yet.' });
  }
}

function renderMontanaList(photos) {
  renderBarItems(
    $('montana-list'),
    (photos || []).map((p) => ({
      label: p.label,
      barValue: Math.max(p.opens, p.avgDwellMs ? 1 : 0),
      meta: `${plural(p.opens, 'open')}${p.avgDwellMs ? ` · ${fmtDuration(p.avgDwellMs)}` : ''}`,
    })),
    { empty: 'No Montana lightbox opens yet.' },
  );
}

function renderCopiedSnippets(snippets) {
  const list = $('copied-list');
  $('copy-count-badge').textContent = plural(snippets?.length || 0, 'snippet');
  if (!snippets || !snippets.length) {
    list.innerHTML = '<p class="empty-state">No text copy events captured.</p>';
    return;
  }
  list.innerHTML = snippets.map((s) => `
    <div class="feed-row">
      <div class="feed-quote">"${escapeHtml(s.text)}"</div>
      <div class="feed-foot">
        <span>${escapeHtml(s.path)}${s.section ? ` #${escapeHtml(s.section)}` : ''} · ${escapeHtml(s.city || s.country || s.ip)} · ${escapeHtml(fmtRelTime(s.ts))}</span>
        <button type="button" class="link-btn" data-open-session="${escapeHtml(s.sessionId)}">Inspect</button>
      </div>
    </div>
  `).join('');
  list.querySelectorAll('[data-open-session]').forEach((btn) => {
    btn.addEventListener('click', () => openDossier(btn.dataset.openSession, btn));
  });
}

function vitalRating(name, val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return { cls: 'vital-na', text: 'N/A' };
  const limits = {
    TTFB: [800, 1800],
    FCP: [1800, 3000],
    LCP: [2500, 4000],
    CLS: [0.1, 0.25],
    INP: [200, 500],
    DOM: [2000, 4000],
  }[name];
  if (!limits) return { cls: 'vital-na', text: 'N/A' };
  if (val <= limits[0]) return { cls: 'vital-good', text: 'Good' };
  if (val <= limits[1]) return { cls: 'vital-warn', text: 'Needs work' };
  return { cls: 'vital-bad', text: 'Poor' };
}

function renderVitalsAndFluid(rum, fluidToggles) {
  $('fluid-toggle-badge').textContent = plural(fluidToggles || 0, 'fluid toggle');

  const metrics = [
    { name: 'TTFB', stat: rum.ttfb, unit: 'ms' },
    { name: 'FCP', stat: rum.fcp, unit: 'ms' },
    { name: 'LCP', stat: rum.lcp, unit: 'ms' },
    { name: 'CLS', stat: rum.cls, unit: '' },
    { name: 'INP', stat: rum.inp, unit: 'ms' },
    { name: 'DOM', stat: rum.domLoad, unit: 'ms' },
  ];

  $('vitals-grid').innerHTML = metrics.map((m) => {
    const rating = vitalRating(m.name, m.stat?.p75);
    return `
      <div class="vital-card">
        <div class="vital-name">
          <span>${m.name}</span>
          <span class="vital-status">
            <span class="vital-dot ${rating.cls}" aria-hidden="true"></span>
            <span>${rating.text}</span>
          </span>
        </div>
        <div class="vital-val">p75 ${escapeHtml(fmtMs(m.stat?.p75, m.unit))}</div>
        <div class="vital-sub">p50 ${escapeHtml(fmtMs(m.stat?.p50, m.unit))} · n=${m.stat?.n || 0}</div>
      </div>
    `;
  }).join('');

  const f = rum.fluid || {};
  const tierLabel = (t) => (/^\d+$/.test(String(t)) ? `Tier ${t}` : String(t));
  const tierText = (f.tiers || []).map((t) => `${tierLabel(t.label)}:${t.count}`).join(' · ') || 'none';
  $('fluid-summary').innerHTML = `
    <span><strong>Fluid Sim:</strong> avg ${f.avgFps ?? '—'} fps (p25 ${f.p25Fps ?? '—'})</span>
    <span>Active ${f.activePct ?? 0}% (${plural(f.reported || 0, 'report')})</span>
    <span>Tiers: ${escapeHtml(tierText)}</span>
  `;

  const errList = $('errors-list');
  const errs = rum.errors || [];
  if (!errs.length) {
    errList.innerHTML = '<p class="empty-state">Zero uncaught JS errors in this period.</p>';
  } else {
    errList.innerHTML = errs.map((e) => `
      <div class="feed-row">
        <div class="feed-error-msg">${escapeHtml(e.message)}</div>
        <div class="feed-foot">
          <span>${escapeHtml(e.path)} · ${escapeHtml(e.source)}${e.line ? `:${e.line}` : ''} · ${escapeHtml(e.browser)}/${escapeHtml(e.os)} · ${escapeHtml(fmtRelTime(e.ts))}</span>
          <button type="button" class="link-btn" data-open-session="${escapeHtml(e.sessionId)}">Inspect</button>
        </div>
      </div>
    `).join('');
    errList.querySelectorAll('[data-open-session]').forEach((btn) => {
      btn.addEventListener('click', () => openDossier(btn.dataset.openSession, btn));
    });
  }
}

function renderTechList() {
  const t = appState.data?.tech;
  if (!t) return;
  const tab = appState.techTab;
  if (tab === 'network') {
    const items = [
      ...(t.networks || []).map((n) => ({ label: `Connection: ${n.label}`, barValue: n.count, meta: `${fmtNum(n.count)} (${n.pct}%)` })),
      ...(t.devices || []).map((d) => ({ label: `Device: ${d.label}`, barValue: d.count, meta: `${fmtNum(d.count)} (${d.pct}%)` })),
      { label: 'Median Network RTT', barValue: 0, meta: t.medianRtt != null ? `${t.medianRtt} ms` : '—' },
      { label: 'Median Downlink', barValue: 0, meta: t.medianDownlink != null ? `${t.medianDownlink} Mbps` : '—' },
      { label: 'Prefers Dark Scheme', barValue: t.preferences?.darkPct || 0, meta: `${t.preferences?.darkPct || 0}%` },
      { label: 'Prefers Reduced Motion', barValue: t.preferences?.reducedMotionPct || 0, meta: `${t.preferences?.reducedMotionPct || 0}%` },
      { label: 'Wide Color Gamut (P3)', barValue: t.preferences?.p3Pct || 0, meta: `${t.preferences?.p3Pct || 0}%` },
      { label: 'HDR Display', barValue: t.preferences?.hdrPct || 0, meta: `${t.preferences?.hdrPct || 0}%` },
    ];
    renderBarItems($('tech-list'), items);
    return;
  }

  const rows = (t[tab] || []).map((r) => ({
    label: r.label,
    barValue: r.count,
    meta: `${fmtNum(r.count)} (${r.pct}%)`,
  }));
  renderBarItems($('tech-list'), rows, { empty: 'No hardware telemetry in this period.' });
}

function setSessionFilter(filter) {
  appState.sessionFilter = filter;
  const bar = $('session-filter-bar');
  if (!filter) {
    bar.hidden = true;
  } else {
    bar.hidden = false;
    $('session-filter-label').textContent = `Filtered by ${filter.label}`;
  }
  renderSessionsTable();
}

function renderSessionsTable() {
  const tbody = $('sessions-tbody');
  let list = [...(appState.data?.sessions || [])];

  if (appState.sessionFilter) {
    const { type, value } = appState.sessionFilter;
    const target = String(value).toLowerCase();
    list = list.filter((s) => {
      if (type === 'country') return (s.geo?.country || '').toLowerCase() === target;
      if (type === 'city') return (s.geo?.city || '').toLowerCase() === target;
      if (type === 'asn') return String(s.geo?.asn || '').toLowerCase() === target;
      return true;
    });
  }

  const q = appState.sessionQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((s) => {
      const hay = [
        s.sessionId,
        s.visitorId,
        s.fpHash,
        s.ip,
        s.geo?.city,
        s.geo?.region,
        s.geo?.country,
        s.geo?.asn ? `as${s.geo.asn}` : '',
        s.browser,
        s.os,
        s.device,
        s.gpuRenderer,
        s.referrerHost,
        ...(s.paths || []),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  const sort = appState.sessionSort;
  list.sort((a, b) => {
    if (sort === 'dwell') return b.activeMs - a.activeMs;
    if (sort === 'events') return b.eventCount - a.eventCount;
    if (sort === 'scroll') return b.maxScrollPct - a.maxScrollPct;
    if (sort === 'bot') return (b.bot?.score || 0) - (a.bot?.score || 0);
    return b.lastSeenAt - a.lastSeenAt;
  });

  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-state">No sessions match the current filters.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map((s) => {
    const geoLine = [s.geo?.city, s.geo?.region, s.geo?.country].filter(Boolean).join(', ') || 'Unknown';
    const badges = [
      s.bot?.isBot ? `<span class="badge badge-bot">Bot ${s.bot.score}</span>` : '',
      s.isReturning ? `<span class="badge badge-return">Ret ×${s.visitCount}</span>` : '',
      s.errorCount ? `<span class="badge badge-bot">${s.errorCount} err</span>` : '',
    ].join('');
    const pathTrail = s.paths.length > 1
      ? `${s.entryPath} → ${s.exitPath} (${s.pageviewCount})`
      : s.entryPath;

    return `
      <tr class="session-row" tabindex="0" data-session-id="${escapeHtml(s.sessionId)}">
        <td>
          <span class="cell-primary">${escapeHtml(fmtRelTime(s.lastSeenAt))}</span>
          <span class="cell-sub">${escapeHtml(fmtIsoShort(s.startedAt))}</span>
        </td>
        <td>
          <span class="cell-primary">${escapeHtml(geoLine)}</span>
          <span class="cell-sub">${escapeHtml(s.ip)}${s.geo?.asn ? ` · AS${escapeHtml(s.geo.asn)}` : ''}</span>
        </td>
        <td>
          <span class="cell-primary">${escapeHtml(s.visitorId.slice(0, 10))}</span>
          <span class="cell-sub">FP ${escapeHtml(s.fpHash || '—')} ${badges}</span>
        </td>
        <td>
          <span class="cell-primary">${escapeHtml(s.os)} · ${escapeHtml(s.browser)} · ${escapeHtml(s.viewport || s.screen || '—')}</span>
          <span class="cell-sub cell-trunc" title="${escapeHtml(s.gpuRenderer)}">${escapeHtml(s.gpuRenderer || 'No WebGL GPU')}</span>
        </td>
        <td>
          <span class="cell-primary cell-trunc" title="${escapeHtml(pathTrail)}">${escapeHtml(pathTrail)}</span>
          <span class="cell-sub">via ${escapeHtml(s.referrerHost || 'Direct')}</span>
        </td>
        <td class="num">${escapeHtml(fmtDuration(s.activeMs))}</td>
        <td class="num">${s.maxScrollPct}%</td>
        <td class="num">
          ${fmtNum(s.eventCount)}
          ${(s.audioPlays || s.photoViews) ? `<span class="cell-sub">${s.audioPlays ? `♪${s.audioPlays} ` : ''}${s.photoViews ? `▣${s.photoViews}` : ''}</span>` : ''}
        </td>
        <td class="num">
          <span class="cell-primary">${s.rum?.lcp != null ? `${s.rum.lcp}ms` : '—'}</span>
          <span class="cell-sub">${s.rum?.fluidFps != null ? `${s.rum.fluidFps} fps` : '—'}</span>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.session-row').forEach((row) => {
    const open = () => openDossier(row.dataset.sessionId, row);
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
}

async function openDossier(sessionId, triggerEl = null) {
  if (!sessionId) return;
  appState.drawerReturnFocus = triggerEl || document.activeElement;
  $('console-shell').inert = true;
  $('dossier-backdrop').hidden = false;
  $('dossier-drawer').hidden = false;
  $('dossier-title').textContent = sessionId;
  $('dossier-body').innerHTML = '<p class="empty-state">Loading forensic session dossier...</p>';
  $('dossier-close').focus();

  try {
    const dossier = await apiFetch(`/api/analytics-data?session=${encodeURIComponent(sessionId)}`);
    renderDossier(dossier);
  } catch (error) {
    $('dossier-body').innerHTML = `<p class="auth-error">${escapeHtml(error.message || 'Could not load session.')}</p>`;
  }
}

function closeDossier() {
  $('console-shell').inert = false;
  $('dossier-backdrop').hidden = true;
  $('dossier-drawer').hidden = true;
  if (appState.drawerReturnFocus && typeof appState.drawerReturnFocus.focus === 'function') {
    appState.drawerReturnFocus.focus();
  }
  appState.drawerReturnFocus = null;
}

function renderSpecCells(pairs) {
  return `
    <div class="spec-grid">
      ${pairs.map(([k, v, wide = false]) => `
        <div class="spec-cell${wide ? ' spec-cell-wide' : ''}">
          <span class="spec-key">${escapeHtml(k)}</span>
          <span class="spec-val">${escapeHtml(v === null || v === undefined || v === '' ? '—' : String(v))}</span>
        </div>
      `).join('')}
    </div>
  `;
}

function renderDossier(d) {
  const s = d.summary;
  const h = d.headers || {};
  const e = d.env || {};
  const baseTs = s.startedAt || 0;

  const geoFull = [s.geo?.city, s.geo?.region, s.geo?.country].filter(Boolean).join(', ') || 'Unknown';
  const coords = (s.geo?.lat != null && s.geo?.lng != null) ? `${s.geo.lat}, ${s.geo.lng}` : '—';
  const firstSeenTs = Date.parse(s.firstSeen || '');
  const firstSeenDisplay = Number.isFinite(firstSeenTs) ? fmtIsoShort(firstSeenTs) : (s.firstSeen || '—');

  const identitySpecs = [
    ['Session ID', s.sessionId],
    ['Visitor ID', `${s.visitorId} (visit #${s.visitCount})`],
    ['Hardware FP Hash', s.fpHash || '—'],
    ['First Seen', firstSeenDisplay],
    ['IP / ASN', `${h.ip || s.ip}${h.asn ? ` · AS${h.asn}` : ''}`],
    ['Geo / Coords', `${geoFull} (${coords})`],
    ['Bot Classification', `${s.bot?.classification || 'human'} (score ${s.bot?.score ?? 0})${s.bot?.reasons?.length ? ` · ${s.bot.reasons.join(', ')}` : ''}`],
    ['Active / Wall Dwell', `${fmtDuration(s.activeMs)} active / ${fmtDuration(s.wallMs)} wall · ${s.maxScrollPct}% scroll`],
    ['Human Signal', `Mouse ${fmtNum(s.mouseDist)}px · ${plural(s.pointerEvents, 'move')} · ${plural(s.scrollReversals, 'reversal')} · ${plural(s.tabCount, 'Tab')}`],
    ['Entry / Referrer', `${s.entryPath} ← ${s.referrer || 'Direct'}`, true],
  ];

  const hwSpecs = [
    ['WebGL GPU', `${e.gpuRenderer || '—'} (${e.gpuVendor || '—'})`],
    ['WebGL Capabilities', `WebGL2: ${e.webgl2 ? 'yes' : 'no'} · MaxTex: ${e.maxTex || '—'}`],
    ['Screen / Avail', `${e.sw || 0}×${e.sh || 0} (avail ${e.aw || 0}×${e.ah || 0}) @${e.dpr || 1}x · ${e.cd || 0}b`],
    ['Viewport / Orient', `${e.vw || 0}×${e.vh || 0} · ${e.orient || '—'}`],
    ['CPU / RAM / Touch', `${e.cores ?? '—'} cores · ${e.mem ?? '—'} GB · ${e.touch ?? 0} touch (${e.anyPointer || '—'}/${e.anyHover || '—'})`],
    ['Timezone & Langs', `${e.tz || s.geo?.tz || '—'} (UTC${e.tzOffset != null ? (e.tzOffset <= 0 ? `+${-e.tzOffset / 60}` : `-${e.tzOffset / 60}`) : ''}) · ${(e.langs || []).join(', ') || h.acceptLang || '—'}`],
    ['Display & Prefs', `${e.scheme || '—'} · reducedMotion:${e.reducedMotion ? 'yes' : 'no'} · contrast:${e.contrast || '—'} · ${e.gamut || '—'} / ${e.hdr || '—'}`],
    ['Network & Battery', `${e.net ? `${e.net.type} ${e.net.downlink ?? '?'}Mbps ${e.net.rtt ?? '?'}ms${e.net.saveData ? ' saveData' : ''}` : '—'}${e.battery ? ` · Bat ${Math.round(e.battery.level * 100)}%${e.battery.charging ? '⚡' : ''}` : ''}`],
    ['Privacy Flags', `Cookies:${e.cookies ? 'on' : 'off'} · DNT:${e.dnt || 'unset'} · PDF:${e.pdf === null || e.pdf === undefined ? '—' : e.pdf}`],
    ['Client Hints / UA', `${h.chPlatform || e.platform || '—'} · ${h.ua || e.ua || '—'}`, true],
  ];

  const sectionEntries = Object.entries(s.sections || {});
  const sectionHtml = sectionEntries.length
    ? renderSpecCells(sectionEntries.map(([sec, ms]) => [`#${sec}`, fmtDuration(ms)]))
    : '<p class="panel-sub">No section dwell measurements recorded.</p>';

  const relatedHtml = d.relatedSessions?.length
    ? `<div class="bar-list">${d.relatedSessions.map((r) => `
        <button type="button" class="bar-item" data-jump-session="${escapeHtml(r.sessionId)}">
          <span class="bar-label">${escapeHtml(r.entryPath)} · ${escapeHtml(r.city || r.country || r.ip)} (${escapeHtml(r.matchedBy)})</span>
          <span class="bar-meta">${escapeHtml(fmtRelTime(r.startedAt))} · ${escapeHtml(fmtDuration(r.activeMs))}</span>
        </button>
      `).join('')}</div>`
    : '<p class="panel-sub">No other sessions linked to this visitorId or hardware fingerprint.</p>';

  const timelineHtml = (d.timeline || []).map((ev) => {
    const offsetSec = Math.max(0, (ev.ts - baseTs) / 1000).toFixed(1);
    let extra = '';
    if (ev.kind === 'click' || ev.kind === 'rage_click') {
      const coordsTxt = ev.meta?.x != null ? ` (${Math.round(ev.meta.x * 100)}%, ${Math.round((ev.meta.dy ?? ev.meta.y) * 100)}%)` : '';
      extra = `${ev.meta?.section ? ` #${ev.meta.section}` : ''}${coordsTxt}${ev.meta?.href ? ` → ${ev.meta.href}` : ''}`;
    } else if (ev.kind === 'music_search') {
      extra = ` (${ev.meta?.data?.results ?? 0} results)`;
    } else if (ev.kind === 'montana_dwell') {
      extra = ` (${fmtDuration(ev.meta?.data?.ms || 0)})`;
    } else if (ev.kind === 'error') {
      extra = ev.meta?.source ? ` [${ev.meta.source}:${ev.meta.line || 0}]` : '';
    }
    return `
      <div class="tl-item">
        <span class="tl-offset">+${offsetSec}s</span>
        <span class="tl-kind tl-kind-${escapeHtml(ev.kind)}">${escapeHtml(ev.kind)}</span>
        <span class="tl-detail"><strong>${escapeHtml(ev.path)}</strong> ${escapeHtml(ev.detail)}${escapeHtml(extra)}</span>
      </div>
    `;
  }).join('');

  $('dossier-title').textContent = `${geoFull} · ${h.ip || s.ip} · ${s.sessionId}`;
  $('dossier-body').innerHTML = `
    <section class="dossier-section">
      <h3>Identity, Network &amp; Signals</h3>
      ${renderSpecCells(identitySpecs)}
    </section>

    <section class="dossier-section">
      <h3>Chronological Timeline (${plural(d.timeline?.length || 0, 'event')})</h3>
      <div class="timeline-list">${timelineHtml || '<p class="empty-state">No timeline events.</p>'}</div>
    </section>

    <section class="dossier-section">
      <h3>Section Dwell &amp; RUM</h3>
      ${sectionHtml}
      <div style="margin-top:0.55rem">
        ${renderSpecCells((d.pageviews || []).flatMap((pv) => [
          [`${pv.page.path} Vitals`, `TTFB ${fmtMs(pv.rum.ttfb)} · FCP ${fmtMs(pv.rum.fcp)} · LCP ${fmtMs(pv.rum.lcp)} · CLS ${fmtMs(pv.rum.cls, '')} · INP ${fmtMs(pv.rum.inp)}`],
          [`${pv.page.path} Fluid`, pv.rum.fluid ? `${pv.rum.fluid.avgFps ?? '—'} fps · ${pv.rum.fluid.qualityTier || '—'} · sim ${pv.rum.fluid.simW}×${pv.rum.fluid.simH} · dye ${pv.rum.fluid.dyeW}×${pv.rum.fluid.dyeH}` : 'No fluid report'],
        ]))}
      </div>
    </section>

    <section class="dossier-section">
      <h3>Hardware, Browser &amp; Headers</h3>
      ${renderSpecCells(hwSpecs)}
    </section>

    <section class="dossier-section">
      <h3>Correlated Sessions (Same Visitor or Hardware FP)</h3>
      ${relatedHtml}
    </section>

    <section class="dossier-section">
      <details>
        <summary class="btn btn-ghost">Inspect raw JSON payload (${plural(d.rawBatches?.length || 0, 'batch', 'batches')})</summary>
        <pre class="raw-json">${escapeHtml(JSON.stringify(d, null, 2))}</pre>
      </details>
    </section>
  `;

  $('dossier-body').querySelectorAll('[data-jump-session]').forEach((btn) => {
    btn.addEventListener('click', () => openDossier(btn.dataset.jumpSession, btn));
  });
}

async function handleExport() {
  try {
    const qs = new URLSearchParams({ period: appState.period, bots: appState.bots, format: 'export' });
    const data = await apiFetch(`/api/analytics-data?${qs.toString()}`);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yng-analytics-${appState.period}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    showBanner(error.message || 'Export failed.', true);
  }
}

function bindEvents() {
  syncIgnoreButtons();

  $('gate-ignore-btn')?.addEventListener('click', toggleBrowserIgnore);
  $('btn-ignore')?.addEventListener('click', toggleBrowserIgnore);

  $('auth-reveal-btn')?.addEventListener('click', () => {
    const input = $('auth-key-input');
    const btn = $('auth-reveal-btn');
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    btn.textContent = showing ? 'Show key' : 'Hide key';
  });

  $('auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('auth-key-input').value.trim();
    if (!key) return;
    const submitBtn = $('auth-submit');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Verifying...';
    $('auth-error').hidden = true;
    appState.key = key;

    try {
      const qs = new URLSearchParams({ period: appState.period, bots: appState.bots });
      const data = await apiFetch(`/api/analytics-data?${qs.toString()}`);
      saveStoredKey(key, Boolean($('auth-remember').checked));
      $('auth-key-input').value = '';
      appState.data = data;
      showConsole();
      renderAll();
      const nowStr = new Date().toLocaleTimeString('en-US', { hour12: false });
      updateStatusBar(data, nowStr);
    } catch (error) {
      appState.key = '';
      showAuthGate(error.message || 'Authentication failed.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Unlock console';
    }
  });

  document.querySelectorAll('[data-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.period = btn.dataset.period;
      document.querySelectorAll('[data-period]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      loadDashboard();
    });
  });

  document.querySelectorAll('[data-bots]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.bots = btn.dataset.bots;
      document.querySelectorAll('[data-bots]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      loadDashboard();
    });
  });

  $('btn-refresh')?.addEventListener('click', () => loadDashboard({ fresh: true }));
  $('btn-export')?.addEventListener('click', handleExport);
  $('btn-lock')?.addEventListener('click', () => {
    appState.key = '';
    appState.data = null;
    clearStoredKey();
    showAuthGate();
  });

  // Mini toggle groups
  document.querySelectorAll('[data-geo-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.geoTab = btn.dataset.geoTab;
      document.querySelectorAll('[data-geo-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderGeoList();
    });
  });

  document.querySelectorAll('[data-ref-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.refTab = btn.dataset.refTab;
      document.querySelectorAll('[data-ref-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderRefList();
    });
  });

  document.querySelectorAll('[data-music-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.musicTab = btn.dataset.musicTab;
      document.querySelectorAll('[data-music-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderMusicContent();
    });
  });

  document.querySelectorAll('[data-tech-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.techTab = btn.dataset.techTab;
      document.querySelectorAll('[data-tech-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderTechList();
    });
  });

  // Click heatmap controls
  $('heatmap-page-select')?.addEventListener('change', (e) => {
    appState.heatmapPage = e.target.value;
    drawClickHeatmap();
  });

  document.querySelectorAll('[data-coord-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.coordMode = btn.dataset.coordMode;
      document.querySelectorAll('[data-coord-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      drawClickHeatmap();
    });
  });

  // Session search & sort
  $('session-search')?.addEventListener('input', (e) => {
    appState.sessionQuery = e.target.value;
    renderSessionsTable();
  });

  $('session-sort')?.addEventListener('change', (e) => {
    appState.sessionSort = e.target.value;
    renderSessionsTable();
  });

  $('session-filter-clear')?.addEventListener('click', () => setSessionFilter(null));

  // Drawer controls
  $('dossier-close')?.addEventListener('click', closeDossier);
  $('dossier-backdrop')?.addEventListener('click', closeDossier);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('dossier-drawer').hidden) {
      closeDossier();
    }
  });

  // Purge dialog
  const purgeDialog = $('purge-dialog');
  $('btn-purge')?.addEventListener('click', () => {
    $('purge-status').hidden = true;
    purgeDialog.showModal();
  });
  $('purge-cancel')?.addEventListener('click', () => purgeDialog.close());
  $('purge-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const beforeDays = parseInt($('purge-days-input').value, 10);
    const confirmBtn = $('purge-confirm');
    confirmBtn.disabled = true;
    try {
      const res = await apiFetch('/api/analytics-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'purge', beforeDays }),
      });
      purgeDialog.close();
      showBanner(`Purged ${fmtNum(res.deletedCount)} event batch(es) older than ${res.cutoffDate}.`);
      await loadDashboard({ fresh: true });
    } catch (error) {
      const st = $('purge-status');
      st.textContent = error.message || 'Purge failed.';
      st.hidden = false;
    } finally {
      confirmBtn.disabled = false;
    }
  });

  bindTimelineHover();
  bindClickHeatmapHover();

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (appState.data) {
        renderTimelineChart(appState.data.timeseries);
        drawClickHeatmap();
      }
    }, 120);
  });
}

function boot() {
  bindEvents();
  const saved = getStoredKey();
  if (saved) {
    appState.key = saved;
    loadDashboard();
  } else {
    showAuthGate();
  }
}

boot();
