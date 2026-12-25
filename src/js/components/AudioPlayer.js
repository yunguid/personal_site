/**
 * Audio Player Component
 * Handles audio playback with waveform visualization
 */

const PLAY_ICON = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`;

const PAUSE_ICON = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>`;

const VOLUME_ICON = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;

const VOLUME_MUTED_ICON = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;

const DEFAULT_VOLUME = 0.7;
const PROGRESS_MAX = 1000;

// Track all active audio elements for exclusive playback
const activeAudios = new Set();
let activeMediaSessionPlayer = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSeconds = Math.floor(seconds);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export class AudioPlayer {
  constructor(container, track, index) {
    this.container = container;
    this.track = track;
    this.index = index;
    this.audio = null;
    this.source = null;
    this.isPlaying = false;
    this.hasError = false;
    this.destroyed = false;
    this.lastNonZeroVolume = DEFAULT_VOLUME;

    this.render();
    this.bindEvents();
  }

  generateWaveform() {
    return Array.from({ length: 50 }, (_, i) => {
      const scale = ((Math.floor(Math.random() * 60) + 10) / 100).toFixed(2);
      const delay = (i * 0.05).toFixed(2);
      return `<div class="waveform-bar" style="--bar-scale: ${scale}; --bar-delay: ${delay}s;"></div>`;
    }).join('');
  }

  render() {
    const safeTitle = escapeHtml(this.track.title);
    const safeDuration = escapeHtml(this.track.duration);
    const safeUrl = escapeHtml(this.track.url);

    this.container.className = 'custom-audio-player';
    this.container.id = `player-${this.index}`;

    this.container.innerHTML = `
      <div class="audio-container">
        <div class="track-info">
          <span class="track-title">${safeTitle}</span>
          <span class="track-duration player-time">${safeDuration}</span>
        </div>
        <div class="waveform waveform-container" id="waveform-${this.index}" aria-hidden="true">
          ${this.generateWaveform()}
        </div>
        <div class="audio-controls">
          <button type="button" class="player-button play-pause-btn" data-player="${this.index}" aria-label="Play ${safeTitle}">
            ${PLAY_ICON}
          </button>
          <div class="progress-container" id="progress-container-${this.index}">
            <input
              type="range"
              class="progress-slider"
              id="progress-slider-${this.index}"
              min="0"
              max="${PROGRESS_MAX}"
              value="0"
              aria-label="Seek ${safeTitle}"
              aria-valuetext="0:00 of ${safeDuration}"
            >
          </div>
          <div class="volume-container">
            <button type="button" class="player-button volume-btn" data-player="${this.index}" aria-pressed="false" aria-label="Mute ${safeTitle}">
              ${VOLUME_ICON}
            </button>
            <input type="range" class="volume-slider" id="volume-${this.index}" min="0" max="1" step="0.05" value="${DEFAULT_VOLUME}" aria-label="Volume for ${safeTitle}">
          </div>
        </div>
        <audio id="audio-${this.index}" preload="none">
          <source src="${safeUrl}">
        </audio>
      </div>
    `;

    this.audio = this.container.querySelector('audio');
    this.source = this.audio ? this.audio.querySelector('source') : null;
    this.playPauseBtn = this.container.querySelector('.play-pause-btn');
    this.progressSlider = this.container.querySelector('.progress-slider');
    this.volumeBtn = this.container.querySelector('.volume-btn');
    this.volumeSlider = this.container.querySelector('.volume-slider');
    this.waveformContainer = this.container.querySelector('.waveform-container');
    this.timeDisplay = this.container.querySelector('.player-time');

    this.updateProgressUI(0, 0, false);
    activeAudios.add(this);
  }

  getTotalDurationLabel() {
    const duration = this.audio && Number.isFinite(this.audio.duration) && this.audio.duration > 0
      ? this.audio.duration
      : 0;
    return duration > 0 ? formatTime(duration) : this.track.duration;
  }

  updateProgressUI(currentTime, duration, showElapsed) {
    if (!this.progressSlider) return;

    const ratio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
    const sliderValue = Math.round(ratio * PROGRESS_MAX);
    const totalLabel = this.getTotalDurationLabel();
    const elapsedLabel = formatTime(currentTime);

    this.progressSlider.value = String(sliderValue);
    this.progressSlider.style.setProperty('--progress', `${(ratio * 100).toFixed(2)}%`);
    this.progressSlider.setAttribute('aria-valuetext', `${elapsedLabel} of ${totalLabel}`);

    if (this.timeDisplay && !this.hasError) {
      this.timeDisplay.textContent = showElapsed ? `${elapsedLabel} / ${totalLabel}` : totalLabel;
    }
  }

  updateVolumeUI() {
    if (!this.audio || !this.volumeBtn || !this.volumeSlider) return;

    const isMuted = this.audio.muted || this.audio.volume === 0;
    this.volumeBtn.innerHTML = isMuted ? VOLUME_MUTED_ICON : VOLUME_ICON;
    this.volumeBtn.classList.toggle('is-muted', isMuted);
    this.volumeBtn.setAttribute('aria-pressed', String(isMuted));
    this.volumeBtn.setAttribute(
      'aria-label',
      isMuted ? `Unmute ${this.track.title}` : `Mute ${this.track.title}`
    );
    this.volumeSlider.value = isMuted ? '0' : String(this.audio.volume);
  }

  toggleMute() {
    if (!this.audio) return;

    const isMuted = this.audio.muted || this.audio.volume === 0;
    if (isMuted) {
      const restored = this.lastNonZeroVolume > 0 ? this.lastNonZeroVolume : DEFAULT_VOLUME;
      this.audio.muted = false;
      this.audio.volume = restored;
    } else {
      if (this.audio.volume > 0) {
        this.lastNonZeroVolume = this.audio.volume;
      }
      this.audio.muted = true;
    }
    this.updateVolumeUI();
  }

  setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      activeMediaSessionPlayer = this;
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: this.track.title,
          artist: 'Luke Young',
        });
      }
      navigator.mediaSession.setActionHandler('play', () => this.play());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.playbackState = 'playing';
    } catch (_) {
      // Ignore unsupported Media Session properties on older browsers.
    }
  }

  clearMediaSession() {
    if (activeMediaSessionPlayer !== this) return;
    activeMediaSessionPlayer = null;
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      navigator.mediaSession.setActionHandler('play', null);
      navigator.mediaSession.setActionHandler('pause', null);
    } catch (_) {
      // Ignore Media Session cleanup failures on restricted browsers.
    }
  }

  clearError() {
    if (!this.hasError) return;
    this.hasError = false;
    if (this.timeDisplay) {
      this.timeDisplay.classList.remove('is-error');
      this.timeDisplay.removeAttribute('role');
      this.timeDisplay.textContent = this.getTotalDurationLabel();
    }
  }

  showError() {
    if (this.destroyed) return;
    this.hasError = true;
    this.showPaused();
    if (this.timeDisplay) {
      this.timeDisplay.classList.add('is-error');
      this.timeDisplay.setAttribute('role', 'status');
      this.timeDisplay.textContent = 'Audio unavailable';
    }
  }

  bindEvents() {
    if (!this.audio) return;

    this.audio.volume = DEFAULT_VOLUME;
    this.updateVolumeUI();

    // Play/Pause
    this.playPauseBtn.addEventListener('click', () => this.togglePlay());

    // Mute/Unmute
    this.volumeBtn.addEventListener('click', () => this.toggleMute());

    // Metadata & progress updates
    this.audio.addEventListener('loadedmetadata', () => {
      if (this.destroyed) return;
      const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      const showElapsed = this.isPlaying || this.audio.currentTime > 0;
      this.updateProgressUI(this.audio.currentTime, duration, showElapsed);
    });

    this.audio.addEventListener('timeupdate', () => {
      if (this.destroyed) return;
      const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      const showElapsed = this.isPlaying || this.audio.currentTime > 0;
      this.updateProgressUI(this.audio.currentTime, duration, showElapsed);
    });

    // Seeking via accessible range slider
    this.progressSlider.addEventListener('input', () => {
      if (!this.audio || this.destroyed) return;
      const duration = Number.isFinite(this.audio.duration) && this.audio.duration > 0
        ? this.audio.duration
        : 0;
      if (duration > 0) {
        const ratio = Math.max(0, Math.min(1, Number(this.progressSlider.value) / PROGRESS_MAX));
        const targetTime = ratio * duration;
        this.audio.currentTime = targetTime;
        this.updateProgressUI(targetTime, duration, true);
      } else {
        this.updateProgressUI(0, 0, false);
      }
    });

    // Volume slider
    this.volumeSlider.addEventListener('input', () => {
      if (!this.audio) return;
      const vol = parseFloat(this.volumeSlider.value);
      const clamped = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : DEFAULT_VOLUME;
      this.audio.volume = clamped;
      if (clamped > 0) {
        this.lastNonZeroVolume = clamped;
        this.audio.muted = false;
      } else {
        this.audio.muted = true;
      }
      this.updateVolumeUI();
    });

    // Reset on end
    this.audio.addEventListener('ended', () => {
      if (this.destroyed) return;
      this.pause();
      const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      this.updateProgressUI(0, duration, false);
    });

    // Audio load failure feedback
    this.audio.addEventListener('error', () => this.showError());
    if (this.source) {
      this.source.addEventListener('error', () => this.showError());
    }
  }

  togglePlay() {
    if (!this.audio || this.destroyed) return;
    if (this.audio.paused) {
      this.play();
    } else {
      this.pause();
    }
  }

  play() {
    if (!this.audio || this.destroyed) return;

    // Pause all other players
    activeAudios.forEach((player) => {
      if (player !== this && player.audio && !player.audio.paused) {
        player.pause();
      }
    });

    if (this.hasError) {
      this.clearError();
      this.audio.load();
    }

    const playPromise = this.audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          if (this.destroyed) return;
          this.setupMediaSession();
          this.showPlaying();
        })
        .catch((error) => {
          if (this.destroyed) return;
          if (error && error.name === 'AbortError') {
            this.showPaused();
            return;
          }
          this.showError();
        });
      return;
    }

    this.setupMediaSession();
    this.showPlaying();
  }

  pause() {
    if (!this.audio) return;
    this.audio.pause();
    this.showPaused();
  }

  showPlaying() {
    this.isPlaying = true;
    this.playPauseBtn.innerHTML = PAUSE_ICON;
    this.playPauseBtn.setAttribute('aria-label', `Pause ${this.track.title}`);
    const duration = this.audio && Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    this.updateProgressUI(this.audio ? this.audio.currentTime : 0, duration, true);
    this.startWaveformAnimation();
  }

  showPaused() {
    this.isPlaying = false;
    if (this.playPauseBtn) {
      this.playPauseBtn.innerHTML = PLAY_ICON;
      this.playPauseBtn.setAttribute('aria-label', `Play ${this.track.title}`);
    }
    if (activeMediaSessionPlayer === this && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'paused';
      } catch (_) {
        // Ignore unsupported playbackState mutation.
      }
    }
    this.stopWaveformAnimation();
  }

  startWaveformAnimation() {
    if (this.waveformContainer) {
      this.waveformContainer.classList.add('is-playing');
    }
  }

  stopWaveformAnimation() {
    if (this.waveformContainer) {
      this.waveformContainer.classList.remove('is-playing');
    }
  }

  destroy() {
    this.destroyed = true;
    activeAudios.delete(this);
    this.clearMediaSession();

    if (this.audio) {
      this.audio.pause();
      const sources = this.audio.querySelectorAll('source');
      sources.forEach((source) => {
        source.removeAttribute('src');
      });
      this.audio.removeAttribute('src');
      this.audio.load();
    }

    this.audio = null;
    this.source = null;
    this.playPauseBtn = null;
    this.progressSlider = null;
    this.volumeBtn = null;
    this.volumeSlider = null;
    this.waveformContainer = null;
    this.timeDisplay = null;
  }
}
