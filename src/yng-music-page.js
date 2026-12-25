import './styles/music-page.css';
import { createTrackLoader } from './js/audio/track-loader.js';

const list = document.getElementById('music-list');
const search = document.getElementById('music-search');
const sort = document.getElementById('music-sort');
const favoritesFilter = document.getElementById('music-favorites-filter');
const favoritesCountBadge = document.getElementById('music-favorites-count');
const count = document.getElementById('music-count');
const summary = document.getElementById('music-summary');
const liveStatus = document.getElementById('music-status');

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
const playerGlyphs = {
  play: playerToggle?.querySelector('[data-glyph="play"]'),
  pause: playerToggle?.querySelector('[data-glyph="pause"]'),
  loading: playerToggle?.querySelector('[data-glyph="loading"]'),
};

const visualizer = document.getElementById('music-visualizer');
const visualizerToggle = document.getElementById('music-visualizer-toggle');
const visualizerToggleLabel = document.getElementById('music-visualizer-toggle-label');
const visualizerBay = document.getElementById('music-visualizer-bay');
const visualizerStatus = document.getElementById('music-visualizer-status');
const spectrogramCanvas = document.getElementById('music-spectrogram-canvas');
const scopeCanvas = document.getElementById('music-scope-canvas');
const spectrumCanvas = document.getElementById('music-spectrum-canvas');

const upload = document.getElementById('music-upload');
const uploadInput = document.getElementById('music-upload-input');
const uploadButton = document.getElementById('music-upload-button');
const uploadFeedback = document.getElementById('music-upload-feedback');
const uploadStatus = document.getElementById('music-upload-status');
const uploadProgressBar = document.getElementById('music-upload-progress-bar');

const syncToggle = document.getElementById('music-sync-toggle');
const syncPanel = document.getElementById('music-sync-panel');
const syncClose = document.getElementById('music-sync-close');
const syncForm = document.getElementById('music-sync-form');
const syncStatus = document.getElementById('music-sync-status');
const syncClear = document.getElementById('music-sync-clear');
const favoritesKeyInput = document.getElementById('music-favorites-key-input');
const uploadKeyInput = document.getElementById('music-upload-key-input');

const pagination = document.getElementById('music-pagination');
const pagePrevious = document.getElementById('music-page-previous');
const pageNext = document.getElementById('music-page-next');
const pageStatus = document.getElementById('music-page-status');

const fluidToggleBtn = document.getElementById('fluid-toggle-btn');

let tracks = [];
let trackGroups = [];
let visibleGroups = [];
let trackById = new Map();
let groupByTrackId = new Map();
let pendingUploadGroup = null;
let pendingUploadFiles = null;
let showFavoritesOnly = false;
const expandedGroups = new Set();
const collapsedGroups = new Set();

const audio = new Audio();
audio.crossOrigin = 'anonymous';
audio.preload = 'none';
playerProgress.style.setProperty('--player-progress', '0%');

const VISUALIZER_ACTIVE_FRAME_MS = 33;
const VISUALIZER_DPR_LIMIT = 2;
const SPECTRUM_CELLS = 72;
const GROUPS_PER_PAGE_2COL = 6;
const GROUPS_PER_PAGE_3COL = 9;
const GROUPS_PER_PAGE_4COL = 8;
const GROUPS_PER_PAGE_5COL = 10;
const TRANSPORT_DOUBLE_CLICK_MS = 350;
const FAVORITES_STORAGE_KEY = 'yngMusicFavoriteTracks';
const FAVORITES_ACCESS_KEY = 'yngMusicFavoritesKey';
const UPLOAD_ACCESS_KEY = 'yngMusicUploadKey';
const FLUID_PAUSED_STORAGE_KEY = 'yngFluidPaused';
const STUDIO_BG_HEX = '#04060f';
const STREAM_ERROR_MESSAGE = 'Unable to stream this track right now. Try another track.';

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
const mobileMediaQuery = window.matchMedia?.('(max-width: 760px)');
const threeColMediaQuery = window.matchMedia?.('(max-width: 820px)');
const fourColMediaQuery = window.matchMedia?.('(max-width: 1024px)');

let currentTrack = null;
let previousActiveTrackId = null;
let playToken = 0;
let isBuffering = false;
let playbackError = '';
let downloadFraction = 0;
let isSeeking = false;
let isUploading = false;
let uploadDragDepth = 0;
let audioContext = null;
let audioSourceNode = null;
let analyserNode = null;
let visualizerRaf = 0;
let visualizerLastFrame = 0;
let visualizerError = '';
let visualizerInView = true;
let visualizerNeedsResize = true;
let visualizerStateKey = '';
let visualizerCollapsed = Boolean(mobileMediaQuery?.matches);
let catalogLoaded = false;
let searchRenderRaf = 0;
let searchTrackTimer = 0;
let lastTrackedSearch = '';
let currentGroupPage = 0;
let lastPreviousClickAt = -Infinity;
let lastNextClickAt = -Infinity;
let favoriteMutationVersion = 0;
let favoriteSyncQueue = Promise.resolve();
let favoriteRemoteExists = false;
let fluidController = null;
const shuffleRankByTrackId = new Map();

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

const visualizerCaches = {
  spectrogramScratch: null,
  spectrogramScratchCtx: null,
  spectrogramColumn: null,
  scopeGrid: null,
  spectrumGrid: null,
  spectrumFillGradient: null,
};

const visualizerBuffers = {
  freq: null,
  time: null,
  timeByte: null,
};

const spectrumMotion = {
  raw: new Float32Array(SPECTRUM_CELLS),
  smoothed: new Float32Array(SPECTRUM_CELLS),
  positions: new Float32Array(SPECTRUM_CELLS),
  previous: new Float32Array(SPECTRUM_CELLS),
  lastTimestamp: 0,
};

// Precomputed 256-entry RGBA darkroom colormap for spectrogram column writes:
// obsidian (#04060f) -> deep navy (#14245a) -> cobalt (#6384ff) -> periwinkle (#a5b4fc) -> ivory (#fffff0)
const SPECTROGRAM_LUT = (() => {
  const stops = [
    [0.0, 4, 6, 15],
    [0.24, 20, 36, 90],
    [0.56, 99, 132, 255],
    [0.82, 165, 180, 252],
    [1.0, 255, 255, 240],
  ];
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255;
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s += 1) {
      if (t >= stops[s][0] && t <= stops[s + 1][0]) {
        s0 = stops[s];
        s1 = stops[s + 1];
        break;
      }
    }
    const span = Math.max(1e-6, s1[0] - s0[0]);
    const local = (t - s0[0]) / span;
    const base = i * 4;
    lut[base] = Math.round(s0[1] + (s1[1] - s0[1]) * local);
    lut[base + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * local);
    lut[base + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * local);
    lut[base + 3] = 255;
  }
  return lut;
})();

let trackSearchTextById = new Map();

const favoriteTrackIds = new Set(readFavoriteTrackIds());

const trackLoader = createTrackLoader({
  onState: (track, state) => {
    if (track?.id !== currentTrack?.id) return;
    if (state === 'error') {
      handlePlaybackFailure(STREAM_ERROR_MESSAGE);
      return;
    }
    setBuffering(state === 'buffering' || state === 'rebuffering');
    if (state === 'suspended') updatePlaybackState();
  },
  onProgress: (track, info) => {
    if (track?.id !== currentTrack?.id) return;
    updateDownloadProgress(info.fraction);
  },
  onFilled: (track) => {
    if (track?.id === currentTrack?.id) prefetchUpcoming();
  },
});

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

function announce(message) {
  if (!liveStatus || !message) return;
  liveStatus.textContent = '';
  requestAnimationFrame(() => {
    liveStatus.textContent = message;
  });
}

