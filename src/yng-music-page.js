import './styles/music-page.css';
import { createTrackLoader } from './js/audio/track-loader.js';
import { initFluidSimulation } from './js/webgl/FluidSimulation.js';

const list = document.getElementById('music-list');
const search = document.getElementById('music-search');
const sort = document.getElementById('music-sort');
const favoritesFilter = document.getElementById('music-favorites-filter');
const count = document.getElementById('music-count');
const summary = document.getElementById('music-summary');
const playerToggle = document.getElementById('music-player-toggle');
const playerPrevious = document.getElementById('music-player-previous');
const playerNext = document.getElementById('music-player-next');
const playerShuffle = document.getElementById('music-player-shuffle');
const playerFavorite = document.getElementById('music-player-favorite');
const playerTitle = document.getElementById('music-player-title');
const playerMeta = document.getElementById('music-player-meta');
const playerCurrent = document.getElementById('music-player-current');
const playerDuration = document.getElementById('music-player-duration');
const playerProgress = document.getElementById('music-player-progress');
const visualizer = document.getElementById('music-visualizer');
const spectrogramCanvas = document.getElementById('music-spectrogram-canvas');
const scopeCanvas = document.getElementById('music-scope-canvas');
const spectrumCanvas = document.getElementById('music-spectrum-canvas');
const upload = document.getElementById('music-upload');
const uploadInput = document.getElementById('music-upload-input');
const uploadButton = document.getElementById('music-upload-button');
const uploadStatus = document.getElementById('music-upload-status');
const uploadProgressBar = document.getElementById('music-upload-progress-bar');
const pagination = document.getElementById('music-pagination');
const pagePrevious = document.getElementById('music-page-previous');
const pageNext = document.getElementById('music-page-next');
const pageStatus = document.getElementById('music-page-status');

let tracks = [];
let visibleTracks = tracks;
let trackGroups = [];
let visibleGroups = [];
let trackById = new Map();
let groupByTrackId = new Map();
let pendingUploadGroup = null;
let pendingUploadPickerOpen = false;
let showFavoritesOnly = false;
const expandedGroups = new Set();
const collapsedGroups = new Set();
const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'none';
playerProgress.style.setProperty('--player-progress', '0%');

const VISUALIZER_ACTIVE_FRAME_MS = 33;
const VISUALIZER_IDLE_FRAME_MS = 80;
const VISUALIZER_DPR_LIMIT = 2;
const SPECTRUM_CELLS = 84;
const MOBILE_GROUPS_PER_PAGE = 6;
const DESKTOP_GROUPS_PER_PAGE = 10;
const PREVIOUS_TRACK_THRESHOLD_SEC = 3;
const FAVORITES_STORAGE_KEY = 'yngMusicFavoriteTracks';
const FAVORITES_ACCESS_KEY = 'yngMusicFavoritesKey';
const FALLBACK_TRACK_ARTWORK_URLS = [
  '/assets/img/music/yng-music-placeholder-asphalt-rupture.webp',
  '/assets/img/music/yng-music-placeholder-blue-static.webp',
  '/assets/img/music/yng-music-placeholder-burned-negative.webp',
  '/assets/img/music/yng-music-placeholder-signal-collapse.webp',
  '/assets/img/music/yng-music-placeholder-v2.webp',
  '/assets/img/music/yng-music-placeholder.webp',
];

const UPLOAD_CONTENT_TYPES = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  wave: 'audio/wav',
};

const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const mobileLayoutQuery = window.matchMedia?.('(max-width: 760px)');

let currentTrack = null;
let previousActiveTrackId = null;
let playToken = 0;
let isBuffering = false;
let downloadFraction = 0;
let playerErrorMessage = '';
let isSeeking = false;
let isUploading = false;
let uploadDragDepth = 0;
let audioContext = null;
let audioSourceNode = null;
let analyserNode = null;
let visualizerRaf = 0;
let visualizerLastFrame = 0;
let visualizerError = '';
let visualizerUnsupported = false;
let visualizerStaticRendered = false;
let visualizerInView = true;
let visualizerNeedsResize = true;
let visualizerStateKey = '';
let catalogLoaded = false;
let searchRenderRaf = 0;
let currentGroupPage = 0;
let lastPageSize = mobileLayoutQuery?.matches ? MOBILE_GROUPS_PER_PAGE : DESKTOP_GROUPS_PER_PAGE;
let cachedTotalTrackDuration = 0;
let cachedTotalDurationSummary = '';
let lastFilteredTrackCount = 0;
let lastFilteredDurationLabel = '';
let favoriteMutationVersion = 0;
let favoriteSyncQueue = Promise.resolve();
let favoriteRemoteLoaded = false;
let favoriteRemoteExists = false;
const shuffleRankByTrackId = new Map();

const spectrumGradientCache = {
  height: 0,
  live: null,
  idle: null,
};

const visualizerContexts = {
  spectrogram: spectrogramCanvas?.getContext('2d', { alpha: false }),
  scope: scopeCanvas?.getContext('2d', { alpha: false }),
  spectrum: spectrumCanvas?.getContext('2d', { alpha: false }),
};

const visualizerSizes = {
  spectrogram: {},
  scope: {},
  spectrum: {},
};

const visualizerBuffers = {
  freq: null,
  time: null,
  timeByte: null,
};

const spectrumMotion = {
  raw: new Float32Array(SPECTRUM_CELLS).fill(0.06),
  smoothed: new Float32Array(SPECTRUM_CELLS).fill(0.06),
  positions: new Float32Array(SPECTRUM_CELLS).fill(0.06),
  previous: new Float32Array(SPECTRUM_CELLS).fill(0.06),
  lastTimestamp: 0,
};

let trackMetaById = new Map();
let trackSearchTextById = new Map();

const favoriteTrackIds = new Set(readFavoriteTrackIds());

const trackLoader = createTrackLoader({
  onState: (track, state) => {
    if (track?.id !== currentTrack?.id) return;
    setBuffering(state === 'buffering' || state === 'rebuffering');
    if (state === 'suspended') updatePlaybackState();
  },
  onProgress: (track, info) => {
    if (track?.id !== currentTrack?.id) return;
    updateDownloadProgress(info.fraction);
  },
  onFilled: (track) => {
    // The current track is fully local; the connection is free for the next one.
    if (track?.id === currentTrack?.id) prefetchUpcoming();
  },
});

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

function currentSortMode() {
  return sort?.value || 'shuffle';
}

function shuffleRank(track) {
  const id = String(track.id);
  if (!shuffleRankByTrackId.has(id)) shuffleRankByTrackId.set(id, Math.random());
  return shuffleRankByTrackId.get(id);
}

function trackUploadedTimestamp(track) {
  const timestamp = Date.parse(track.uploadedAt || track.modifiedAt || track.createdAt || '');
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function compareTrackTitle(a, b) {
  return String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' })
    || String(a.fileName || '').localeCompare(String(b.fileName || ''), undefined, { sensitivity: 'base' })
    || String(a.id || '').localeCompare(String(b.id || ''));
}

function sortTracks(nextTracks) {
  const mode = currentSortMode();
  return [...nextTracks].sort((a, b) => {
    if (mode === 'shuffle') return shuffleRank(a) - shuffleRank(b);
    if (mode === 'title') return compareTrackTitle(a, b);

    const dateDelta = mode === 'oldest'
      ? trackUploadedTimestamp(a) - trackUploadedTimestamp(b)
      : trackUploadedTimestamp(b) - trackUploadedTimestamp(a);
    return dateDelta || compareTrackTitle(a, b);
  });
}

function rebuildTrackNumbers() {
  trackById = new Map(tracks.map(track => [track.id, track]));
  trackMetaById = new Map(tracks.map(track => [track.id, buildTrackMeta(track)]));
  trackSearchTextById = new Map(tracks.map(track => [track.id, [
    track.title,
    track.fileName,
    track.groupTitle,
  ].filter(Boolean).join(' ').toLowerCase()]));
  cachedTotalTrackDuration = totalTrackDuration(tracks);
  cachedTotalDurationSummary = formatDurationSummary(cachedTotalTrackDuration);
  trackGroups = buildTrackGroups(tracks);
  groupByTrackId = new Map(trackGroups.flatMap(group => group.tracks.map(track => [track.id, group])));
}

function normalizeGroupText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function similarTrackKey(track) {
  const rawTitle = track.groupTitle || track.title || track.fileName || '';
  const withoutExtension = String(rawTitle).replace(/\.[a-z0-9]+$/i, '');
  let base = withoutExtension.trim();

  let previous = '';
  while (base !== previous) {
    previous = base;
    base = base
      .replace(/\s+-\s*(?:alt|bounce|copy|export|final|master|mix|take|version|v)\s*\d*$/i, '')
      .replace(/([)\]])\s*(?:(?:alt|bounce|copy|export|final|master|mix|take|version|v)\s*)?\d+$/i, '$1')
      .replace(/\s*\[[^\]]+\]\s*$/g, '')
      .replace(/\s*\([^)]*\)\s*$/g, '')
      .trim();
  }

  base = normalizeGroupText(base);
  if (/\p{L}/u.test(base)) {
    base = normalizeGroupText(base.replace(/\s*(?:alt|copy|final|master|mix|take|version|v)?\s*\d+$/i, ''));
  }

  return base.length >= 2 ? base : normalizeGroupText(withoutExtension);
}

function primaryTrackForGroup(groupTracks) {
  return [...groupTracks].sort((a, b) => (
    Number(Boolean(a.groupTitle)) - Number(Boolean(b.groupTitle))
    || a.title.length - b.title.length
    || a.title.localeCompare(b.title)
  ))[0];
}

