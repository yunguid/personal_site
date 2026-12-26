/**
 * Studio-grade Audio Player Component
 * - Deterministic GPU-composited scaleY() waveform paired with accessible range scrubber
 * - Contextual Play / Pause / Loading icon cross-fade + optically nudged play triangle
 * - Width-reserved tabular-nums playback timers
 * - Working Mute/Unmute toggle + accessible volume slider
 * - Clean loading, error recovery, and per-playback Media Session binding
 */

const PLAY_ICON = `<svg class="glyph-play" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.2 2.85a.75.75 0 0 1 1.13-.65l8.1 4.65a.75.75 0 0 1 0 1.3l-8.1 4.65a.75.75 0 0 1-1.13-.65V2.85Z"/></svg>`;

const PAUSE_ICON = `<svg class="glyph-pause" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.75" width="3.2" height="10.5" rx="1"/><rect x="9.3" y="2.75" width="3.2" height="10.5" rx="1"/></svg>`;

const LOADING_ICON = `<svg class="glyph-loading" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5" stroke-opacity="0.25"/><path d="M13.5 8a5.5 5.5 0 0 0-5.5-5.5"/></svg>`;

const VOLUME_ON_ICON = `<svg class="glyph-vol-on" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 3.75 4.5 6H2.25v4H4.5l3 2.25V3.75Z"/><path d="M10.25 5.75a3.25 3.25 0 0 1 0 4.5"/><path d="M12.25 4a5.75 5.75 0 0 1 0 8"/></svg>`;

const VOLUME_MUTED_ICON = `<svg class="glyph-vol-muted" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 3.75 4.5 6H2.25v4H4.5l3 2.25V3.75Z"/><path d="m10.5 6 3.5 4"/><path d="m14 6-3.5 4"/></svg>`;

const BAR_COUNT = 28;
const activePlayers = new Set();
window.addEventListener('pagehide', () => activePlayers.forEach((player) => player.pause()));

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function generateDeterministicWaveform(seedText, count = BAR_COUNT) {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const nextRand = () => {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    return ((hash >>> 0) % 10000) / 10000;
  };

  // Seed per-track musical profile so neighboring cards look unmistakably distinct
  const peakPos = 0.24 + nextRand() * 0.52;
  const secondaryPeakPos = (peakPos + 0.34 + nextRand() * 0.24) % 0.88 + 0.06;
  const freqA = 0.36 + nextRand() * 0.55;
  const freqB = 0.78 + nextRand() * 0.85;
  const phaseA = nextRand() * Math.PI * 2;
  const phaseB = nextRand() * Math.PI * 2;
  const floorLift = 0.2 + nextRand() * 0.16;

  const heights = [];
  for (let i = 0; i < count; i++) {
    const pos = i / (count - 1);
    const d1 = Math.abs(pos - peakPos);
    const d2 = Math.abs(pos - secondaryPeakPos);
    const swell = Math.exp(-(d1 * d1) / 0.095) * 0.72 + Math.exp(-(d2 * d2) / 0.065) * 0.44;
    const edgeTaper = 0.45 + 0.55 * Math.pow(Math.sin(pos * Math.PI), 0.55);
    const waveA = 0.5 + 0.5 * Math.sin(i * freqA + phaseA);
    const waveB = 0.5 + 0.5 * Math.cos(i * freqB + phaseB);
    const jitter = 0.72 + 0.52 * nextRand();
    const raw = (floorLift + swell * 0.68) * edgeTaper * (0.48 + 0.34 * waveA + 0.18 * waveB) * jitter;
    const scale = Math.max(0.16, Math.min(0.98, raw));
    heights.push(Number(scale.toFixed(3)));
  }
  return heights;
}

export class AudioPlayer {
  constructor(container, track, index) {
    this.container = container;
    this.track = track;
    this.index = index;
    this.audio = null;
    this.state = 'idle'; // idle | loading | playing | error
    this.since = 0; // when it became so, in seconds
    this.heard = 0; // seconds of sound since the song last stopped
    this.lastVolume = 0.7;
    this.isSeeking = false;
    this.pendingSeekFraction = null;
    this.bars = [];

    this.render();
    this.bindEvents();
  }