function prefersReducedMotion() {
  return Boolean(reducedMotionQuery?.matches);
}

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

function rebuildTrackIndex() {
  trackById = new Map(tracks.map(track => [track.id, track]));
  trackSearchTextById = new Map(tracks.map(track => [track.id, [
    track.title,
    track.fileName,
    track.groupTitle,
  ].filter(Boolean).join(' ').toLowerCase()]));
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
  let base = withoutExtension
    .replace(/\s*\[[^\]]+\]\s*$/g, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s+-\s*(?:alt|bounce|copy|export|final|master|mix|take|version|v)\s*\d*$/i, '');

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

  if (hours) return minutes ? `${hours}h\u00a0${minutes}m` : `${hours}h`;
  if (minutes) return remainingSeconds && minutes < 10 ? `${minutes}m\u00a0${remainingSeconds}s` : `${minutes}m`;
  return `${remainingSeconds}s`;
}

function setArchiveSummary() {
  const totalDuration = formatDurationSummary(totalTrackDuration(tracks));
  summary.textContent = `${tracks.length}\u00a0exported tracks${totalDuration ? ` ·\u00a0${totalDuration}\u00a0total` : ''}`;
}

function formatUploadedDate(track) {
  const timestamp = trackUploadedTimestamp(track);
  return timestamp ? dateFormatter.format(new Date(timestamp)) : '';
}