function buildTrackGroups(nextTracks) {
  const groupsByKey = new Map();

  for (const track of nextTracks) {
    const key = similarTrackKey(track);
    groupsByKey.set(key, [...(groupsByKey.get(key) || []), track]);
  }

  return [...groupsByKey.entries()]
    .map(([key, groupTracks]) => {
      const groupTracksSorted = sortTracks(groupTracks);
      const primary = primaryTrackForGroup(groupTracksSorted);
      return {
        id: key,
        key,
        primary,
        tracks: [
          primary,
          ...groupTracksSorted.filter(track => track.id !== primary.id),
        ],
      };
    })
    .sort(compareTrackGroups);
}

function groupUploadedTimestamp(group) {
  const timestamps = group.tracks.map(trackUploadedTimestamp);
  return currentSortMode() === 'oldest' ? Math.min(...timestamps) : Math.max(...timestamps);
}

function compareTrackGroups(a, b) {
  const mode = currentSortMode();
  if (mode === 'shuffle') {
    return Math.min(...a.tracks.map(shuffleRank)) - Math.min(...b.tracks.map(shuffleRank));
  }
  if (mode === 'title') return compareTrackTitle(a.primary, b.primary);

  const dateDelta = mode === 'oldest'
    ? groupUploadedTimestamp(a) - groupUploadedTimestamp(b)
    : groupUploadedTimestamp(b) - groupUploadedTimestamp(a);
  return dateDelta || compareTrackTitle(a.primary, b.primary);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const rounded = Math.floor(seconds);
  const minutes = Math.floor(rounded / 60);
  const remainder = String(rounded % 60).padStart(2, '0');
  return `${minutes}:${remainder}`;
}