  render() {
    const safeTitle = escapeHtml(this.track.title);
    const safeDuration = escapeHtml(this.track.duration || '0:00');
    const safeUrl = escapeHtml(this.track.url);
    const barHeights = generateDeterministicWaveform(this.track.title || String(this.index));

    const waveformMarkup = barHeights
      .map((scale, i) => {
        const delayMs = ((i * 55) % 620);
        const peak = Math.min(1, Number((scale * 1.18 + 0.08).toFixed(3)));
        const dip = Math.max(0.15, Number((scale * 0.64).toFixed(3)));
        return `<span class="waveform-bar" style="--bar-base:${scale};--bar-peak:${peak};--bar-dip:${dip};--bar-delay:${delayMs}ms" data-played="false"></span>`;
      })
      .join('');

    this.container.className = 'custom-audio-player';
    this.container.id = `player-${this.index}`;
    this.container.dataset.state = 'idle';

    this.container.innerHTML = `
      <div class="audio-container">
        <div class="track-info">
          <h4 class="track-title">${safeTitle}</h4>
          <div class="track-meta tabular-nums">
            <div class="track-times">
              <span class="timer-stack">
                <span aria-hidden="true">00:00</span>
                <span class="current-time">0:00</span>
              </span>
              <span class="time-divider" aria-hidden="true">/</span>
              <span class="track-duration">${safeDuration}</span>
            </div>
            <span class="track-status" role="status" aria-live="polite"></span>
          </div>
        </div>

        <div class="audio-controls">
          <button type="button" class="player-button play-pause-btn" data-player="${this.index}" aria-label="Play ${safeTitle}">
            <span class="player-glyphs" aria-hidden="true">
              <span class="glyph-slot" data-glyph="play" data-current="true">${PLAY_ICON}</span>
              <span class="glyph-slot" data-glyph="pause" data-current="false">${PAUSE_ICON}</span>
              <span class="glyph-slot" data-glyph="loading" data-current="false">${LOADING_ICON}</span>
            </span>
          </button>

          <div class="waveform-scrubber">
            <div class="waveform-container" id="waveform-${this.index}" aria-hidden="true">
              ${waveformMarkup}
            </div>
            <input
              type="range"
              class="seek-slider"
              id="seek-${this.index}"
              min="0"
              max="1000"
              step="1"
              value="0"
              aria-label="Seek ${safeTitle}"
              aria-valuetext="0:00 of ${safeDuration}"
            >
          </div>

          <div class="volume-container">
            <button type="button" class="player-button volume-btn" data-player="${this.index}" aria-label="Mute ${safeTitle}" aria-pressed="false">
              <span class="player-glyphs" aria-hidden="true">
                <span class="glyph-slot" data-vol-glyph="on" data-current="true">${VOLUME_ON_ICON}</span>
                <span class="glyph-slot" data-vol-glyph="muted" data-current="false">${VOLUME_MUTED_ICON}</span>
              </span>
            </button>
            <input
              type="range"
              class="volume-slider"
              id="volume-${this.index}"
              min="0"
              max="1"
              step="0.05"
              value="0.7"
              style="--vol-pct: 70%"
              aria-label="Volume for ${safeTitle}"
            >
          </div>
        </div>

        <audio id="audio-${this.index}" preload="none" src="${safeUrl}"></audio>
      </div>
    `;

    this.audio = this.container.querySelector('audio');
    this.playPauseBtn = this.container.querySelector('.play-pause-btn');
    this.seekSlider = this.container.querySelector('.seek-slider');
    this.volumeBtn = this.container.querySelector('.volume-btn');
    this.volumeSlider = this.container.querySelector('.volume-slider');
    this.currentTimeEl = this.container.querySelector('.current-time');
    this.durationEl = this.container.querySelector('.track-duration');
    this.statusEl = this.container.querySelector('.track-status');
    this.bars = Array.from(this.container.querySelectorAll('.waveform-bar'));
    this.playGlyph = this.container.querySelector('[data-glyph="play"]');
    this.pauseGlyph = this.container.querySelector('[data-glyph="pause"]');
    this.loadingGlyph = this.container.querySelector('[data-glyph="loading"]');
    this.volOnGlyph = this.container.querySelector('[data-vol-glyph="on"]');
    this.volMutedGlyph = this.container.querySelector('[data-vol-glyph="muted"]');

    activePlayers.add(this);
  }