function trackSubMeta(track) {
  return [String(track.format || '').toUpperCase(), formatUploadedDate(track)].filter(Boolean).join(' · ');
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

function readStoredKey(storageKey) {
  try {
    return window.localStorage.getItem(storageKey) || '';
  } catch {
    return '';
  }
}

function writeStoredKey(storageKey, value) {
  try {
    const trimmed = String(value || '').trim();
    if (trimmed) window.localStorage.setItem(storageKey, trimmed);
    else window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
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

function updateFavoritesBadge() {
  if (!favoritesCountBadge) return;
  const total = favoriteTrackIds.size;
  favoritesCountBadge.hidden = total === 0;
  favoritesCountBadge.textContent = total ? String(total) : '';
}

function setFavoriteSyncState(state) {
  const hasKey = Boolean(readStoredKey(FAVORITES_ACCESS_KEY));
  const messages = {
    local: hasKey
      ? 'Sync key saved. Favorites sync automatically when changed.'
      : 'Favorites save locally in this browser. Add a sync key to publish favorites to the archive.',
    syncing: 'Syncing favorites with the archive…',
    synced: 'Favorites synced with the archive.',
    unauthorized: 'Favorites saved locally. Sync key was rejected; enter a valid key to sync.',
    error: 'Favorites saved locally in this browser. Archive sync is unavailable right now.',
  };
  if (syncStatus) syncStatus.textContent = messages[state] || messages.local;
  if (favoritesFilter) favoritesFilter.dataset.syncState = state;
  if (syncToggle) syncToggle.classList.toggle('has-keys', Boolean(readStoredKey(FAVORITES_ACCESS_KEY) || readStoredKey(UPLOAD_ACCESS_KEY)));
}

async function loadFavoriteTrackIds() {
  const mutationVersion = favoriteMutationVersion;
  try {
    const response = await fetch('/api/music-favorites', { cache: 'no-store' });
    if (!response.ok) {
      setFavoriteSyncState('error');
      return;
    }
    const stored = await response.json();
    favoriteRemoteExists = Boolean(stored.updatedAt);
    if (favoriteRemoteExists && mutationVersion === favoriteMutationVersion) {
      replaceFavoriteTrackIds(Array.isArray(stored.trackIds) ? stored.trackIds : []);
      render();
      syncActiveRows();
    }
    setFavoriteSyncState(favoriteRemoteExists ? 'synced' : 'local');
  } catch {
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
    if (response.status === 401) {
      writeStoredKey(FAVORITES_ACCESS_KEY, '');
      setFavoriteSyncState('unauthorized');
      return;
    }
    throw new Error(payload.error || 'Favorites could not be saved.');
  }
  favoriteRemoteExists = true;
  setFavoriteSyncState('synced');
}

function queueFavoriteSync(key) {
  if (!key) {
    setFavoriteSyncState('local');
    return;
  }
  favoriteSyncQueue = favoriteSyncQueue
    .catch(() => {})
    .then(() => favoriteStateReady)
    .then(() => writeFavoriteTrackIds(key))
    .catch(() => setFavoriteSyncState('error'));
}

function toggleFavorite(trackId) {
  const nextFavorite = !isFavoriteTrack(trackId);
  setFavoriteTrack(trackId, nextFavorite);
  const track = trackById.get(trackId);
  window.yngTrack?.('music_favorite', {
    id: String(trackId || ''),
    title: track?.title || '',
    active: nextFavorite,
  });
  announce(`${nextFavorite ? 'Added' : 'Removed'} ${track?.title || 'track'} ${nextFavorite ? 'to' : 'from'} favorites.`);
  render();
  syncActiveRows();
  const storedKey = readStoredKey(FAVORITES_ACCESS_KEY);
  if (storedKey) queueFavoriteSync(storedKey);
  else setFavoriteSyncState('local');
}

function syncFavoriteButtons(trackId) {
  list.querySelectorAll(`.music-track-favorite[data-track-id="${CSS.escape(trackId)}"]`).forEach((button) => {
    const isFavorite = isFavoriteTrack(trackId);
    const title = trackById.get(trackId)?.title || 'track';
    button.classList.toggle('is-favorite', isFavorite);
    button.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
    button.title = isFavorite ? 'Remove favorite' : 'Favorite track';
    button.setAttribute('aria-label', `${isFavorite ? 'Remove favorite' : 'Favorite'} ${title}`);
  });
  updateFavoritesBadge();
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

// Non-blocking inline sync & upload keys panel
function openSyncPanel(focusTarget = favoritesKeyInput) {
  if (!syncPanel || !syncToggle) return;
  if (favoritesKeyInput) favoritesKeyInput.value = readStoredKey(FAVORITES_ACCESS_KEY);
  if (uploadKeyInput) uploadKeyInput.value = readStoredKey(UPLOAD_ACCESS_KEY);
  syncPanel.hidden = false;
  syncToggle.setAttribute('aria-expanded', 'true');
  focusTarget?.focus();
}

function closeSyncPanel({ restoreFocus = false } = {}) {
  if (!syncPanel || !syncToggle) return;
  syncPanel.hidden = true;
  syncToggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus) syncToggle.focus();
}

// ============================================================================
// 3-Pane Studio Audio Visualizer
// - Single dark recessed surface (#070912) across all 3 panes
// - Serene calibrated resting baseline when idle/paused (ZERO idle rAF burn)
// - Offscreen swap + 1px ImageData column for spectrogram (zero string churn)
// - Cached CanvasGradients and grid layers on resize (zero per-frame allocs)
// - AudioContext suspended whenever paused or ended
// ============================================================================

function syncVisualizerCanvas(canvas, ctx, sizeRef, shouldMeasure, maxDpr = VISUALIZER_DPR_LIMIT) {
  if (!shouldMeasure && sizeRef.width && sizeRef.height) {
    return { width: sizeRef.width, height: sizeRef.height, dpr: sizeRef.dpr || 1, resized: false };
  }

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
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
  return { width, height, dpr, resized };
}

function paintStudioGrid(ctx, width, height, { logVertical = false, centerLine = false } = {}) {
  ctx.fillStyle = STUDIO_BG_HEX;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(255, 255, 240, 0.065)';
  ctx.lineWidth = 1;
  ctx.beginPath();

  if (logVertical) {
    for (const frequency of [60, 200, 1000, 5000, 12000]) {
      const x = Math.round((Math.log(frequency / 28) / Math.log(18000 / 28)) * width) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
  } else {
    const cols = 6;
    for (let i = 1; i < cols; i += 1) {
      const x = Math.round((width * i) / cols) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
  }

  const rows = 4;
  for (let i = 1; i < rows; i += 1) {
    const y = Math.round((height * i) / rows) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  if (centerLine) {
    const midY = Math.round(height * 0.5) + 0.5;
    ctx.strokeStyle = 'rgba(255, 255, 240, 0.13)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();
  }
}

function ensureVisualizerCaches(specSize, scopeSize, spectrumSize) {
  if (specSize.resized || !visualizerCaches.spectrogramScratch || !visualizerCaches.spectrogramColumn) {
    const scratch = document.createElement('canvas');
    scratch.width = specSize.width;
    scratch.height = specSize.height;
    visualizerCaches.spectrogramScratch = scratch;
    visualizerCaches.spectrogramScratchCtx = scratch.getContext('2d', { alpha: false });
    visualizerCaches.spectrogramColumn = visualizerContexts.spectrogram.createImageData(1, specSize.height);
  }

  if (scopeSize.resized || !visualizerCaches.scopeGrid) {
    const grid = document.createElement('canvas');
    grid.width = scopeSize.width * scopeSize.dpr;
    grid.height = scopeSize.height * scopeSize.dpr;
    const gCtx = grid.getContext('2d', { alpha: false });
    gCtx.setTransform(scopeSize.dpr, 0, 0, scopeSize.dpr, 0, 0);
    paintStudioGrid(gCtx, scopeSize.width, scopeSize.height, { centerLine: true });
    visualizerCaches.scopeGrid = grid;
  }

  if (spectrumSize.resized || !visualizerCaches.spectrumGrid || !visualizerCaches.spectrumFillGradient) {
    const grid = document.createElement('canvas');
    grid.width = spectrumSize.width * spectrumSize.dpr;
    grid.height = spectrumSize.height * spectrumSize.dpr;
    const gCtx = grid.getContext('2d', { alpha: false });
    gCtx.setTransform(spectrumSize.dpr, 0, 0, spectrumSize.dpr, 0, 0);
    paintStudioGrid(gCtx, spectrumSize.width, spectrumSize.height, { logVertical: true });
    visualizerCaches.spectrumGrid = grid;

    const grad = visualizerContexts.spectrum.createLinearGradient(0, 0, 0, spectrumSize.height);
    grad.addColorStop(0, 'rgba(165, 180, 252, 0.38)');
    grad.addColorStop(0.5, 'rgba(99, 132, 255, 0.2)');
    grad.addColorStop(1, 'rgba(99, 132, 255, 0.02)');
    visualizerCaches.spectrumFillGradient = grad;
  }
}

function drawRestingVisualizer(specCtx, scopeCtx, spectrumCtx, specSize, scopeSize, spectrumSize) {
  // 1. Spectrogram resting frame: calibrated studio grid + quiet baseline
  paintStudioGrid(specCtx, specSize.width, specSize.height);
  const specBaseY = Math.max(1, specSize.height - 6) + 0.5;
  specCtx.strokeStyle = 'rgba(165, 180, 252, 0.26)';
  specCtx.lineWidth = 1;
  specCtx.beginPath();
  specCtx.moveTo(0, specBaseY);
  specCtx.lineTo(specSize.width, specBaseY);
  specCtx.stroke();

  // 2. Oscilloscope resting frame: calibrated studio grid + calm flat zero-line
  scopeCtx.drawImage(visualizerCaches.scopeGrid, 0, 0, scopeSize.width, scopeSize.height);
  const midY = Math.round(scopeSize.height * 0.5) + 0.5;
  scopeCtx.strokeStyle = 'rgba(165, 180, 252, 0.42)';
  scopeCtx.lineWidth = 1.25;
  scopeCtx.beginPath();
  scopeCtx.moveTo(0, midY);
  scopeCtx.lineTo(scopeSize.width, midY);
  scopeCtx.stroke();

  // 3. Spectrum resting frame: calibrated log grid + calm flat noise-floor baseline
  spectrumCtx.drawImage(visualizerCaches.spectrumGrid, 0, 0, spectrumSize.width, spectrumSize.height);
  const floorY = Math.max(1, spectrumSize.height - 6) + 0.5;
  spectrumCtx.strokeStyle = 'rgba(165, 180, 252, 0.38)';
  spectrumCtx.lineWidth = 1.25;
  spectrumCtx.beginPath();
  spectrumCtx.moveTo(0, floorY);
  spectrumCtx.lineTo(spectrumSize.width, floorY);
  spectrumCtx.stroke();

  // Reset spectrum physics state cleanly so next track starts smoothly from floor
  spectrumMotion.raw.fill(0);
  spectrumMotion.smoothed.fill(0);
  spectrumMotion.positions.fill(0);
  spectrumMotion.previous.fill(0);
  spectrumMotion.lastTimestamp = 0;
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

function drawSpectrogram(ctx, freqData, width, height) {
  const scratch = visualizerCaches.spectrogramScratch;
  const scratchCtx = visualizerCaches.spectrogramScratchCtx;
  const column = visualizerCaches.spectrogramColumn;
  if (!scratch || !scratchCtx || !column || width < 2 || height < 2) return;

  // Offscreen copy avoids self-drawImage GPU pipeline stalls
  scratchCtx.drawImage(spectrogramCanvas, 0, 0);
  ctx.drawImage(scratch, -1, 0);

  const pixels = column.data;
  const maxIndex = freqData.length - 1;
  const heightSpan = Math.max(1, height - 1);

  for (let y = 0; y < height; y += 1) {
    const ratio = 1 - (y / heightSpan);
    const curved = ratio * ratio * ratio;
    const binIndex = Math.min(maxIndex, Math.floor(curved * maxIndex));
    const intensity = Math.min(255, Math.floor(Math.pow(freqData[binIndex] / 255, 1.12) * 255));
    const lutBase = intensity * 4;
    const pixelBase = y * 4;
    pixels[pixelBase] = SPECTROGRAM_LUT[lutBase];
    pixels[pixelBase + 1] = SPECTROGRAM_LUT[lutBase + 1];
    pixels[pixelBase + 2] = SPECTROGRAM_LUT[lutBase + 2];
    pixels[pixelBase + 3] = 255;
  }

  ctx.putImageData(column, width - 1, 0);
}

function drawScope(ctx, data, width, height) {
  ctx.drawImage(visualizerCaches.scopeGrid, 0, 0, width, height);

  const mid = height * 0.5;
  const sampleCount = data.length;
  const step = Math.max(1, Math.floor(sampleCount / Math.max(120, width)));
  const scaleY = height * 0.38;

  const tracePath = () => {
    ctx.beginPath();
    for (let i = 0; i < sampleCount; i += step) {
      const x = (i / Math.max(1, sampleCount - 1)) * width;
      const y = mid - data[i] * scaleY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  };

  // Soft wide under-stroke replaces expensive shadowBlur
  ctx.strokeStyle = 'rgba(165, 180, 252, 0.22)';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  tracePath();
  ctx.stroke();

  ctx.strokeStyle = '#fffff0';
  ctx.lineWidth = 1.5;
  tracePath();
  ctx.stroke();
}

function sampleLogSpectrum(freqData) {
  const { raw, smoothed } = spectrumMotion;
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
      if (freqData[bin] > peak) peak = freqData[bin];
    }

    const next = Math.pow(peak / 255, 1.15);
    raw[index] = next;
    const response = next > smoothed[index] ? 0.56 : 0.14;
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
      state.positions[index] = Number.isFinite(next) ? clamp(next, 0, 1.04) : state.smoothed[index];
    }
  }
}

function traceSpectrum(ctx, values, width, height) {
  const baseline = height - 4;
  ctx.beginPath();
  for (let index = 0; index < values.length; index += 1) {
    const x = (index / Math.max(1, values.length - 1)) * width;
    const value = clamp(values[index]);
    const y = baseline - value * (height - 14);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function drawSpectrum(ctx, freqData, width, height, timestamp) {
  sampleLogSpectrum(freqData);
  stepSpectrumString(timestamp);

  ctx.drawImage(visualizerCaches.spectrumGrid, 0, 0, width, height);

  // Subtle raw peak envelope
  traceSpectrum(ctx, spectrumMotion.raw, width, height);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fillStyle = 'rgba(99, 132, 255, 0.14)';
  ctx.fill();

  // Smoothed harmonic curve with cached vertical gradient
  traceSpectrum(ctx, spectrumMotion.positions, width, height);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fillStyle = visualizerCaches.spectrumFillGradient;
  ctx.fill();

  ctx.strokeStyle = '#fffff0';
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  traceSpectrum(ctx, spectrumMotion.positions, width, height);
  ctx.stroke();
}

function isVisualizerLive() {
  return Boolean(
    analyserNode
    && currentTrack
    && !audio.paused
    && !audio.ended
    && !visualizerError
    && !prefersReducedMotion()
    && !visualizerCollapsed
    && document.visibilityState !== 'hidden'
  );
}

function updateVisualizerState(live = isVisualizerLive()) {
  if (!visualizer) return;

  let label = 'Idle';
  if (visualizerError) label = 'Offline';
  else if (prefersReducedMotion()) label = 'Static';
  else if (live) label = 'Live';
  else if (playbackError) label = 'Idle';
  else if (currentTrack && audio.paused) label = 'Paused';
  else if (currentTrack) label = 'Ready';

  const stateKey = `${label}:${Boolean(currentTrack)}:${Boolean(visualizerError)}`;
  if (stateKey === visualizerStateKey) return;
  visualizerStateKey = stateKey;

  visualizer.classList.toggle('is-live', live);
  visualizer.classList.toggle('has-track', Boolean(currentTrack));
  visualizer.classList.toggle('is-offline', Boolean(visualizerError));
  if (visualizerStatus) visualizerStatus.textContent = label;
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
  if (!visualizer || visualizerError) return false;

  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) {
    visualizerError = 'Web Audio unavailable';
    updateVisualizerState(false);
    return false;
  }

  try {
    if (!audioContext) {
      audioContext = new AudioContextConstructor();
    }

    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    if (analyserNode) return true;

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

function suspendVisualizerAudio() {
  if (audioContext && audioContext.state === 'running') {
    audioContext.suspend().catch(() => {});
  }
}

function pauseVisualizerPlayback() {
  suspendVisualizerAudio();
  updateVisualizerState(false);
  syncVisualizerLoop();
  renderVisualizerRestingOnce();
}

function renderVisualizerRestingOnce() {
  if (visualizerCollapsed || !spectrogramCanvas || !scopeCanvas || !spectrumCanvas) return;
  const specCtx = visualizerContexts.spectrogram;
  const scopeCtx = visualizerContexts.scope;
  const spectrumCtx = visualizerContexts.spectrum;
  if (!specCtx || !scopeCtx || !spectrumCtx) return;

  const specSize = syncVisualizerCanvas(spectrogramCanvas, specCtx, visualizerSizes.spectrogram, visualizerNeedsResize, 1);
  const scopeSize = syncVisualizerCanvas(scopeCanvas, scopeCtx, visualizerSizes.scope, visualizerNeedsResize);
  const spectrumSize = syncVisualizerCanvas(spectrumCanvas, spectrumCtx, visualizerSizes.spectrum, visualizerNeedsResize);
  visualizerNeedsResize = false;

  ensureVisualizerCaches(specSize, scopeSize, spectrumSize);
  drawRestingVisualizer(specCtx, scopeCtx, spectrumCtx, specSize, scopeSize, spectrumSize);
}

function drawVisualizerLiveFrame(timestamp = 0) {
  if (visualizerCollapsed || !spectrogramCanvas || !scopeCanvas || !spectrumCanvas) return;
  const specCtx = visualizerContexts.spectrogram;
  const scopeCtx = visualizerContexts.scope;
  const spectrumCtx = visualizerContexts.spectrum;
  if (!specCtx || !scopeCtx || !spectrumCtx) return;

  const shouldMeasure = visualizerNeedsResize;
  const specSize = syncVisualizerCanvas(spectrogramCanvas, specCtx, visualizerSizes.spectrogram, shouldMeasure, 1);
  const scopeSize = syncVisualizerCanvas(scopeCanvas, scopeCtx, visualizerSizes.scope, shouldMeasure);
  const spectrumSize = syncVisualizerCanvas(spectrumCanvas, spectrumCtx, visualizerSizes.spectrum, shouldMeasure);
  visualizerNeedsResize = false;

  ensureVisualizerCaches(specSize, scopeSize, spectrumSize);

  if (specSize.resized) {
    paintStudioGrid(specCtx, specSize.width, specSize.height);
  }

  if (!visualizerBuffers.freq || visualizerBuffers.freq.length !== analyserNode.frequencyBinCount) {
    visualizerBuffers.freq = new Uint8Array(analyserNode.frequencyBinCount);
  }
  if (!visualizerBuffers.time || visualizerBuffers.time.length !== analyserNode.fftSize) {
    visualizerBuffers.time = new Float32Array(analyserNode.fftSize);
    visualizerBuffers.timeByte = new Uint8Array(analyserNode.fftSize);
  }

  analyserNode.getByteFrequencyData(visualizerBuffers.freq);
  const timeData = readTimeDomain(analyserNode, visualizerBuffers.time, visualizerBuffers.timeByte);

  drawSpectrogram(specCtx, visualizerBuffers.freq, specSize.width, specSize.height);
  drawScope(scopeCtx, timeData, scopeSize.width, scopeSize.height);
  drawSpectrum(spectrumCtx, visualizerBuffers.freq, spectrumSize.width, spectrumSize.height, timestamp);
}

function shouldRunVisualizerLoop() {
  return isVisualizerLive() && visualizerInView;
}

function runVisualizerFrame(timestamp) {
  visualizerRaf = 0;
  if (!shouldRunVisualizerLoop()) return;

  if (timestamp - visualizerLastFrame >= VISUALIZER_ACTIVE_FRAME_MS) {
    visualizerLastFrame = timestamp;
    drawVisualizerLiveFrame(timestamp);
  }
  visualizerRaf = requestAnimationFrame(runVisualizerFrame);
}

function syncVisualizerLoop() {
  if (!shouldRunVisualizerLoop()) {
    if (visualizerRaf) {
      cancelAnimationFrame(visualizerRaf);
      visualizerRaf = 0;
    }
    return;
  }
  if (!visualizerRaf) {
    visualizerLastFrame = 0;
    visualizerRaf = requestAnimationFrame(runVisualizerFrame);
  }
}

function applyVisualizerDisclosure() {
  if (!visualizerBay || !visualizerToggle) return;
  visualizerBay.hidden = visualizerCollapsed;
  visualizerToggle.setAttribute('aria-expanded', visualizerCollapsed ? 'false' : 'true');
  if (visualizerToggleLabel) {
    visualizerToggleLabel.textContent = visualizerCollapsed ? 'Show scopes' : 'Hide scopes';
  }
  visualizer.classList.toggle('is-collapsed', visualizerCollapsed);
  visualizer.classList.toggle('is-expanded', !visualizerCollapsed);

  if (visualizerCollapsed) {
    syncVisualizerLoop();
  } else {
    visualizerNeedsResize = true;
    requestAnimationFrame(() => {
      renderVisualizerRestingOnce();
      updateVisualizerState();
      syncVisualizerLoop();
    });
  }
}

function initVisualizer() {
  if (!visualizer) return;
  applyVisualizerDisclosure();

  visualizerToggle?.addEventListener('click', () => {
    visualizerCollapsed = !visualizerCollapsed;
    applyVisualizerDisclosure();
  });

  document.addEventListener('visibilitychange', () => {
    updateVisualizerState();
    syncVisualizerLoop();
  });

  window.addEventListener('resize', () => {
    visualizerNeedsResize = true;
    if (!shouldRunVisualizerLoop()) renderVisualizerRestingOnce();
  }, { passive: true });

  reducedMotionQuery?.addEventListener?.('change', () => {
    updateVisualizerState();
    syncVisualizerLoop();
    if (!shouldRunVisualizerLoop()) renderVisualizerRestingOnce();
  });

  if ('ResizeObserver' in window && visualizerBay) {
    new ResizeObserver(() => {
      if (visualizerCollapsed) return;
      visualizerNeedsResize = true;
      if (!shouldRunVisualizerLoop()) renderVisualizerRestingOnce();
    }).observe(visualizerBay);
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visualizerInView = entry.isIntersecting;
      syncVisualizerLoop();
    }, { rootMargin: '180px 0px' }).observe(visualizer);
  }
}

// ============================================================================
// Upload pipeline (uses inline Keys panel instead of window.prompt)
// ============================================================================

function setUploadStatus(message, progress = null) {
  uploadStatus.textContent = message;
  const hasMessage = Boolean(message);
  const hasProgress = Number.isFinite(progress);
  if (uploadFeedback) {
    uploadFeedback.hidden = !hasMessage && !hasProgress;
    uploadFeedback.classList.toggle('has-progress', hasProgress);
  }
  upload.classList.toggle('has-status', hasMessage);
  upload.classList.toggle('has-progress', hasProgress);
  if (uploadProgressBar) {
    const clamped = hasProgress ? clamp(progress, 0, 1) : 0;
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
  return fileName.split('.').pop()?.toLowerCase() || '';
}

function isUploadableAudio(file) {
  return Object.hasOwn(UPLOAD_CONTENT_TYPES, uploadFormat(file.name));
}

function uploadContentType(file) {
  const format = uploadFormat(file.name);
  return file.type || UPLOAD_CONTENT_TYPES[format] || 'application/octet-stream';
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
    if (response.status === 401) writeStoredKey(UPLOAD_ACCESS_KEY, '');
    throw new Error(payload.error || 'Upload failed.');
  }
  return payload;
}

function applyCatalog(catalog) {
  if (!catalog?.tracks?.length) return;
  catalogLoaded = true;
  tracks = sortTracks(catalog.tracks);
  rebuildTrackIndex();
  setArchiveSummary();
  render();
  updatePlayerText(currentTrack);
  updatePlaybackState();
  syncActiveRows();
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
    setUploadStatus('Select MP3 or WAV files to upload.');
    return;
  }

  const key = readStoredKey(UPLOAD_ACCESS_KEY);
  if (!key) {
    pendingUploadFiles = files;
    pendingUploadGroup = group;
    setUploadStatus(`Enter an upload key below to upload ${files.length} file${files.length === 1 ? '' : 's'}.`);
    openSyncPanel(uploadKeyInput);
    return;
  }

  pendingUploadFiles = null;
  isUploading = true;
  upload.classList.add('is-uploading');

  try {
    for (const [index, file] of files.entries()) {
      await uploadFile(file, key, index + 1, files.length, group);
    }
    const doneMessage = group
      ? `Added ${files.length} track${files.length === 1 ? '' : 's'} to ${groupLabel(group)}.`
      : `Uploaded ${files.length} track${files.length === 1 ? '' : 's'}.`;
    setUploadStatus(doneMessage, 1);
    announce(doneMessage);
  } catch (error) {
    setUploadStatus(error.message || 'Upload failed.');
  } finally {
    isUploading = false;
    pendingUploadGroup = null;
    upload.classList.remove('is-uploading', 'is-dragging');
    uploadInput.value = '';
  }
}

// ============================================================================
// Accessible Track Card & Group Rendering (WCAG 4.1.2: zero nested buttons)
// ============================================================================

function trackArtworkUrl(track) {
  return track.artworkUrl || track.artwork?.url || track.imageUrl || '';
}

function createStarSvg() {
  return `
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="m12 3.6 2.6 5.2 5.8.8-4.2 4.1 1 5.7-5.2-2.7-5.2 2.7 1-5.7-4.2-4.1 5.8-.8z"></path>
    </svg>
  `;
}

function renderFavoriteButton(track) {
  const isFavorite = isFavoriteTrack(track.id);
  const favorite = document.createElement('button');
  favorite.type = 'button';
  favorite.className = 'music-track-favorite';
  favorite.dataset.trackId = track.id;
  favorite.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
  favorite.setAttribute('aria-label', `${isFavorite ? 'Remove favorite' : 'Favorite'} ${track.title}`);
  favorite.title = isFavorite ? 'Remove favorite' : 'Favorite track';
  if (isFavorite) favorite.classList.add('is-favorite');
  favorite.innerHTML = createStarSvg();
  return favorite;
}

function renderGroupToggle(group, isExpanded) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'music-group-action music-group-toggle';
  button.dataset.action = 'toggle-group';
  button.dataset.groupId = group.id;
  button.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
  button.setAttribute('aria-controls', groupElementId(group));
  button.setAttribute(
    'aria-label',
    `${isExpanded ? 'Collapse' : 'Show'} ${group.tracks.length} tracks in ${group.primary.title}`,
  );
  button.title = isExpanded ? 'Collapse versions' : `Show ${group.tracks.length} versions`;
  button.innerHTML = `
    <span class="music-group-count">${group.tracks.length}</span>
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

function renderTrack(track, options = {}) {
  const {
    group = null,
    variant = false,
    artworkUrl = trackArtworkUrl(track),
    cardIndex = 99,
    groupActions = null,
  } = options;

  const isActive = currentTrack?.id === track.id;
  const isPlaying = isActive && !audio.paused;

  const article = document.createElement('article');
  article.className = variant ? 'music-archive-track music-track-variant' : 'music-archive-track';
  article.dataset.trackId = track.id;
  if (isActive) article.classList.add('is-active');
  if (isPlaying) article.classList.add('is-playing');

  // Dedicated play button owns disc + title + metadata; sibling buttons sit outside it.
  const playButton = document.createElement('button');
  playButton.type = 'button';
  playButton.className = 'music-track-play';
  playButton.dataset.trackId = track.id;
  playButton.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  playButton.setAttribute('aria-label', `${isPlaying ? 'Pause' : 'Play'} ${track.title}`);
  playButton.title = track.title;

  const record = document.createElement('span');
  record.className = 'music-track-record';
  record.setAttribute('aria-hidden', 'true');

  const artwork = document.createElement('img');
  const fallbackArtworkUrl = fallbackTrackArtworkUrl(group?.id || track.id);
  const imageSize = variant ? 44 : 160;
  artwork.width = imageSize;
  artwork.height = imageSize;
  artwork.alt = '';
  artwork.decoding = 'async';
  artwork.loading = !variant && cardIndex < 5 ? 'eager' : 'lazy';
  if (!variant && cardIndex < 2) {
    artwork.setAttribute('fetchpriority', 'high');
  }
  artwork.src = artworkUrl || fallbackArtworkUrl;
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
  title.textContent = track.title;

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

  const favoriteButton = renderFavoriteButton(track);

  if (variant) {
    article.append(playButton, favoriteButton);
  } else {
    const bar = document.createElement('div');
    bar.className = 'music-card-bar';
    bar.append(favoriteButton);
    if (groupActions) bar.append(groupActions);
    article.append(bar, playButton);
  }

  return article;
}

function renderGroup(group, cardIndex) {
  const artworkUrl = group.tracks.map(trackArtworkUrl).find(Boolean) || '';
  if (group.tracks.length === 1) {
    return renderTrack(group.primary, { group, artworkUrl, cardIndex });
  }

  const isExpanded = isGroupExpanded(group);
  const wrapper = document.createElement('div');
  wrapper.className = `music-track-group has-variants${isExpanded ? ' is-expanded' : ' is-collapsed'}`;
  wrapper.dataset.groupId = group.id;

  const actions = document.createElement('div');
  actions.className = 'music-track-group-actions';
  actions.append(renderGroupUpload(group), renderGroupToggle(group, isExpanded));

  const primaryCard = renderTrack(group.primary, {
    group,
    artworkUrl,
    cardIndex,
    groupActions: actions,
  });

  const variants = document.createElement('div');
  variants.className = 'music-track-variants';
  variants.id = groupElementId(group);
  variants.setAttribute('aria-label', `Versions of ${group.primary.title}`);
  if (isExpanded) {
    variants.replaceChildren(...group.tracks.slice(1).map(track => (
      renderTrack(track, { group, variant: true, artworkUrl })
    )));
  }

  wrapper.append(primaryCard, variants);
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

function syncTrackRow(trackId) {
  if (!trackId) return;
  list.querySelectorAll(`.music-archive-track[data-track-id="${CSS.escape(trackId)}"]`).forEach((article) => {
    const track = trackById.get(article.dataset.trackId);
    if (!track) return;

    const isActive = track.id === currentTrack?.id;
    const isPlaying = isActive && !audio.paused;
    article.classList.toggle('is-active', isActive);
    article.classList.toggle('is-playing', isPlaying);

    const playButton = article.querySelector('.music-track-play');
    if (playButton) {
      playButton.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      playButton.setAttribute('aria-label', `${isPlaying ? 'Pause' : 'Play'} ${track.title}`);
    }

    const duration = article.querySelector('.music-track-duration');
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

// ============================================================================
// Studio Player State & Error Handling
// ============================================================================

function syncPlayerGlyphs() {
  const state = isBuffering && currentTrack
    ? 'loading'
    : (currentTrack && !audio.paused ? 'pause' : 'play');

  Object.entries(playerGlyphs).forEach(([key, glyph]) => {
    if (glyph) glyph.dataset.current = key === state ? 'true' : 'false';
  });
}

function updatePlayerText(track = currentTrack) {
  playerTitle.textContent = track?.title || 'Select a track';
  playerTitle.title = track?.title || '';

  const hasError = Boolean(playbackError);
  playerMeta.classList.toggle('is-error', hasError);

  if (hasError) {
    playerMeta.textContent = playbackError;
  } else if (track) {
    playerMeta.textContent = isBuffering ? bufferingLabel() : trackSubMeta(track);
  } else {
    playerMeta.textContent = 'Choose a track above to listen';
  }
  playerDuration.textContent = formatClock(currentDuration(track));
}

function setBuffering(next) {
  const wasBuffering = isBuffering;
  isBuffering = Boolean(next);
  playerToggle.classList.toggle('is-buffering', isBuffering && Boolean(currentTrack));
  visualizer?.classList.toggle('is-buffering', isBuffering && Boolean(currentTrack));
  syncPlayerGlyphs();
  if (wasBuffering !== isBuffering) {
    updatePlayerText();
    syncCurrentRowProgress();
  }
}

function handlePlaybackFailure(message) {
  if (playbackError === message && !isBuffering) return;
  isBuffering = false;
  playbackError = message;
  playerToggle.classList.remove('is-buffering');
  visualizer?.classList.remove('is-buffering');
  pauseVisualizerPlayback();
  updatePlayerText();
  updatePlaybackState();
  announce(message);
}

function bufferingLabel() {
  const pct = Math.round(downloadFraction * 100);
  return pct > 0 && pct < 100 ? `Buffering · ${pct}%` : 'Buffering…';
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

function updatePlaybackState() {
  const hasTrack = Boolean(currentTrack);
  const isPlaying = hasTrack && !audio.paused;
  const label = hasTrack
    ? `${isBuffering ? 'Loading' : (audio.paused ? 'Play' : 'Pause')} ${currentTrack.title}`
    : 'Select a track to play';

  playerToggle.disabled = !hasTrack;
  playerPrevious.disabled = !hasTrack;
  playerNext.disabled = !hasTrack;
  playerShuffle.disabled = !trackGroups.length;
  playerProgress.disabled = !hasTrack || Boolean(playbackError);
  playerToggle.classList.toggle('is-playing', isPlaying);
  playerToggle.setAttribute('aria-label', label);
  playerToggle.title = label;
  const srLabel = playerToggle.querySelector('.music-player-toggle-label');
  if (srLabel) srLabel.textContent = isPlaying ? 'Pause' : 'Play';
  syncPlayerGlyphs();
  syncPlayerFavorite();
  syncActiveRows();
}

function updateProgress() {
  const duration = currentDuration();
  const progress = duration ? Math.min(1, Math.max(0, audio.currentTime / duration)) : 0;
  if (!isSeeking) {
    playerProgress.value = duration ? String(progress * 1000) : '0';
  }
  playerProgress.style.setProperty('--player-progress', `${progress * 100}%`);
  playerCurrent.textContent = formatClock(audio.currentTime);
  playerDuration.textContent = formatClock(duration);
  updateBufferedDisplay();
  syncCurrentRowProgress();
}

async function startAudioPlayback() {
  if (audio.ended) audio.currentTime = 0;
  const playPromise = audio.play();
  startVisualizerPlayback().catch(() => updateVisualizerState(false));
  await playPromise;
}

async function playTrack(track) {
  const isNewTrack = currentTrack?.id !== track.id;
  previousActiveTrackId = currentTrack?.id || null;
  currentTrack = track;
  playbackError = '';
  const token = playToken += 1;

  window.yngTrack?.('music_play', {
    id: track.id,
    title: track.title,
    format: track.format,
  });

  updatePlayerText(track);
  updatePlaybackState();

  if (isNewTrack || !audio.src) {
    downloadFraction = 0;
    updateDownloadProgress(0);
    const result = await trackLoader.attach(audio, track).catch(() => ({ source: 'error' }));
    if (token !== playToken) return;
    if (result?.source === 'aborted') return;
    if (result?.source === 'error') {
      handlePlaybackFailure(STREAM_ERROR_MESSAGE);
      return;
    }
  }

  try {
    await startAudioPlayback();
  } catch (error) {
    if (token !== playToken || error?.name === 'AbortError') return;
    if (error?.name === 'NotAllowedError') {
      setBuffering(false);
      updatePlaybackState();
      updateVisualizerState(false);
      return;
    }
    handlePlaybackFailure(STREAM_ERROR_MESSAGE);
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
  const now = performance.now();
  const isRapidSecondPress = now - lastPreviousClickAt <= TRANSPORT_DOUBLE_CLICK_MS;
  lastPreviousClickAt = isRapidSecondPress ? -Infinity : now;

  if (isRapidSecondPress) {
    const previousTrack = previousVisibleTrack();
    if (previousTrack) playTrack(previousTrack);
    return;
  }

  audio.currentTime = 0;
  updateProgress();
}

function playNextTrack() {
  if (!currentTrack) return;
  const now = performance.now();
  if (now - lastNextClickAt <= TRANSPORT_DOUBLE_CLICK_MS) return;
  lastNextClickAt = now;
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
  if (mobileMediaQuery?.matches) return GROUPS_PER_PAGE_2COL;
  if (threeColMediaQuery?.matches) return GROUPS_PER_PAGE_3COL;
  if (fourColMediaQuery?.matches) return GROUPS_PER_PAGE_4COL;
  return GROUPS_PER_PAGE_5COL;
}

function renderGroupList(groups) {
  list.setAttribute('aria-busy', 'true');
  list.replaceChildren(...groups.map((group, index) => renderGroup(group, index)));
  list.setAttribute('aria-busy', 'false');
}

function updatePagination(totalGroups) {
  const pageSize = groupsPerPage();
  const pageCount = Math.max(1, Math.ceil(totalGroups / pageSize));
  currentGroupPage = Math.min(currentGroupPage, pageCount - 1);
  const start = currentGroupPage * pageSize;
  const end = Math.min(totalGroups, start + pageSize);

  pagination.hidden = totalGroups <= pageSize;
  pagePrevious.disabled = currentGroupPage === 0;
  pageNext.disabled = currentGroupPage >= pageCount - 1;
  pageStatus.textContent = totalGroups
    ? `${start + 1}–${end} of ${totalGroups}`
    : '';

  return { start, end };
}

function renderEmptyState(rawQuery) {
  const container = document.createElement('div');
  container.className = 'music-archive-empty';

  const message = document.createElement('p');
  if (!catalogLoaded) {
    message.textContent = 'Loading tracks…';
    container.append(message);
    return container;
  }

  if (rawQuery && showFavoritesOnly) {
    message.textContent = `No favorite tracks match “${rawQuery}”.`;
  } else if (rawQuery) {
    message.textContent = `No tracks match “${rawQuery}”.`;
  } else if (showFavoritesOnly) {
    message.textContent = 'No favorite tracks saved yet. Click the star on any track to save it here.';
  } else {
    message.textContent = 'No tracks available in the archive.';
  }
  container.append(message);

  if (rawQuery || showFavoritesOnly) {
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'music-action-btn music-clear-filters';
    resetBtn.textContent = 'Clear filters';
    container.append(resetBtn);
  }

  return container;
}

function render() {
  const rawQuery = search.value.trim();
  const query = rawQuery.toLowerCase();
  const isFiltered = Boolean(query) || showFavoritesOnly;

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
  const filteredDuration = formatDurationSummary(totalTrackDuration(filteredGroups.flatMap(group => group.tracks)));

  visibleGroups = filteredGroups;
  list.classList.toggle('is-filtered', isFiltered);

  if (filteredGroups.length) {
    const { start, end } = updatePagination(filteredGroups.length);
    renderGroupList(filteredGroups.slice(start, end));
  } else {
    list.replaceChildren(renderEmptyState(rawQuery));
    list.setAttribute('aria-busy', catalogLoaded ? 'false' : 'true');
    updatePagination(0);
  }

  favoritesFilter?.classList.toggle('is-active', showFavoritesOnly);
  favoritesFilter?.setAttribute('aria-pressed', showFavoritesOnly ? 'true' : 'false');
  updateFavoritesBadge();

  if (!catalogLoaded) {
    count.textContent = '';
  } else if (isFiltered) {
    count.textContent = [
      `${filteredTrackCount} of ${tracks.length} tracks`,
      filteredDuration,
      `${filteredGroups.length} ${filteredGroups.length === 1 ? 'group' : 'groups'}`,
    ].filter(Boolean).join(' · ');
  } else {
    count.textContent = `${filteredGroups.length} groups`;
  }

  return filteredTrackCount;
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
    // Checked-in catalog below keeps local/static builds functional.
  }

  try {
    const { default: fallbackCatalog } = await import('./data/yng-music.json');
    applyCatalog(fallbackCatalog);
  } catch {
    catalogLoaded = true;
    render();
  }
}

// ============================================================================
// Fluid background wiring (WCAG 2.2.2 Pause Motion control)
// ============================================================================

function syncFluidToggleUi(paused) {
  if (!fluidToggleBtn) return;
  const isPaused = Boolean(paused);
  fluidToggleBtn.dataset.paused = isPaused ? 'true' : 'false';
  const textEl = fluidToggleBtn.querySelector('.fluid-toggle-text');
  if (textEl) textEl.textContent = isPaused ? 'Play motion' : 'Pause motion';
  else fluidToggleBtn.textContent = isPaused ? 'Play motion' : 'Pause motion';
}

function readInitialFluidPaused() {
  try {
    const stored = window.sessionStorage.getItem(FLUID_PAUSED_STORAGE_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // Ignore storage restrictions.
  }
  return prefersReducedMotion();
}

function initFluidControl() {
  syncFluidToggleUi(readInitialFluidPaused());

  fluidToggleBtn?.addEventListener('click', () => {
    let paused = false;
    if (fluidController && typeof fluidController.toggle === 'function') {
      fluidController.toggle();
      paused = Boolean(fluidController.isPaused?.());
      syncFluidToggleUi(paused);
    } else if (window.__yngFluid && typeof window.__yngFluid.toggle === 'function') {
      window.__yngFluid.toggle();
      paused = Boolean(window.__yngFluid.isPaused?.());
      syncFluidToggleUi(paused);
    } else {
      window.dispatchEvent(new CustomEvent('yng:fluid-toggle'));
      paused = fluidToggleBtn.dataset.paused !== 'true';
      try {
        window.sessionStorage.setItem(FLUID_PAUSED_STORAGE_KEY, paused ? '1' : '0');
      } catch {
        // Ignore storage restrictions.
      }
      syncFluidToggleUi(paused);
    }
    window.yngTrack?.('fluid_toggle', { paused });
  });

  window.addEventListener('yng:fluid-state', (event) => {
    if (typeof event?.detail?.paused === 'boolean') {
      syncFluidToggleUi(event.detail.paused);
    }
  });

  requestAnimationFrame(() => {
    requestAnimationFrame(async () => {
      try {
        const { initFluidSimulation } = await import('./js/webgl/FluidSimulation.js');
        const controller = initFluidSimulation();
        fluidController = controller || window.__yngFluid || null;
        if (fluidController && typeof fluidController.isPaused === 'function') {
          syncFluidToggleUi(fluidController.isPaused());
        } else if (document.documentElement.classList.contains('no-fluid') && fluidToggleBtn) {
          fluidToggleBtn.hidden = true;
        }
      } catch {
        if (fluidToggleBtn) fluidToggleBtn.hidden = true;
      }
    });
  });
}

// ============================================================================
// Event bindings
// ============================================================================

search.addEventListener('input', () => {
  if (searchRenderRaf) cancelAnimationFrame(searchRenderRaf);
  searchRenderRaf = requestAnimationFrame(() => {
    searchRenderRaf = 0;
    currentGroupPage = 0;
    const results = render();
    window.clearTimeout(searchTrackTimer);
    const query = search.value.trim();
    if (!query) {
      lastTrackedSearch = '';
      return;
    }
    searchTrackTimer = window.setTimeout(() => {
      const currentQuery = search.value.trim();
      if (!currentQuery || currentQuery === lastTrackedSearch) return;
      lastTrackedSearch = currentQuery;
      window.yngTrack?.('music_search', { query: currentQuery, results });
    }, 650);
  });
});

sort.addEventListener('change', () => {
  currentGroupPage = 0;
  tracks = sortTracks(tracks);
  rebuildTrackIndex();
  render();
  syncActiveRows();
});

favoritesFilter?.addEventListener('click', () => {
  currentGroupPage = 0;
  showFavoritesOnly = !showFavoritesOnly;
  render();
  syncActiveRows();
});

pagePrevious?.addEventListener('click', () => {
  if (currentGroupPage === 0) return;
  currentGroupPage -= 1;
  render();
  list.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
});

pageNext?.addEventListener('click', () => {
  currentGroupPage += 1;
  render();
  list.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
});

syncToggle?.addEventListener('click', () => {
  if (syncPanel.hidden) openSyncPanel();
  else closeSyncPanel();
});

syncClose?.addEventListener('click', () => closeSyncPanel({ restoreFocus: true }));

syncPanel?.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSyncPanel({ restoreFocus: true });
  }
});

syncForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  const nextFavKey = favoritesKeyInput?.value.trim() || '';
  const nextUploadKey = uploadKeyInput?.value.trim() || '';
  writeStoredKey(FAVORITES_ACCESS_KEY, nextFavKey);
  writeStoredKey(UPLOAD_ACCESS_KEY, nextUploadKey);
  setFavoriteSyncState('local');

  if (nextFavKey && favoriteTrackIds.size) {
    queueFavoriteSync(nextFavKey);
  }

  const queuedFiles = pendingUploadFiles;
  const queuedGroup = pendingUploadGroup;
  closeSyncPanel({ restoreFocus: !queuedFiles });
  announce('Archive keys updated.');

  if (queuedFiles?.length && nextUploadKey) {
    uploadFiles(queuedFiles, queuedGroup);
  }
});

syncClear?.addEventListener('click', () => {
  writeStoredKey(FAVORITES_ACCESS_KEY, '');
  writeStoredKey(UPLOAD_ACCESS_KEY, '');
  if (favoritesKeyInput) favoritesKeyInput.value = '';
  if (uploadKeyInput) uploadKeyInput.value = '';
  pendingUploadFiles = null;
  setFavoriteSyncState('local');
  announce('Stored archive keys cleared.');
});

list.addEventListener('click', (event) => {
  const clearBtn = event.target.closest('.music-clear-filters');
  if (clearBtn) {
    search.value = '';
    showFavoritesOnly = false;
    currentGroupPage = 0;
    render();
    search.focus();
    return;
  }

  const favoriteButton = event.target.closest('.music-track-favorite');
  if (favoriteButton) {
    toggleFavorite(favoriteButton.dataset.trackId);
    return;
  }

  const actionButton = event.target.closest('.music-group-action');
  if (actionButton) {
    const group = trackGroups.find(nextGroup => nextGroup.id === actionButton.dataset.groupId);
    if (!group) return;

    if (actionButton.dataset.action === 'toggle-group') {
      if (isGroupExpanded(group)) {
        expandedGroups.delete(group.id);
        collapsedGroups.add(group.id);
      } else {
        collapsedGroups.delete(group.id);
        expandedGroups.add(group.id);
      }
      render();
      syncActiveRows();
    }

    if (actionButton.dataset.action === 'upload-group') {
      pendingUploadGroup = group;
      setUploadStatus(`Choose audio for ${groupLabel(group)}.`);
      uploadInput.click();
    }
    return;
  }

  const playButton = event.target.closest('.music-track-play');
  if (!playButton) return;

  const track = trackById.get(playButton.dataset.trackId);
  if (!track) return;

  if (currentTrack?.id === track.id && !playbackError) {
    if (trackLoader.forceStart()) return;
    if (audio.paused) {
      startAudioPlayback().catch((error) => {
        if (error?.name !== 'AbortError' && error?.name !== 'NotAllowedError') {
          handlePlaybackFailure(STREAM_ERROR_MESSAGE);
        } else {
          updatePlaybackState();
          updateVisualizerState(false);
        }
      });
    } else {
      audio.pause();
    }
  } else {
    playTrack(track);
  }
});

// Fine-pointer mouse-only hover dwell prefetch (respects Outtrue no-sticky-hover)
let hoverPrefetchTimer = 0;
let hoverPrefetchTrackId = null;
list.addEventListener('pointerover', (event) => {
  if (event.pointerType !== 'mouse') return;
  const playButton = event.target.closest('.music-track-play');
  if (!playButton) return;
  const track = trackById.get(playButton.dataset.trackId);
  if (!track || track.id === currentTrack?.id || track.id === hoverPrefetchTrackId) return;
  window.clearTimeout(hoverPrefetchTimer);
  hoverPrefetchTrackId = track.id;
  hoverPrefetchTimer = window.setTimeout(() => {
    hoverPrefetchTrackId = null;
    trackLoader.prefetch(track);
  }, 180);
});

list.addEventListener('pointerout', (event) => {
  if (event.pointerType !== 'mouse') return;
  if (event.target.closest('.music-track-play')) {
    window.clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTrackId = null;
  }
});

playerToggle.addEventListener('click', () => {
  if (!currentTrack) return;
  if (playbackError) {
    playTrack(currentTrack);
    return;
  }
  if (trackLoader.forceStart()) return;
  if (audio.paused) {
    startAudioPlayback().catch((error) => {
      if (error?.name !== 'AbortError' && error?.name !== 'NotAllowedError') {
        handlePlaybackFailure(STREAM_ERROR_MESSAGE);
      } else {
        updatePlaybackState();
        updateVisualizerState(false);
      }
    });
  } else {
    audio.pause();
  }
});

playerPrevious.addEventListener('click', restartOrPlayPrevious);
playerNext.addEventListener('click', playNextTrack);
playerShuffle.addEventListener('click', shuffleTrack);
playerFavorite.addEventListener('click', () => {
  if (!currentTrack) return;
  toggleFavorite(currentTrack.id);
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
  updatePlayerText();
  updateProgress();
});

audio.addEventListener('timeupdate', updateProgress);

audio.addEventListener('play', () => {
  playbackError = '';
  updatePlaybackState();
  updateVisualizerState();
  syncVisualizerLoop();
});

audio.addEventListener('playing', () => {
  playbackError = '';
  setBuffering(false);
  startVisualizerPlayback().catch(() => updateVisualizerState(false));
});

function gateHolding() {
  return trackLoader.isGateWaiting() || trackLoader.isGatePaused();
}

audio.addEventListener('canplay', () => {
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
  if (currentTrack) handlePlaybackFailure(STREAM_ERROR_MESSAGE);
});

audio.addEventListener('pause', () => {
  if (trackLoader.isGatePaused()) return;
  setBuffering(false);
  pauseVisualizerPlayback();
  updatePlaybackState();
});

audio.addEventListener('ended', () => {
  setBuffering(false);
  pauseVisualizerPlayback();
  updatePlaybackState();
});

uploadButton.addEventListener('click', () => {
  pendingUploadGroup = null;
  uploadInput.click();
});

uploadInput.addEventListener('change', () => uploadFiles(uploadInput.files, pendingUploadGroup));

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

mobileMediaQuery?.addEventListener?.('change', (event) => {
  visualizerCollapsed = event.matches;
  applyVisualizerDisclosure();
  render();
});

threeColMediaQuery?.addEventListener?.('change', () => render());
fourColMediaQuery?.addEventListener?.('change', () => render());

// ============================================================================
// Bootstrap
// ============================================================================

rebuildTrackIndex();
updatePlayerText(null);
updatePlaybackState();
updateVisualizerState(false);
initVisualizer();
render();
setFavoriteSyncState('local');
const favoriteStateReady = loadFavoriteTrackIds();
favoriteStateReady.then(() => {
  const storedKey = readStoredKey(FAVORITES_ACCESS_KEY);
  if (!favoriteRemoteExists && favoriteTrackIds.size && storedKey) {
    queueFavoriteSync(storedKey);
  }
});
function initDeferredAnalytics() {
  const boot = () => {
    import('./js/analytics/tracker.js')
      .then(module => module.initAnalytics?.())
      .catch(() => {});
  };
  const schedule = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(boot, { timeout: 3000 });
    } else {
      window.setTimeout(boot, 400);
    }
  };
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
}

loadCatalog();
initFluidControl();
initDeferredAnalytics();