function trackDurationSeconds(track) {
  const seconds = Number(track?.durationSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function totalTrackDuration(nextTracks) {
  return nextTracks.reduce((sum, track) => sum + trackDurationSeconds(track), 0);
}

function formatDurationSummary(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';

  const rounded = Math.max(1, Math.round(seconds));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const remainingSeconds = rounded % 60;

  if (hours) return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes) return remainingSeconds && minutes < 10 ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`;
  return `${remainingSeconds}s`;
}

function setArchiveSummary() {
  summary.textContent = `${tracks.length} exported tracks${cachedTotalDurationSummary ? ` · ${cachedTotalDurationSummary} total` : ''}.`;
}

function formatUploadedDate(track) {
  const timestamp = trackUploadedTimestamp(track);
  return timestamp ? dateFormatter.format(new Date(timestamp)) : '';
}

function buildTrackMeta(track) {
  return [
    track.format.toUpperCase(),
    formatUploadedDate(track),
    track.duration,
    formatBytes(track.sizeBytes),
  ].filter(Boolean).join(' / ');
}

function trackMeta(track) {
  return trackMetaById.get(track.id) || buildTrackMeta(track);
}

function trackSubMeta(track) {
  return [track.format, formatUploadedDate(track)].filter(Boolean).join(' · ');
}

function fallbackTrackArtworkUrl(seed) {
  const value = String(seed || 'track');
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return FALLBACK_TRACK_ARTWORK_URLS[(hash >>> 0) % FALLBACK_TRACK_ARTWORK_URLS.length];
}

// audio.duration is Infinity while MediaSource streaming is still appending;
// prefer it only when finite, else fall back to the catalog duration.
function currentDuration(track = currentTrack) {
  if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
  return track?.durationSeconds || 0;
}

function activeTrackClock(track) {
  return `${formatClock(audio.currentTime)} / ${formatClock(currentDuration(track))}`;
}

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function readFavoriteTrackIds() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(FAVORITES_STORAGE_KEY) || '[]');
    return Array.isArray(stored) ? stored.filter(Boolean).map(String) : [];
  } catch {
    return [];
  }
}

function persistFavoriteTrackIds() {
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...favoriteTrackIds]));
    return true;
  } catch {
    return false;
  }
}

function isFavoriteTrack(trackId) {
  return favoriteTrackIds.has(String(trackId || ''));
}

function setFavoriteTrack(trackId, isFavorite) {
  const id = String(trackId || '');
  if (!id) return;
  if (isFavorite) favoriteTrackIds.add(id);
  else favoriteTrackIds.delete(id);
  favoriteMutationVersion += 1;
  persistFavoriteTrackIds();
  syncFavoriteButtons(id);
}

function replaceFavoriteTrackIds(trackIds) {
  favoriteTrackIds.clear();
  trackIds.filter(Boolean).map(String).forEach(trackId => favoriteTrackIds.add(trackId));
  persistFavoriteTrackIds();
}

function setFavoriteSyncState(state) {
  const messages = {
    local: 'Show favorites · saved on this browser',
    syncing: 'Show favorites · syncing',
    synced: 'Show favorites · synced',
    error: 'Show favorites · sync failed; saved on this browser',
  };
  favoritesFilter.title = messages[state] || messages.local;
  favoritesFilter.dataset.syncState = state;
}

async function loadFavoriteTrackIds() {
  const mutationVersion = favoriteMutationVersion;
  try {
    const response = await fetch('/api/music-favorites', { cache: 'no-store' });
    if (!response.ok) throw new Error('Favorites could not be loaded.');
    const stored = await response.json();
    favoriteRemoteLoaded = true;
    favoriteRemoteExists = Boolean(stored.updatedAt);
    if (favoriteRemoteExists && mutationVersion === favoriteMutationVersion) {
      replaceFavoriteTrackIds(Array.isArray(stored.trackIds) ? stored.trackIds : []);
      render();
      syncActiveRows();
    }
    setFavoriteSyncState(favoriteRemoteExists ? 'synced' : 'local');
  } catch {
    favoriteRemoteLoaded = false;
    setFavoriteSyncState('error');
  }
}

async function writeFavoriteTrackIds(key) {
  setFavoriteSyncState('syncing');
  const response = await fetch('/api/music-favorites', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-yng-upload-key': key,
    },
    body: JSON.stringify({ trackIds: [...favoriteTrackIds] }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) window.localStorage.removeItem(FAVORITES_ACCESS_KEY);
    throw new Error(payload.error || 'Favorites could not be saved.');
  }
  favoriteRemoteExists = true;
  setFavoriteSyncState('synced');
}

function savedFavoriteKey() {
  try {
    return window.localStorage.getItem(FAVORITES_ACCESS_KEY) || '';
  } catch {
    return '';
  }
}

function queueFavoriteSync(key) {
  if (!key) {
    setFavoriteSyncState('local');
    return;
  }
  favoriteSyncQueue = favoriteSyncQueue
    .catch(() => {})
    .then(() => favoriteStateReady)
    .then(() => {
      if (!favoriteRemoteLoaded) {
        setFavoriteSyncState('error');
        return;
      }
      return writeFavoriteTrackIds(key);
    })
    .catch(() => setFavoriteSyncState('error'));
}

function toggleFavorite(trackId, triggerButton = null) {
  const key = savedFavoriteKey();
  const shouldRestoreFocus = Boolean(triggerButton && document.activeElement === triggerButton);
  setFavoriteTrack(trackId, !isFavoriteTrack(trackId));

  if (showFavoritesOnly) {
    render();
    syncActiveRows();
    if (shouldRestoreFocus) {
      const escapedId = CSS.escape(String(trackId || ''));
      const nextFocusTarget = list.querySelector(`.music-track-favorite[data-track-id="${escapedId}"]`)
        || list.querySelector('.music-track-favorite')
        || favoritesFilter;
      nextFocusTarget?.focus({ preventScroll: true });
    }
  } else {
    updateCountText();
    syncActiveRows();
  }

  queueFavoriteSync(key);
}

function syncFavoriteButtons(trackId) {
  list.querySelectorAll(`.music-track-favorite[data-track-id="${CSS.escape(trackId)}"]`).forEach((button) => {
    const isFavorite = isFavoriteTrack(trackId);
    button.classList.toggle('is-favorite', isFavorite);
    button.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
    button.title = isFavorite ? 'Remove favorite' : 'Favorite track';
    button.setAttribute('aria-label', `${isFavorite ? 'Remove favorite' : 'Favorite'} ${trackById.get(trackId)?.title || 'track'}`);
  });
  syncPlayerFavorite();
}

function syncPlayerFavorite() {
  const hasTrack = Boolean(currentTrack);
  const isFavorite = hasTrack && isFavoriteTrack(currentTrack.id);
  const label = hasTrack
    ? `${isFavorite ? 'Remove favorite' : 'Favorite'} ${currentTrack.title}`
    : 'Select a track to favorite';
  playerFavorite.disabled = !hasTrack;
  playerFavorite.classList.toggle('is-favorite', isFavorite);
  playerFavorite.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
  playerFavorite.setAttribute('aria-label', label);
  playerFavorite.title = label;
}

function syncVisualizerCanvas(canvas, ctx, sizeRef, shouldMeasure) {
  if (!shouldMeasure && sizeRef.width && sizeRef.height) {
    return { width: sizeRef.width, height: sizeRef.height, resized: false };
  }

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, VISUALIZER_DPR_LIMIT);
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  const resized = (
    sizeRef.width !== width
    || sizeRef.height !== height
    || sizeRef.dpr !== dpr
  );

  if (resized) {
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    sizeRef.width = width;
    sizeRef.height = height;
    sizeRef.dpr = dpr;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (resized) ctx.clearRect(0, 0, width, height);
  return { width, height, resized };
}

function readTimeDomain(analyser, floatBuffer, byteBuffer) {
  if (analyser.getFloatTimeDomainData) {
    analyser.getFloatTimeDomainData(floatBuffer);
    return floatBuffer;
  }

  analyser.getByteTimeDomainData(byteBuffer);
  for (let i = 0; i < byteBuffer.length; i += 1) {
    floatBuffer[i] = (byteBuffer[i] - 128) / 128;
  }
  return floatBuffer;
}

function frequencyBandValue(freqData, fromRatio, toRatio) {
  if (!freqData?.length) return 0;

  const start = Math.max(1, Math.floor(freqData.length * fromRatio));
  const end = Math.max(start + 1, Math.floor(freqData.length * toRatio));
  let sum = 0;
  for (let index = start; index < Math.min(end, freqData.length); index += 1) {
    sum += freqData[index] / 255;
  }
  return clamp(sum / Math.max(1, end - start));
}

function drawVisualizerGrid(ctx, width, height, accent = 0) {
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, `rgba(${12 + accent * 26}, ${15 + accent * 18}, ${14 + accent * 8}, 0.96)`);
  gradient.addColorStop(1, 'rgba(4, 5, 5, 0.96)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = `rgba(255, 255, 240, ${0.045 + accent * 0.045})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const verticalStep = Math.max(32, width / 6);
  for (let x = 0; x <= width; x += verticalStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  const horizontalStep = Math.max(24, height / 4);
  for (let y = 0; y <= height; y += horizontalStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
}

function prefersReducedMotion() {
  return Boolean(reducedMotionQuery?.matches);
}

function drawStaticIdleSpectrogram(ctx, width, height) {
  drawVisualizerGrid(ctx, width, height, 0);
  for (let x = 0; x < width; x += 4) {
    const drift = (Math.sin(x * 0.03) + 1) / 2;
    for (let y = 0; y < height; y += 2) {
      const tone = (Math.sin(y * 0.08 + x * 0.02) + 1) / 2;
      const value = 0.04 + tone * 0.08 + drift * 0.035;
      ctx.fillStyle = `rgba(${42 + value * 160}, ${62 + value * 210}, ${70 + value * 160}, ${0.12 + value})`;
      ctx.fillRect(x, y, 4, 2);
    }
  }
}

function drawIdleSpectrogram(ctx, canvas, width, height, timestamp) {
  ctx.drawImage(canvas, -1, 0, width, height);
  const drift = (Math.sin(timestamp / 900) + 1) / 2;
  for (let y = 0; y < height; y += 1) {
    const tone = (Math.sin(y * 0.08 + timestamp / 700) + 1) / 2;
    const value = 0.04 + tone * 0.08 + drift * 0.035;
    ctx.fillStyle = `rgba(${42 + value * 160}, ${62 + value * 210}, ${70 + value * 160}, ${0.12 + value})`;
    ctx.fillRect(width - 1, y, 1, 1);
  }
}

function drawSpectrogram(ctx, canvas, freqData, width, height, energy) {
  ctx.drawImage(canvas, -1, 0, width, height);
  const maxIndex = freqData.length - 1;
  for (let y = 0; y < height; y += 1) {
    const ratio = 1 - (y / Math.max(1, height - 1));
    const curved = ratio * ratio * ratio;
    const index = Math.min(maxIndex, Math.floor(curved * maxIndex));
    const value = Math.pow(freqData[index] / 255, 1.16);
    const hue = 190 - value * 145 + energy * 22;
    const light = 9 + value * 64;
    const alpha = 0.22 + value * 0.78;
    ctx.fillStyle = `hsla(${hue}, 92%, ${light}%, ${alpha})`;
    ctx.fillRect(width - 1, y, 1, 1);
  }
}

function drawScope(ctx, data, width, height, energy, timestamp, isLive) {
  drawVisualizerGrid(ctx, width, height, energy);

  const mid = height * 0.52;
  ctx.strokeStyle = 'rgba(255, 255, 240, 0.1)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(width, mid);
  ctx.stroke();

  const sampleCount = data?.length || 192;
  const step = Math.max(1, Math.floor(sampleCount / Math.max(120, width)));
  const amplitude = isLive ? 0.84 : 0.18;
  ctx.lineWidth = isLive ? 1.65 : 1.2;
  ctx.strokeStyle = isLive ? 'rgba(255, 241, 190, 0.92)' : 'rgba(255, 255, 240, 0.32)';
  ctx.shadowColor = isLive ? 'rgba(116, 240, 210, 0.48)' : 'rgba(255, 255, 240, 0.12)';
  ctx.shadowBlur = isLive ? 12 + energy * 18 : 5;
  ctx.beginPath();

  for (let i = 0; i < sampleCount; i += step) {
    const sample = isLive
      ? data[i]
      : Math.sin((i / sampleCount) * Math.PI * 4 + timestamp / 620) * 0.32;
    const x = (i / Math.max(1, sampleCount - 1)) * width;
    const y = mid - sample * height * amplitude * 0.42;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }

  ctx.stroke();
  ctx.shadowBlur = 0;
}

function sampleLogSpectrum(freqData, timestamp, isLive) {
  const { raw, smoothed } = spectrumMotion;

  if (!isLive || !freqData?.length) {
    for (let index = 0; index < raw.length; index += 1) {
      const position = index / Math.max(1, raw.length - 1);
      const firstWave = Math.max(0, Math.sin(index * 0.38 + timestamp / 520));
      const secondWave = Math.max(0, Math.sin(index * 0.13 - timestamp / 880));
      raw[index] = 0.055 + firstWave * 0.085 + secondWave * 0.045 + position * 0.015;
      smoothed[index] += (raw[index] - smoothed[index]) * 0.12;
    }
    return;
  }

  const sampleRate = audioContext?.sampleRate || 48000;
  const fftSize = analyserNode?.fftSize || freqData.length * 2;
  const hzPerBin = sampleRate / fftSize;
  const minFrequency = 28;
  const maxFrequency = Math.min(18000, sampleRate * 0.48);
  const frequencyRatio = maxFrequency / minFrequency;

  for (let index = 0; index < raw.length; index += 1) {
    const startFrequency = minFrequency * frequencyRatio ** (index / raw.length);
    const endFrequency = minFrequency * frequencyRatio ** ((index + 1) / raw.length);
    const startBin = Math.max(1, Math.floor(startFrequency / hzPerBin));
    const endBin = Math.max(startBin + 1, Math.ceil(endFrequency / hzPerBin));
    let peak = 0;

    for (let bin = startBin; bin < Math.min(endBin, freqData.length); bin += 1) {
      peak = Math.max(peak, freqData[bin]);
    }

    const next = Math.pow(peak / 255, 1.18);
    raw[index] = next;
    const response = next > smoothed[index] ? 0.58 : 0.13;
    smoothed[index] += (next - smoothed[index]) * response;
  }
}

function stepSpectrumString(timestamp) {
  const state = spectrumMotion;
  const elapsed = state.lastTimestamp ? (timestamp - state.lastTimestamp) / 1000 : 0.033;
  const total = clamp(elapsed, 0.008, 0.06);
  state.lastTimestamp = timestamp;
  const substeps = Math.max(1, Math.min(3, Math.ceil(total / 0.018)));
  const step = total / substeps;
  const stepSquared = step * step;

  for (let pass = 0; pass < substeps; pass += 1) {
    for (let index = 0; index < state.positions.length; index += 1) {
      const position = state.positions[index];
      const left = state.positions[index > 0 ? index - 1 : index];
      const right = state.positions[index < state.positions.length - 1 ? index + 1 : index];
      const acceleration = (
        118 * (state.smoothed[index] - position)
        + 260 * (left + right - 2 * position)
      );
      const next = position + (position - state.previous[index]) * 0.88 + acceleration * stepSquared;
      state.previous[index] = position;
      state.positions[index] = Number.isFinite(next) ? clamp(next, 0, 1.08) : state.smoothed[index];
    }
  }
}

function traceSpectrum(ctx, values, width, height) {
  const baseline = height - 1;
  ctx.beginPath();
  for (let index = 0; index < values.length; index += 1) {
    const x = (index / Math.max(1, values.length - 1)) * width;
    const value = clamp(values[index]);
    const y = baseline - value * height * 0.82;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function getSpectrumGradient(ctx, height, isLive) {
  if (spectrumGradientCache.height !== height || !spectrumGradientCache.live || !spectrumGradientCache.idle) {
    const liveGradient = ctx.createLinearGradient(0, 0, 0, height);
    liveGradient.addColorStop(0, 'rgba(251, 73, 52, 0.48)');
    liveGradient.addColorStop(0.58, 'rgba(214, 93, 14, 0.3)');
    liveGradient.addColorStop(1, 'rgba(214, 93, 14, 0.025)');

    const idleGradient = ctx.createLinearGradient(0, 0, 0, height);
    idleGradient.addColorStop(0, 'rgba(251, 73, 52, 0.2)');
    idleGradient.addColorStop(0.58, 'rgba(214, 93, 14, 0.13)');
    idleGradient.addColorStop(1, 'rgba(214, 93, 14, 0.025)');

    spectrumGradientCache.height = height;
    spectrumGradientCache.live = liveGradient;
    spectrumGradientCache.idle = idleGradient;
  }
  return isLive ? spectrumGradientCache.live : spectrumGradientCache.idle;
}

function drawSpectrum(ctx, freqData, width, height, energy, timestamp, isLive, staticIdle = false) {
  sampleLogSpectrum(freqData, timestamp, isLive);
  if (staticIdle) {
    spectrumMotion.smoothed.set(spectrumMotion.raw);
    spectrumMotion.positions.set(spectrumMotion.raw);
    spectrumMotion.previous.set(spectrumMotion.raw);
  } else {
    stepSpectrumString(timestamp);
  }

  ctx.fillStyle = '#1d2021';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(235, 219, 178, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const frequency of [100, 1000, 10000]) {
    const x = (Math.log(frequency / 28) / Math.log(18000 / 28)) * width;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (const level of [0.25, 0.5, 0.75]) {
    const y = height - level * height;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  traceSpectrum(ctx, spectrumMotion.raw, width, height);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fillStyle = `rgba(214, 93, 14, ${isLive ? 0.16 + energy * 0.12 : 0.08})`;
  ctx.fill();

  traceSpectrum(ctx, spectrumMotion.positions, width, height);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fillStyle = getSpectrumGradient(ctx, height, isLive);
  ctx.fill();

  ctx.save();
  ctx.shadowColor = `rgba(214, 93, 14, ${isLive ? 0.78 : 0.34})`;
  ctx.shadowBlur = isLive ? 7 + energy * 9 : 4;
  ctx.strokeStyle = isLive ? '#ebdbb2' : 'rgba(235, 219, 178, 0.56)';
  ctx.lineWidth = isLive ? 1.65 : 1.2;
  traceSpectrum(ctx, spectrumMotion.positions, width, height);
  ctx.stroke();
  ctx.restore();
}

function isVisualizerLive() {
  return Boolean(
    analyserNode
    && currentTrack
    && !audio.paused
    && !audio.ended
    && !visualizerError
    && document.visibilityState !== 'hidden'
  );
}

function updateVisualizerState(live = isVisualizerLive()) {
  if (!visualizer) return;

  let label = 'Idle';
  if (visualizerError) label = 'Offline';
  else if (live) label = 'Live';
  else if (currentTrack && audio.paused) label = 'Paused';
  else if (currentTrack) label = 'Ready';

  const stateKey = `${label}:${Boolean(currentTrack)}:${Boolean(visualizerError)}`;
  if (stateKey === visualizerStateKey) return;
  visualizerStateKey = stateKey;

  visualizer.classList.toggle('is-live', live);
  visualizer.classList.toggle('has-track', Boolean(currentTrack));
  visualizer.classList.toggle('is-offline', Boolean(visualizerError));
  visualizer.setAttribute('aria-label', `Audio visualizer: ${label}`);
}

function createAnalyser() {
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 2048;
  analyser.minDecibels = -90;
  analyser.maxDecibels = -14;
  analyser.smoothingTimeConstant = 0.82;
  return analyser;
}

function connectVisualizerSource(sourceNode, mode) {
  analyserNode = createAnalyser();
  audioSourceNode = sourceNode;
  audioSourceNode.connect(analyserNode);

  if (mode === 'media-element') analyserNode.connect(audioContext.destination);
}

async function ensureVisualizerAudio() {
  if (!visualizer || visualizerUnsupported) return false;

  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) {
    visualizerUnsupported = true;
    visualizerError = 'Web Audio unavailable';
    updateVisualizerState(false);
    return false;
  }

  visualizerError = '';

  try {
    if (!audioContext) {
      audioContext = new AudioContextConstructor();
    }

    if (audioContext.state === 'suspended' || audioContext.state === 'interrupted') {
      await audioContext.resume();
    }

    if (analyserNode) return true;
    if (audioSourceNode) {
      connectVisualizerSource(audioSourceNode, 'media-element');
      return true;
    }

    const captureStream = audio.captureStream || audio.mozCaptureStream;
    if (typeof captureStream === 'function') {
      const playbackStream = captureStream.call(audio);
      if (playbackStream?.getAudioTracks?.().length) {
        connectVisualizerSource(audioContext.createMediaStreamSource(playbackStream), 'playback-stream');
        return true;
      }
    }

    connectVisualizerSource(audioContext.createMediaElementSource(audio), 'media-element');
    return true;
  } catch {
    visualizerError = 'Analyzer unavailable';
    updateVisualizerState(false);
    return false;
  }
}

async function startVisualizerPlayback() {
  if (!currentTrack) return false;

  const canAnalyze = await ensureVisualizerAudio();
  updateVisualizerState();
  syncVisualizerLoop();
  return canAnalyze;
}

function pauseVisualizerPlayback() {
  updateVisualizerState();
  syncVisualizerLoop();
}

function drawVisualizerFrame(timestamp = 0) {
  if (!spectrogramCanvas || !scopeCanvas || !spectrumCanvas) return;

  const spectrogramCtx = visualizerContexts.spectrogram;
  const scopeCtx = visualizerContexts.scope;
  const spectrumCtx = visualizerContexts.spectrum;
  if (!spectrogramCtx || !scopeCtx || !spectrumCtx) return;

  const shouldMeasure = visualizerNeedsResize;
  const spectrogramSize = syncVisualizerCanvas(spectrogramCanvas, spectrogramCtx, visualizerSizes.spectrogram, shouldMeasure);
  const scopeSize = syncVisualizerCanvas(scopeCanvas, scopeCtx, visualizerSizes.scope, shouldMeasure);
  const spectrumSize = syncVisualizerCanvas(spectrumCanvas, spectrumCtx, visualizerSizes.spectrum, shouldMeasure);
  visualizerNeedsResize = false;
  const live = isVisualizerLive();
  updateVisualizerState(live);

  if (!live) {
    if (prefersReducedMotion()) {
      drawStaticIdleSpectrogram(spectrogramCtx, spectrogramSize.width, spectrogramSize.height);
      drawScope(scopeCtx, null, scopeSize.width, scopeSize.height, 0, 0, false);
      drawSpectrum(spectrumCtx, null, spectrumSize.width, spectrumSize.height, 0, 0, false, true);
      visualizerStaticRendered = true;
      return;
    }
    visualizerStaticRendered = false;
    drawIdleSpectrogram(spectrogramCtx, spectrogramCanvas, spectrogramSize.width, spectrogramSize.height, timestamp);
    drawScope(scopeCtx, null, scopeSize.width, scopeSize.height, 0, timestamp, false);
    drawSpectrum(spectrumCtx, null, spectrumSize.width, spectrumSize.height, 0, timestamp, false);
    return;
  }

  visualizerStaticRendered = false;
  if (!visualizerBuffers.freq || visualizerBuffers.freq.length !== analyserNode.frequencyBinCount) {
    visualizerBuffers.freq = new Uint8Array(analyserNode.frequencyBinCount);
  }
  if (!visualizerBuffers.time || visualizerBuffers.time.length !== analyserNode.fftSize) {
    visualizerBuffers.time = new Float32Array(analyserNode.fftSize);
    visualizerBuffers.timeByte = new Uint8Array(analyserNode.fftSize);
  }

  analyserNode.getByteFrequencyData(visualizerBuffers.freq);
  const timeData = readTimeDomain(analyserNode, visualizerBuffers.time, visualizerBuffers.timeByte);
  const lowEnergy = frequencyBandValue(visualizerBuffers.freq, 0.005, 0.08);
  const midEnergy = frequencyBandValue(visualizerBuffers.freq, 0.08, 0.34);
  const energy = clamp(lowEnergy * 0.75 + midEnergy * 0.25);

  drawSpectrogram(
    spectrogramCtx,
    spectrogramCanvas,
    visualizerBuffers.freq,
    spectrogramSize.width,
    spectrogramSize.height,
    energy,
  );
  drawScope(scopeCtx, timeData, scopeSize.width, scopeSize.height, energy, timestamp, true);
  drawSpectrum(spectrumCtx, visualizerBuffers.freq, spectrumSize.width, spectrumSize.height, energy, timestamp, true);
}

function shouldRunVisualizerLoop() {
  if (document.visibilityState === 'hidden' || !visualizerInView) return false;
  if (prefersReducedMotion() && !isVisualizerLive()) return false;
  return true;
}

function runVisualizerFrame(timestamp) {
  visualizerRaf = 0;
  if (!shouldRunVisualizerLoop()) return;

  const frameMs = isVisualizerLive() ? VISUALIZER_ACTIVE_FRAME_MS : VISUALIZER_IDLE_FRAME_MS;
  if (timestamp - visualizerLastFrame >= frameMs) {
    visualizerLastFrame = timestamp;
    drawVisualizerFrame(timestamp);
  }
  visualizerRaf = requestAnimationFrame(runVisualizerFrame);
}

function syncVisualizerLoop() {
  if (document.visibilityState === 'hidden' || !visualizerInView) {
    if (visualizerRaf) cancelAnimationFrame(visualizerRaf);
    visualizerRaf = 0;
    return;
  }
  if (prefersReducedMotion() && !isVisualizerLive()) {
    if (visualizerRaf) cancelAnimationFrame(visualizerRaf);
    visualizerRaf = 0;
    if (!visualizerStaticRendered || visualizerNeedsResize) {
      drawVisualizerFrame(0);
    }
    return;
  }
  visualizerStaticRendered = false;
  if (!visualizerRaf) visualizerRaf = requestAnimationFrame(runVisualizerFrame);
}

function startVisualizerLoop() {
  if (!visualizer) return;
  syncVisualizerLoop();

  document.addEventListener('visibilitychange', syncVisualizerLoop);
  window.addEventListener('resize', () => {
    visualizerNeedsResize = true;
    syncVisualizerLoop();
  }, { passive: true });
  reducedMotionQuery?.addEventListener?.('change', () => {
    visualizerStaticRendered = false;
    syncVisualizerLoop();
  });

  if ('ResizeObserver' in window) {
    new ResizeObserver(() => {
      visualizerNeedsResize = true;
      if (prefersReducedMotion() && !isVisualizerLive()) syncVisualizerLoop();
    }).observe(visualizer);
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visualizerInView = entry.isIntersecting;
      syncVisualizerLoop();
    }, { rootMargin: '180px 0px' }).observe(visualizer);
  }
}

function setUploadStatus(message, progress = null) {
  uploadStatus.textContent = message;
  upload.classList.toggle('has-status', Boolean(message));
  upload.classList.toggle('has-progress', Number.isFinite(progress));
  if (uploadProgressBar) {
    const clamped = Number.isFinite(progress) ? clamp(progress, 0, 1) : 0;
    uploadProgressBar.style.transform = `scaleX(${clamped})`;
  }
}

function groupLabel(group) {
  return group?.primary?.groupTitle || group?.primary?.title || 'group';
}

function groupElementId(group) {
  const slug = String(group.id || '')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '') || 'group';
  return `music-group-${slug}-${group.primary.id}`;
}

function uploadFormat(fileName) {
  const name = String(fileName || '');
  const dotIndex = name.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === name.length - 1) return '';
  return name.slice(dotIndex + 1).toLowerCase();
}

function clearPendingUploadGroup() {
  pendingUploadPickerOpen = false;
  if (!pendingUploadGroup) return;
  pendingUploadGroup = null;
  if (!isUploading) setUploadStatus('');
}

function openUploadPicker(group = null) {
  pendingUploadGroup = group;
  pendingUploadPickerOpen = true;
  if (group) setUploadStatus(`Choose audio for ${groupLabel(group)}.`);
  window.addEventListener('focus', () => {
    window.setTimeout(() => {
      if (pendingUploadPickerOpen && !isUploading && !uploadInput.files?.length) {
        clearPendingUploadGroup();
      }
    }, 300);
  }, { once: true });
  uploadInput.click();
}

function isUploadableAudio(file) {
  return Object.hasOwn(UPLOAD_CONTENT_TYPES, uploadFormat(file.name));
}

function uploadContentType(file) {
  const format = uploadFormat(file.name);
  return file.type || UPLOAD_CONTENT_TYPES[format] || 'application/octet-stream';
}

function uploadKey(promptLabel = 'Upload key') {
  const stored = window.localStorage.getItem('yngMusicUploadKey');
  if (stored) return stored;

  const value = window.prompt(promptLabel);
  if (value) window.localStorage.setItem('yngMusicUploadKey', value);
  return value;
}

async function sha256File(file) {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(hashBuffer)]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

function durationFromFile(file) {
  return new Promise((resolve) => {
    const preview = new Audio();
    const url = URL.createObjectURL(file);
    preview.preload = 'metadata';
    preview.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(preview.duration || 0);
    };
    preview.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
    preview.src = url;
  });
}

async function postUploadAction(body, key) {
  const response = await fetch('/api/music-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-yng-upload-key': key,
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) window.localStorage.removeItem('yngMusicUploadKey');
    throw new Error(payload.error || 'Upload failed.');
  }
  return payload;
}