  bindEvents() {
    if (!this.audio) return;

    this.audio.volume = this.lastVolume;

    this.playPauseBtn.addEventListener('click', () => this.togglePlay());
    this.volumeBtn.addEventListener('click', () => this.toggleMute());

    this.seekSlider.addEventListener('pointerdown', () => {
      this.isSeeking = true;
    });
    this.seekSlider.addEventListener('pointerup', () => {
      this.isSeeking = false;
    });
    this.seekSlider.addEventListener('change', () => {
      this.isSeeking = false;
    });
    this.seekSlider.addEventListener('input', () => {
      const fraction = Math.max(0, Math.min(1, Number(this.seekSlider.value) / 1000));
      this.updateProgressVisuals(fraction);

      const duration = this.getKnownDuration();
      if (duration > 0 && Number.isFinite(this.audio.duration)) {
        this.audio.currentTime = fraction * this.audio.duration;
        this.updateTimeReadout(this.audio.currentTime, this.audio.duration);
      } else {
        this.pendingSeekFraction = fraction;
        if (this.audio.readyState === 0) {
          this.audio.load();
        }
      }
    });

    this.volumeSlider.addEventListener('input', () => {
      const vol = parseFloat(this.volumeSlider.value);
      const clamped = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.7;
      this.audio.volume = clamped;
      this.audio.muted = clamped === 0;
      if (clamped > 0) {
        this.lastVolume = clamped;
      }
      this.syncVolumeUI();
    });

    this.audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        this.durationEl.textContent = formatTime(this.audio.duration);
        if (this.pendingSeekFraction !== null) {
          this.audio.currentTime = this.pendingSeekFraction * this.audio.duration;
          this.pendingSeekFraction = null;
        }
        this.updateTimeReadout(this.audio.currentTime, this.audio.duration);
      }
    });

    this.audio.addEventListener('timeupdate', () => {
      if (this.isSeeking) return;
      const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      const fraction = duration > 0 ? this.audio.currentTime / duration : 0;
      this.seekSlider.value = String(Math.round(fraction * 1000));
      this.updateProgressVisuals(fraction);
      this.updateTimeReadout(this.audio.currentTime, duration);
    });

    this.audio.addEventListener('waiting', () => {
      if (!this.audio.paused) {
        this.setState('loading', 'Loading…');
      }
    });

    this.audio.addEventListener('playing', () => {
      this.setState('playing', '');
    });

    this.audio.addEventListener('pause', () => {
      if (this.state !== 'error') {
        this.setState('idle', '');
      }
    });

    this.audio.addEventListener('ended', () => {
      this.setState('idle', '');
      this.seekSlider.value = '0';
      this.updateProgressVisuals(0);
      this.updateTimeReadout(0, this.getKnownDuration());
    });

    this.audio.addEventListener('error', () => {
      this.setState('error', 'Audio failed. Retry.');
    });
  }

  getKnownDuration() {
    if (Number.isFinite(this.audio?.duration) && this.audio.duration > 0) {
      return this.audio.duration;
    }
    return 0;
  }

  updateTimeReadout(currentSec, durationSec) {
    const formattedCurrent = formatTime(currentSec);
    const formattedTotal = durationSec > 0 ? formatTime(durationSec) : (this.track.duration || '0:00');
    this.currentTimeEl.textContent = formattedCurrent;
    this.seekSlider.setAttribute('aria-valuetext', `${formattedCurrent} of ${formattedTotal}`);
  }

  updateProgressVisuals(fraction) {
    const clamped = Math.max(0, Math.min(1, fraction));
    const playedBars = Math.round(clamped * this.bars.length);
    for (let i = 0; i < this.bars.length; i++) {
      const isPlayed = i < playedBars;
      const attr = isPlayed ? 'true' : 'false';
      if (this.bars[i].dataset.played !== attr) {
        this.bars[i].dataset.played = attr;
      }
    }
  }

  /** Add up the seconds of sound. Waiting for more data is not the end of a song. */
  countHeard(nextState) {
    const now = performance.now() / 1000;
    if (this.state === 'playing') this.heard += now - this.since;
    this.since = now;
    const seconds = Math.round(this.heard);
    if (nextState === 'playing' || nextState === 'loading' || seconds === 0) return;
    this.heard = 0;
    window.pulse?.('play', this.track.title, seconds);
  }

  setState(nextState, statusMessage = '') {
    this.countHeard(nextState);
    this.state = nextState;
    this.container.dataset.state = nextState;

    const showPlay = nextState === 'idle' || nextState === 'error';
    const showPause = nextState === 'playing';
    const showLoading = nextState === 'loading';

    this.playGlyph.dataset.current = String(showPlay);
    this.pauseGlyph.dataset.current = String(showPause);
    this.loadingGlyph.dataset.current = String(showLoading);

    const title = this.track.title || 'track';
    if (nextState === 'playing') {
      this.playPauseBtn.setAttribute('aria-label', `Pause ${title}`);
    } else if (nextState === 'loading') {
      this.playPauseBtn.setAttribute('aria-label', `Pause loading ${title}`);
    } else {
      this.playPauseBtn.setAttribute('aria-label', `Play ${title}`);
    }

    if (this.statusEl) {
      this.statusEl.textContent = statusMessage;
    }
  }

  toggleMute() {
    if (!this.audio) return;
    if (this.audio.muted || this.audio.volume === 0) {
      this.audio.muted = false;
      this.audio.volume = this.lastVolume > 0 ? this.lastVolume : 0.7;
    } else {
      this.lastVolume = this.audio.volume > 0 ? this.audio.volume : this.lastVolume;
      this.audio.muted = true;
    }
    this.syncVolumeUI();
  }

  syncVolumeUI() {
    const isMuted = this.audio.muted || this.audio.volume === 0;
    const displayedVol = isMuted ? 0 : this.audio.volume;
    const title = this.track.title || 'track';

    this.volumeSlider.value = String(displayedVol);
    this.volumeSlider.style.setProperty('--vol-pct', `${Math.round(displayedVol * 100)}%`);
    this.volumeBtn.setAttribute('aria-pressed', String(isMuted));
    this.volumeBtn.setAttribute('aria-label', `${isMuted ? 'Unmute' : 'Mute'} ${title}`);
    this.volOnGlyph.dataset.current = String(!isMuted);
    this.volMutedGlyph.dataset.current = String(isMuted);
  }

  bindMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: this.track.title,
        artist: 'Luke Young',
      });
      navigator.mediaSession.setActionHandler('play', () => this.play());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details && Number.isFinite(details.seekTime) && Number.isFinite(this.audio.duration)) {
          this.audio.currentTime = Math.max(0, Math.min(this.audio.duration, details.seekTime));
        }
      });
    } catch (_) {}
  }

  togglePlay() {
    if (this.state === 'playing' || this.state === 'loading') {
      this.pause();
    } else {
      this.play();
    }
  }

  play() {
    activePlayers.forEach((player) => {
      if (player !== this && (player.state === 'playing' || player.state === 'loading')) {
        player.pause();
      }
    });

    if (this.state === 'error') {
      this.audio.load();
    }

    if (this.audio.readyState < 3) {
      this.setState('loading', 'Loading…');
    }

    this.bindMediaSession();

    const playPromise = this.audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          this.setState('playing', '');
        })
        .catch((err) => {
          if (err && err.name === 'AbortError') {
            this.setState('idle', '');
            return;
          }
          this.setState('error', 'Audio failed. Retry.');
        });
      return;
    }

    this.setState('playing', '');
  }

  pause() {
    if (this.audio) {
      this.audio.pause();
    }
    this.setState('idle', '');
  }

  destroy() {
    activePlayers.delete(this);
    if (this.audio) {
      this.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    }
  }
}