function applyCatalog(catalog) {
  if (!catalog?.tracks?.length) return;
  catalogLoaded = true;
  tracks = sortTracks(catalog.tracks);
  rebuildTrackNumbers();
  setArchiveSummary();
  render();
  updatePlayerText(currentTrack);
  syncActiveRows();
  scheduleInitialWarmup();
}

// Pre-fill at most one non-WAV track once the page settles, keeping cold-visit
// bandwidth light while making an immediate click snappy.
const WARMUP_CANDIDATE_COUNT = 6;
function scheduleInitialWarmup() {
  const start = () => {
    const pool = trackGroups.slice(0, WARMUP_CANDIDATE_COUNT).map(group => group.primary);
    trackLoader.warmup(pool);
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(start, { timeout: 4000 });
  } else {
    window.setTimeout(start, 1500);
  }
}

function putFileWithProgress(url, headers, file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    Object.entries(headers || {}).forEach(([name, value]) => request.setRequestHeader(name, value));

    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error(`S3 upload failed for ${file.name}.`));
    };
    request.onerror = () => reject(new Error(`S3 upload failed for ${file.name}.`));
    request.onabort = () => reject(new Error(`S3 upload cancelled for ${file.name}.`));
    request.send(file);
  });
}

async function uploadFile(file, key, index, total, group = null) {
  if (!isUploadableAudio(file)) {
    throw new Error(`${file.name} is not an MP3 or WAV file.`);
  }

  const groupTitle = group ? groupLabel(group) : '';
  const uploadLabel = groupTitle ? `Adding to ${groupTitle}` : 'Uploading';
  const stepBase = (index - 1) / total;
  const stepSize = 1 / total;
  const setStepStatus = (message, stepProgress) => {
    setUploadStatus(message, stepBase + (stepSize * stepProgress));
  };

  setStepStatus(`${uploadLabel}: hashing ${index} / ${total}`, 0.05);
  const [sha256, durationSeconds] = await Promise.all([
    sha256File(file),
    durationFromFile(file),
  ]);

  const base = {
    action: 'sign',
    fileName: file.name,
    contentType: uploadContentType(file),
    sizeBytes: file.size,
    sha256,
    durationSeconds,
    ...(groupTitle ? { groupTitle } : {}),
  };

  setStepStatus(`${uploadLabel}: signing ${index} / ${total}`, 0.18);
  const signed = await postUploadAction(base, key);

  setStepStatus(`${uploadLabel}: uploading ${index} / ${total} · 0%`, 0.2);
  await putFileWithProgress(signed.uploadUrl, signed.headers, file, (progress) => {
    setStepStatus(`${uploadLabel}: uploading ${index} / ${total} · ${Math.round(progress * 100)}%`, 0.2 + (progress * 0.62));
  });

  setStepStatus(`${uploadLabel}: saving ${index} / ${total}`, 0.9);
  const completed = await postUploadAction({ ...base, action: 'complete' }, key);
  if (group) {
    collapsedGroups.delete(group.id);
    expandedGroups.add(group.id);
  }
  applyCatalog(completed.catalog);
}

async function uploadFiles(fileList, group = null) {
  const files = [...fileList].filter(isUploadableAudio);
  if (isUploading) return;
  if (!files.length) {
    pendingUploadGroup = null;
    setUploadStatus('No MP3 or WAV files selected.');
    return;
  }

  const key = uploadKey();
  if (!key) {
    pendingUploadGroup = null;
    return;
  }

  isUploading = true;
  upload.classList.add('is-uploading');

  try {
    for (const [index, file] of files.entries()) {
      await uploadFile(file, key, index + 1, files.length, group);
    }
    setUploadStatus(group
      ? `Added ${files.length} track${files.length === 1 ? '' : 's'} to ${groupLabel(group)}.`
      : `Uploaded ${files.length} track${files.length === 1 ? '' : 's'}.`, 1);
  } catch (error) {
    setUploadStatus(error.message || 'Upload failed.');
  } finally {
    isUploading = false;
    pendingUploadGroup = null;
    upload.classList.remove('is-uploading', 'is-dragging');
    uploadInput.value = '';
  }
}

function trackArtworkUrl(track) {
  return track.artworkUrl || track.artwork?.url || track.imageUrl || '';
}

function renderTrack(track, options = {}) {
  const { group = null, variant = false, artworkUrl = trackArtworkUrl(track) } = options;
  const isActive = currentTrack?.id === track.id;
  const isFavorite = isFavoriteTrack(track.id);
  const item = document.createElement('article');
  item.className = variant ? 'music-archive-track music-track-variant' : 'music-archive-track';
  item.dataset.trackId = track.id;
  if (isActive) item.classList.add('is-active');
  if (isActive && !audio.paused) item.classList.add('is-playing');

  const playButton = document.createElement('button');
  playButton.type = 'button';
  playButton.className = 'music-track-play';
  playButton.dataset.trackId = track.id;
  playButton.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  playButton.setAttribute('aria-label', `${isActive && !audio.paused ? 'Pause' : 'Play'} ${track.title}`);

  const record = document.createElement('span');
  record.className = 'music-track-record';
  record.setAttribute('aria-hidden', 'true');
  const artwork = document.createElement('img');
  const fallbackArtworkUrl = fallbackTrackArtworkUrl(group?.id || track.id);
  const artSize = variant ? 48 : 160;
  artwork.src = artworkUrl || fallbackArtworkUrl;
  artwork.alt = '';
  artwork.width = artSize;
  artwork.height = artSize;
  artwork.loading = variant ? 'lazy' : 'eager';
  artwork.decoding = 'async';
  if (!artworkUrl) artwork.dataset.fallbackApplied = 'true';
  artwork.addEventListener('error', () => {
    if (artwork.dataset.fallbackApplied) {
      artwork.remove();
      record.classList.remove('has-artwork');
      return;
    }
    artwork.dataset.fallbackApplied = 'true';
    artwork.src = fallbackArtworkUrl;
  });
  record.classList.add('has-artwork');
  record.append(artwork);

  const recordLabel = document.createElement('span');
  recordLabel.className = 'music-track-record-label';
  recordLabel.textContent = String(track.title || '?').trim().charAt(0).toUpperCase() || '?';
  record.append(recordLabel);

  const title = document.createElement('span');
  title.className = 'music-track-title';

  const titleText = document.createElement('span');
  titleText.className = 'music-track-title-text';
  titleText.textContent = track.title;
  title.append(titleText);

  if (group?.tracks.length > 1 && !variant) {
    const badge = document.createElement('span');
    badge.className = 'music-track-group-badge';
    badge.textContent = `${group.tracks.length} tracks`;
    title.append(badge);
  }

  const sub = document.createElement('span');
  sub.className = 'music-track-sub';
  sub.textContent = trackSubMeta(track);

  const main = document.createElement('span');
  main.className = 'music-track-main';
  main.append(title, sub);

  const duration = document.createElement('span');
  duration.className = 'music-track-duration';
  duration.textContent = isActive ? activeTrackClock(track) : (track.duration || '');

  playButton.append(record, main, duration);

  const favorite = document.createElement('button');
  favorite.type = 'button';
  favorite.className = 'music-track-favorite';
  favorite.dataset.trackId = track.id;
  favorite.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
  favorite.setAttribute('aria-label', `${isFavorite ? 'Remove favorite' : 'Favorite'} ${track.title}`);
  favorite.title = isFavorite ? 'Remove favorite' : 'Favorite track';
  if (isFavorite) favorite.classList.add('is-favorite');
  favorite.innerHTML = `
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="m12 3.6 2.6 5.2 5.8.8-4.2 4.1 1 5.7-5.2-2.7-5.2 2.7 1-5.7-4.2-4.1 5.8-.8z"></path>
    </svg>
  `;

  item.append(playButton, favorite);
  return item;
}

function renderGroup(group) {
  const artworkUrl = group.tracks.map(trackArtworkUrl).find(Boolean) || '';
  if (group.tracks.length === 1) return renderTrack(group.primary, { group, artworkUrl });

  const isExpanded = isGroupExpanded(group);
  const wrapper = document.createElement('div');
  wrapper.className = `music-track-group has-variants${isExpanded ? ' is-expanded' : ' is-collapsed'}`;
  wrapper.dataset.groupId = group.id;

  const primaryRow = document.createElement('div');
  primaryRow.className = 'music-track-group-row';

  const actions = document.createElement('div');
  actions.className = 'music-track-group-actions';
  actions.append(renderGroupToggle(group, isExpanded), renderGroupUpload(group));

  const variants = document.createElement('div');
  variants.className = 'music-track-variants';
  variants.id = groupElementId(group);
  variants.setAttribute('aria-label', `Variants of ${group.primary.title}`);
  if (isExpanded) {
    variants.replaceChildren(...group.tracks.slice(1).map(track => (
      renderTrack(track, { group, variant: true, artworkUrl })
    )));
  }

  primaryRow.append(renderTrack(group.primary, { group, artworkUrl }), actions);
  wrapper.append(primaryRow, variants);
  return wrapper;
}

function isGroupExpanded(group) {
  if (collapsedGroups.has(group.id)) return false;

  const query = search.value.trim();
  const hasActiveVariant = group.tracks.some(track => (
    track.id === currentTrack?.id && track.id !== group.primary.id
  ));
  return expandedGroups.has(group.id) || Boolean(query) || hasActiveVariant;
}

function renderGroupToggle(group, isExpanded) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'music-group-action music-group-toggle';
  button.dataset.action = 'toggle-group';
  button.dataset.groupId = group.id;
  button.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
  button.setAttribute('aria-controls', groupElementId(group));
  button.setAttribute('aria-label', `${isExpanded ? 'Collapse' : 'Show'} ${group.tracks.length - 1} more track${group.tracks.length === 2 ? '' : 's'} for ${group.primary.title}`);
  button.title = isExpanded ? 'Collapse tracks' : 'Show tracks';
  button.innerHTML = `
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="m6 9 6 6 6-6"></path>
    </svg>
  `;
  return button;
}

function renderGroupUpload(group) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'music-group-action music-group-upload';
  button.dataset.action = 'upload-group';
  button.dataset.groupId = group.id;
  button.setAttribute('aria-label', `Add audio to ${group.primary.title}`);
  button.title = 'Add track to this group';
  button.innerHTML = `
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M12 5v14"></path>
      <path d="M5 12h14"></path>
    </svg>
  `;
  return button;
}

function syncTrackRow(trackId) {
  if (!trackId) return;
  list.querySelectorAll(`.music-archive-track[data-track-id="${CSS.escape(trackId)}"]`).forEach((item) => {
    const track = trackById.get(item.dataset.trackId);
    if (!track) return;

    const isActive = track.id === currentTrack?.id;
    item.classList.toggle('is-active', isActive);
    item.classList.toggle('is-playing', isActive && !audio.paused);

    const playButton = item.querySelector('.music-track-play');
    if (playButton) {
      playButton.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      playButton.setAttribute('aria-label', `${isActive && !audio.paused ? 'Pause' : 'Play'} ${track.title}`);
    }

    const duration = item.querySelector('.music-track-duration');
    if (duration) {
      duration.textContent = isActive ? activeTrackClock(track) : (track.duration || '');
    }
  });
}

function syncActiveRows() {
  syncTrackRow(previousActiveTrackId);
  syncTrackRow(currentTrack?.id);
}

function syncCurrentRowProgress() {
  syncTrackRow(currentTrack?.id);
}

function updatePlayerText(track = currentTrack) {
  playerTitle.textContent = track?.title || 'Select a track';
  playerMeta.classList.toggle('is-error', Boolean(track && playerErrorMessage));
  if (track) {
    if (playerErrorMessage) {
      playerMeta.textContent = playerErrorMessage;
    } else {
      playerMeta.textContent = isBuffering ? bufferingLabel() : trackSubMeta(track);
    }
  } else {
    playerMeta.textContent = [`${tracks.length} tracks`, cachedTotalDurationSummary].filter(Boolean).join(' · ');
  }
  const durationLabel = formatClock(currentDuration(track));
  playerDuration.textContent = durationLabel;
  playerProgress.setAttribute(
    'aria-valuetext',
    track ? `${formatClock(audio.currentTime)} of ${durationLabel}` : '0:00 of 0:00',
  );
}

function setBuffering(next) {
  const wasBuffering = isBuffering;
  isBuffering = Boolean(next);
  playerToggle.classList.toggle('is-buffering', isBuffering && Boolean(currentTrack));
  visualizer?.classList.toggle('is-buffering', isBuffering && Boolean(currentTrack));
  if (wasBuffering !== isBuffering) {
    updatePlayerText();
    syncCurrentRowProgress();
  }
}

function bufferingLabel() {
  const pct = Math.round(downloadFraction * 100);
  return pct > 0 && pct < 100 ? `Buffering · ${pct}%` : 'Buffering';
}

function updateDownloadProgress(fraction) {
  const clamped = clamp(Number.isFinite(fraction) ? fraction : 0, 0, 1);
  const pctChanged = Math.round(clamped * 100) !== Math.round(downloadFraction * 100);
  downloadFraction = clamped;
  playerProgress.style.setProperty('--player-download', `${clamped * 100}%`);
  if (isBuffering && pctChanged) {
    updatePlayerText();
    syncCurrentRowProgress();
  }
}

function bufferedFraction() {
  const duration = currentDuration();
  if (!duration || !audio.buffered || !audio.buffered.length) return 0;

  let end = 0;
  for (let i = 0; i < audio.buffered.length; i += 1) {
    if (audio.buffered.start(i) <= audio.currentTime + 0.25) {
      end = Math.max(end, audio.buffered.end(i));
    }
  }
  if (!end) end = audio.buffered.end(audio.buffered.length - 1);
  return clamp(end / duration, 0, 1);
}

function updateBufferedDisplay() {
  playerProgress.style.setProperty('--player-buffered', `${bufferedFraction() * 100}%`);
}

function updateMediaSessionPositionState() {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
  if (!currentTrack) return;
  const duration = currentDuration();
  if (!Number.isFinite(duration) || duration <= 0) return;
  const position = clamp(audio.currentTime || 0, 0, duration);
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: audio.playbackRate || 1,
      position,
    });
  } catch {
    // Some browsers reject position updates during transitions.
  }
}

function updateMediaSession(track = currentTrack) {
  if (!('mediaSession' in navigator)) return;
  if (!track) {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
    return;
  }

  if (typeof window.MediaMetadata === 'function') {
    const group = groupByTrackId.get(track.id);
    const artworkSrc = trackArtworkUrl(track)
      || group?.tracks.map(trackArtworkUrl).find(Boolean)
      || fallbackTrackArtworkUrl(group?.id || track.id);
    const resolvedArtwork = new URL(artworkSrc, window.location.origin).href;
    const artworkEntry = { src: resolvedArtwork, sizes: '400x400' };
    if (resolvedArtwork.endsWith('.webp')) artworkEntry.type = 'image/webp';

    try {
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: track.title,
        artist: 'YNG',
        album: 'YNG Music',
        artwork: [artworkEntry],
      });
    } catch {
      // Ignore MediaMetadata failures in restricted contexts.
    }
  }

  navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  updateMediaSessionPositionState();
}

function initMediaSession() {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setActionHandler !== 'function') return;

  const handlers = {
    play: () => {
      if (!currentTrack) {
        if (visibleTracks[0]) playTrack(visibleTracks[0]);
        return;
      }
      if (trackLoader.isDownloadingBlob() || trackLoader.forceStart()) return;
      startAudioPlayback().catch(() => {
        updatePlaybackState();
        updateVisualizerState();
      });
    },
    pause: () => {
      audio.pause();
    },
    previoustrack: () => {
      restartOrPlayPrevious();
    },
    nexttrack: () => {
      playNextTrack();
    },
    seekto: (details) => {
      if (!currentTrack || !Number.isFinite(details?.seekTime)) return;
      const duration = currentDuration();
      const nextTime = duration ? clamp(details.seekTime, 0, duration) : Math.max(0, details.seekTime);
      audio.currentTime = nextTime;
      updateProgress();
    },
  };

  Object.entries(handlers).forEach(([action, handler]) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // Unsupported action in this browser.
    }
  });
}

function updatePlaybackState() {
  const hasTrack = Boolean(currentTrack);
  const isPlaying = hasTrack && !audio.paused;
  const label = hasTrack
    ? `${audio.paused ? 'Play' : 'Pause'} ${currentTrack.title}`
    : 'Select a track to play';

  playerToggle.disabled = !hasTrack;
  playerPrevious.disabled = !hasTrack;
  playerNext.disabled = !hasTrack;
  playerShuffle.disabled = !trackGroups.length;
  playerProgress.disabled = !hasTrack;
  playerToggle.classList.toggle('is-playing', isPlaying);
  playerToggle.setAttribute('aria-label', label);
  playerToggle.title = label;
  playerToggle.querySelector('.music-player-toggle-label').textContent = audio.paused ? 'Play' : 'Pause';
  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = hasTrack ? (isPlaying ? 'playing' : 'paused') : 'none';
  }
  syncPlayerFavorite();
  syncActiveRows();
}

function updateProgress() {
  const duration = currentDuration();
  const progress = duration ? Math.min(1, Math.max(0, audio.currentTime / duration)) : 0;
  if (!isSeeking) {
    playerProgress.value = duration ? String(progress * 1000) : '0';
  }
  const currentLabel = formatClock(audio.currentTime);
  const durationLabel = formatClock(duration);
  playerProgress.style.setProperty('--player-progress', `${progress * 100}%`);
  playerProgress.setAttribute(
    'aria-valuetext',
    currentTrack ? `${currentLabel} of ${durationLabel}` : '0:00 of 0:00',
  );
  playerCurrent.textContent = currentLabel;
  playerDuration.textContent = durationLabel;
  updateBufferedDisplay();
  updateMediaSessionPositionState();
  syncCurrentRowProgress();
}

async function startAudioPlayback() {
  playerErrorMessage = '';
  // Replaying a finished track: rewind explicitly instead of relying on
  // play()'s implicit ended-rewind, which races and intermittently no-ops.
  if (audio.ended) audio.currentTime = 0;
  const playPromise = audio.play();
  startVisualizerPlayback()
    .then(() => updateVisualizerState())
    .catch(() => updateVisualizerState());
  await playPromise;
}

function ensureTrackPageVisible(track) {
  if (!track || !visibleGroups.length) return;
  const groupIndex = visibleGroups.findIndex(group => (
    group.tracks.some(candidate => candidate.id === track.id)
  ));
  if (groupIndex === -1) return;
  const targetPage = Math.floor(groupIndex / groupsPerPage());
  if (targetPage !== currentGroupPage) {
    currentGroupPage = targetPage;
    render();
  }
}

async function playTrack(track) {
  const isNewTrack = currentTrack?.id !== track.id;
  previousActiveTrackId = currentTrack?.id || null;
  currentTrack = track;
  playerErrorMessage = '';
  const token = playToken += 1;

  ensureTrackPageVisible(track);
  updatePlayerText(track);
  updatePlaybackState();
  updateMediaSession(track);

  if (isNewTrack) {
    audio.pause();
    downloadFraction = 0;
    updateDownloadProgress(0);
    let attachResult = null;
    try {
      attachResult = await trackLoader.attach(audio, track);
    } catch {
      audio.src = track.url;
    }
    // A newer track was requested while this one was still loading.
    if (token !== playToken || attachResult?.source === 'aborted') return;
  }

  try {
    await startAudioPlayback();
  } catch {
    updatePlaybackState();
    updateVisualizerState();
  }
}

function toggleCurrentTrackPlayback() {
  if (!currentTrack) return;
  if (trackLoader.isDownloadingBlob() || trackLoader.forceStart()) return;
  if (audio.paused) {
    startAudioPlayback().catch(() => {
      updatePlaybackState();
      updateVisualizerState();
    });
  } else {
    audio.pause();
  }
}

function nextVisibleTrack() {
  const pool = visibleGroups.length ? visibleGroups : trackGroups;
  if (!pool.length) return null;

  const currentGroupId = currentTrack ? groupByTrackId.get(currentTrack.id)?.id : null;
  const index = pool.findIndex(group => group.id === currentGroupId);
  const next = pool[(index + 1) % pool.length];
  return next?.primary || null;
}

function previousVisibleTrack() {
  const pool = visibleGroups.length ? visibleGroups : trackGroups;
  if (!pool.length) return null;

  const currentGroupId = currentTrack ? groupByTrackId.get(currentTrack.id)?.id : null;
  const index = pool.findIndex(group => group.id === currentGroupId);
  const previousIndex = index <= 0 ? pool.length - 1 : index - 1;
  return pool[previousIndex]?.primary || null;
}

function restartOrPlayPrevious() {
  if (!currentTrack) return;
  if (Number.isFinite(audio.currentTime) && audio.currentTime > PREVIOUS_TRACK_THRESHOLD_SEC) {
    audio.currentTime = 0;
    updateProgress();
    return;
  }

  const previousTrack = previousVisibleTrack();
  if (previousTrack) playTrack(previousTrack);
}

function playNextTrack() {
  if (!currentTrack) return;
  const nextTrack = nextVisibleTrack();
  if (nextTrack) playTrack(nextTrack);
}

function prefetchUpcoming() {
  const next = nextVisibleTrack();
  if (next && next.id !== currentTrack?.id) trackLoader.prefetch(next);
}

function randomVisibleTrack() {
  const pool = visibleGroups.length ? visibleGroups : trackGroups;
  if (!pool.length) return null;
  if (pool.length === 1) return pool[0].primary;

  const currentGroupId = currentTrack ? groupByTrackId.get(currentTrack.id)?.id : null;
  let nextGroup = pool[Math.floor(Math.random() * pool.length)];
  while (nextGroup.id === currentGroupId) {
    nextGroup = pool[Math.floor(Math.random() * pool.length)];
  }
  return nextGroup.primary;
}

function shuffleTrack() {
  const nextTrack = randomVisibleTrack();
  if (nextTrack) playTrack(nextTrack);
}

function groupsPerPage() {
  return mobileLayoutQuery?.matches
    ? MOBILE_GROUPS_PER_PAGE
    : DESKTOP_GROUPS_PER_PAGE;
}

function renderGroupList(groups) {
  list.setAttribute('aria-busy', 'true');
  list.replaceChildren(...groups.map(renderGroup));
  list.setAttribute('aria-busy', 'false');
}

function updatePagination(totalGroups) {
  const pageSize = groupsPerPage();
  lastPageSize = pageSize;
  const pageCount = Math.max(1, Math.ceil(totalGroups / pageSize));
  currentGroupPage = Math.min(currentGroupPage, pageCount - 1);
  const start = currentGroupPage * pageSize;
  const end = Math.min(totalGroups, start + pageSize);

  pagination.hidden = totalGroups === 0;
  pagePrevious.disabled = currentGroupPage === 0;
  pageNext.disabled = currentGroupPage >= pageCount - 1;
  pageStatus.textContent = totalGroups
    ? `${start + 1}–${end} of ${totalGroups}`
    : '';

  return { start, end };
}

function updateCountText() {
  favoritesFilter?.classList.toggle('is-active', showFavoritesOnly);
  favoritesFilter?.setAttribute('aria-pressed', showFavoritesOnly ? 'true' : 'false');
  count.textContent = [
    lastFilteredTrackCount === tracks.length
      ? `${tracks.length} tracks`
      : `${lastFilteredTrackCount} / ${tracks.length} tracks`,
    lastFilteredDurationLabel,
    `${visibleGroups.length} groups`,
    favoriteTrackIds.size ? `${favoriteTrackIds.size} favorites` : '',
  ].filter(Boolean).join(' · ');
}

function render() {
  const query = search.value.trim().toLowerCase();
  const searchedGroups = query
    ? trackGroups.filter(group => group.tracks.some(track => (
      trackSearchTextById.get(track.id)?.includes(query)
    )))
    : trackGroups;
  const filteredGroups = showFavoritesOnly
    ? searchedGroups
      .map(group => ({
        ...group,
        tracks: group.tracks.filter(track => isFavoriteTrack(track.id)),
      }))
      .filter(group => group.tracks.length)
      .map(group => ({
        ...group,
        primary: isFavoriteTrack(group.primary.id) ? group.primary : group.tracks[0],
      }))
    : searchedGroups;
  const filteredTrackCount = filteredGroups.reduce((sum, group) => sum + group.tracks.length, 0);
  const filteredDuration = filteredTrackCount === tracks.length
    ? cachedTotalDurationSummary
    : formatDurationSummary(totalTrackDuration(filteredGroups.flatMap(group => group.tracks)));
  const durationLabel = filteredDuration
    ? `${filteredDuration} ${filteredTrackCount === tracks.length ? 'total' : 'visible'}`
    : '';

  visibleGroups = filteredGroups;
  visibleTracks = filteredGroups.map(group => group.primary);
  lastFilteredTrackCount = filteredTrackCount;
  lastFilteredDurationLabel = durationLabel;

  if (filteredGroups.length) {
    const { start, end } = updatePagination(filteredGroups.length);
    renderGroupList(filteredGroups.slice(start, end));
  } else {
    const empty = document.createElement('p');
    empty.className = 'music-archive-empty';
    empty.textContent = catalogLoaded ? 'No tracks found.' : 'Loading tracks...';
    list.replaceChildren(empty);
    list.setAttribute('aria-busy', catalogLoaded ? 'false' : 'true');
    updatePagination(0);
  }

  updateCountText();
}

function isEditableTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) {
    return true;
  }
  return Boolean(target.isContentEditable);
}

function scrollToListTop() {
  list.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'start',
  });
}

async function loadCatalog() {
  try {
    const response = await fetch('/api/music-catalog');
    const isJson = response.headers.get('content-type')?.includes('application/json');
    if (response.ok && isJson) {
      applyCatalog(await response.json());
      return;
    }
  } catch {
    // The checked-in catalog below keeps local/static builds functional.
  }

  try {
    const { default: fallbackCatalog } = await import('./data/yng-music.json');
    applyCatalog(fallbackCatalog);
  } catch {
    catalogLoaded = true;
    render();
  }
}

rebuildTrackNumbers();
initMediaSession();
search.addEventListener('input', () => {
  if (searchRenderRaf) cancelAnimationFrame(searchRenderRaf);
  searchRenderRaf = requestAnimationFrame(() => {
    searchRenderRaf = 0;
    currentGroupPage = 0;
    render();
  });
});
sort.addEventListener('change', () => {
  currentGroupPage = 0;
  tracks = sortTracks(tracks);
  rebuildTrackNumbers();
  render();
  syncActiveRows();
});
favoritesFilter?.addEventListener('click', () => {
  currentGroupPage = 0;
  showFavoritesOnly = !showFavoritesOnly;
  render();
  syncActiveRows();
});
mobileLayoutQuery?.addEventListener?.('change', () => {
  const nextPageSize = groupsPerPage();
  if (nextPageSize !== lastPageSize) {
    const firstVisibleIndex = currentGroupPage * lastPageSize;
    currentGroupPage = Math.floor(firstVisibleIndex / nextPageSize);
    lastPageSize = nextPageSize;
  }
  render();
  syncActiveRows();
});
pagePrevious?.addEventListener('click', () => {
  if (currentGroupPage === 0) return;
  currentGroupPage -= 1;
  render();
  scrollToListTop();
});
pageNext?.addEventListener('click', () => {
  currentGroupPage += 1;
  render();
  scrollToListTop();
});
list.addEventListener('click', (event) => {
  const favoriteButton = event.target.closest('.music-track-favorite');
  if (favoriteButton) {
    toggleFavorite(favoriteButton.dataset.trackId, favoriteButton);
    return;
  }

  const actionButton = event.target.closest('.music-group-action');
  if (actionButton) {
    const group = trackGroups.find(nextGroup => nextGroup.id === actionButton.dataset.groupId);
    if (!group) return;

    if (actionButton.dataset.action === 'toggle-group') {
      const wasFocused = document.activeElement === actionButton;
      if (isGroupExpanded(group)) {
        expandedGroups.delete(group.id);
        collapsedGroups.add(group.id);
      } else {
        collapsedGroups.delete(group.id);
        expandedGroups.add(group.id);
      }
      render();
      syncActiveRows();
      if (wasFocused) {
        const nextToggle = list.querySelector(`.music-group-toggle[data-group-id="${CSS.escape(group.id)}"]`);
        nextToggle?.focus({ preventScroll: true });
      }
    }

    if (actionButton.dataset.action === 'upload-group') {
      openUploadPicker(group);
    }

    return;
  }

  const playTarget = event.target.closest('.music-track-play, .music-archive-track');
  if (!playTarget) return;

  const track = trackById.get(playTarget.dataset.trackId);
  if (!track) return;

  if (currentTrack?.id === track.id) {
    // Clicking the buffering track again means "start with what you have".
    toggleCurrentTrackPlayback();
  } else {
    playTrack(track);
  }
});
const supportsHover = window.matchMedia?.('(hover: hover)')?.matches;
if (supportsHover) {
  // Warm the cache after a short hover dwell — a strong signal the listener is
  // about to play it, without downloading every row the pointer crosses.
  let hoverPrefetchTimer = 0;
  let hoverPrefetchTrackId = null;
  list.addEventListener('pointerover', (event) => {
    const item = event.target.closest('.music-archive-track');
    if (!item) return;
    const track = trackById.get(item.dataset.trackId);
    if (!track || track.id === currentTrack?.id || track.id === hoverPrefetchTrackId) return;
    window.clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTrackId = track.id;
    hoverPrefetchTimer = window.setTimeout(() => {
      hoverPrefetchTrackId = null;
      trackLoader.prefetch(track);
    }, 150);
  });
  list.addEventListener('pointerout', (event) => {
    if (event.target.closest('.music-archive-track')) {
      window.clearTimeout(hoverPrefetchTimer);
      hoverPrefetchTrackId = null;
    }
  });
}

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (isEditableTarget(event.target)) return;

  if (event.key === '/') {
    event.preventDefault();
    search.focus();
    search.select();
    return;
  }

  if (event.key === ' ' || event.code === 'Space') {
    if (event.target instanceof Element && event.target.closest('button, a[href], summary')) return;
    event.preventDefault();
    if (currentTrack) {
      toggleCurrentTrackPlayback();
    } else if (visibleTracks[0]) {
      playTrack(visibleTracks[0]);
    }
    return;
  }

  if (!currentTrack) return;

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 5 : -5;
    const duration = currentDuration();
    const nextTime = duration
      ? clamp((audio.currentTime || 0) + delta, 0, duration)
      : Math.max(0, (audio.currentTime || 0) + delta);
    audio.currentTime = nextTime;
    updateProgress();
    return;
  }

  const lower = event.key.toLowerCase();
  if (lower === 'n') {
    event.preventDefault();
    playNextTrack();
  } else if (lower === 'p') {
    event.preventDefault();
    restartOrPlayPrevious();
  }
});

playerToggle.addEventListener('click', toggleCurrentTrackPlayback);
playerPrevious.addEventListener('click', restartOrPlayPrevious);
playerNext.addEventListener('click', playNextTrack);
playerShuffle.addEventListener('click', shuffleTrack);
playerFavorite.addEventListener('click', () => {
  if (!currentTrack) return;
  toggleFavorite(currentTrack.id, playerFavorite);
});

playerProgress.addEventListener('input', () => {
  if (!currentTrack) return;
  isSeeking = true;
  audio.currentTime = currentDuration() * (Number(playerProgress.value) / 1000);
  updateProgress();
});

playerProgress.addEventListener('change', () => {
  isSeeking = false;
  updateProgress();
});

audio.addEventListener('loadedmetadata', () => {
  playerErrorMessage = '';
  updatePlayerText();
  updateProgress();
});
audio.addEventListener('timeupdate', () => {
  updateProgress();
});
audio.addEventListener('play', () => {
  playerErrorMessage = '';
  updatePlayerText();
  updatePlaybackState();
  updateVisualizerState();
  syncVisualizerLoop();
});
audio.addEventListener('playing', () => {
  playerErrorMessage = '';
  setBuffering(false);
  updatePlayerText();
  startVisualizerPlayback()
    .then(() => updateVisualizerState())
    .catch(() => updateVisualizerState());
});
// canplay fires while a gate is still holding playback — the gate decides.
function gateHolding() {
  return trackLoader.isGateWaiting() || trackLoader.isGatePaused();
}
audio.addEventListener('canplay', () => {
  playerErrorMessage = '';
  if (!gateHolding()) setBuffering(false);
});
audio.addEventListener('canplaythrough', () => {
  if (!gateHolding()) setBuffering(false);
});
audio.addEventListener('waiting', () => {
  if (currentTrack && !audio.paused) setBuffering(true);
});
audio.addEventListener('stalled', () => {
  if (currentTrack && !audio.paused) setBuffering(true);
});
audio.addEventListener('progress', updateBufferedDisplay);
audio.addEventListener('error', () => {
  setBuffering(false);
  if (!currentTrack) return;
  playerErrorMessage = 'Unable to load audio';
  updatePlayerText();
  updatePlaybackState();
  updateVisualizerState();
});
audio.addEventListener('pause', () => {
  // The loader holds playback while it rebuilds a buffer cushion; that pause
  // is not the listener's and the UI should keep showing "buffering".
  if (trackLoader.isGatePaused()) return;
  setBuffering(false);
  pauseVisualizerPlayback();
  updatePlaybackState();
  updateVisualizerState();
});
audio.addEventListener('ended', () => {
  setBuffering(false);
  pauseVisualizerPlayback();
  const nextTrack = nextVisibleTrack();
  if (nextTrack && nextTrack.id !== currentTrack?.id) {
    playTrack(nextTrack);
    return;
  }
  updatePlaybackState();
  updateVisualizerState();
});
uploadButton.addEventListener('click', () => {
  openUploadPicker(null);
});
uploadInput.addEventListener('cancel', () => {
  clearPendingUploadGroup();
});
uploadInput.addEventListener('change', () => {
  pendingUploadPickerOpen = false;
  uploadFiles(uploadInput.files, pendingUploadGroup);
});
upload.addEventListener('dragenter', (event) => {
  event.preventDefault();
  uploadDragDepth += 1;
  upload.classList.add('is-dragging');
});
upload.addEventListener('dragover', (event) => {
  event.preventDefault();
  upload.classList.add('is-dragging');
});
upload.addEventListener('dragleave', () => {
  uploadDragDepth = Math.max(0, uploadDragDepth - 1);
  if (!uploadDragDepth) upload.classList.remove('is-dragging');
});
upload.addEventListener('drop', (event) => {
  event.preventDefault();
  uploadDragDepth = 0;
  upload.classList.remove('is-dragging');
  uploadFiles(event.dataTransfer.files);
});

updatePlayerText(null);
updatePlaybackState();
updateVisualizerState();
startVisualizerLoop();
render();
setFavoriteSyncState('local');
const favoriteStateReady = loadFavoriteTrackIds();
favoriteStateReady.then(() => {
  if (favoriteRemoteLoaded && !favoriteRemoteExists && favoriteTrackIds.size) {
    queueFavoriteSync(savedFavoriteKey());
  }
});
loadCatalog();

// Fluid background: deferred so the catalog paints first
requestAnimationFrame(() => {
  requestAnimationFrame(() => initFluidSimulation());
});
