/** The page's one player: one audio element, the list it plays from, and the phone's lock screen. */
import { cover, draw, loudness } from './disc.js';

export function createPlayer() {
  // Plain streaming starts a WAV of 20 MB within a second, because the file server answers ranges.
  const audio = new Audio();
  const spare = new Audio(); // fetches the first seconds of the next song
  audio.crossOrigin = spare.crossOrigin = 'anonymous';
  const session = navigator.mediaSession;
  const listeners = new Set();
  let list = [];
  let song = null;
  let failed = false;
  let spares = 0; // how many missing files the list may still pass over
  let heard = 0;
  let last = 0;
  let ears = null;

  const tell = () => listeners.forEach((fn) => fn());
  const beside = (by) => list[(list.indexOf(song) + by + list.length) % list.length];

  /** The song is over or was left: say how much of it was heard. */
  function leave() {
    if (heard > 0) window.pulse?.('play', song.title, Math.round(heard));
    heard = 0;
  }

  function start() {
    // Safari does not ask again by itself when the line broke in the middle of a song
    if (failed || !audio.src || (last && audio.readyState < 3)) {
      audio.src = song.url;
      audio.currentTime = last;
    }
    failed = false;
    audio.play().catch(() => {}); // the element's own events tell what happened
    if (!session || session.metadata?.title === song.title) return;
    const artwork = song.art ? new URL(cover(song, 640), location).href : draw(song, 512).toDataURL();
    session.metadata = new MediaMetadata({ title: song.title, artist: 'Luke Young', artwork: [{ src: artwork, sizes: '512x512' }] });
  }

  /** Chrome can listen beside the element. In other browsers the measured loudness stands in for the low end,
      because sound that runs through Web Audio falls silent when an iPhone is locked. */
  function listen() {
    if (!audio.captureStream) return;
    if (!ears) {
      const context = new AudioContext();
      ears = { context, stream: audio.captureStream(), node: new AnalyserNode(context, { fftSize: 1024, smoothingTimeConstant: 0.5, minDecibels: -60, maxDecibels: -12 }), bins: new Uint8Array(4) };
    }
    if (!ears.stream.getTracks().length) return; // after the Back button, until the next song
    ears.source?.disconnect();
    ears.source = ears.context.createMediaStreamSource(ears.stream);
    ears.source.connect(ears.node);
    ears.of = song;
  }

  /** Each loading adds a track to the stream. With an open one Chrome does not keep the page for the Back button. */
  function deafen() {
    if (!ears) return;
    for (const track of ears.stream.getTracks()) { track.stop(); ears.stream.removeTrack(track); }
    ears.of = null;
  }
  audio.addEventListener('emptied', deafen);
  window.addEventListener('pagehide', deafen);

  const player = {
    audio,
    get playing() { return !audio.paused && !failed; },
    /** True while sound comes out, false while it still loads. */
    get sounding() { return player.playing && audio.readyState > 2; },
    get failed() { return failed; },
    get seconds() { return Number.isFinite(audio.duration) ? audio.duration : song?.seconds ?? 0; },
    current: () => song,
    onChange: (fn) => listeners.add(fn),
    /** Puts the first song on without playing it. */
    choose(next, from) {
      song = next;
      list = from;
      tell();
    },
    play(next, from = list) {
      if (next !== song || audio.ended) { // Safari can stay silent when it only starts the same song again
        leave();
        last = 0;
        audio.src = next.url;
      }
      song = next;
      list = from;
      spares = 0;
      start();
      tell();
    },
    toggle() {
      if (player.playing) audio.pause();
      else if (song) start();
    },
    step(by) {
      if (list.length) player.play(beside(by));
    },
    seek(seconds) {
      audio.src ||= song.url;
      last = Math.min(Math.max(0, seconds), player.seconds - 0.2);
      audio.currentTime = last;
      tell();
    },
    /** How strongly the low end pushes right now, 0 to 1. */
    push() {
      if (!player.sounding) return 0;
      if (ears?.of !== song) return loudness(song)[Math.floor(360 * audio.currentTime / player.seconds) % 360];
      ears.node.getByteFrequencyData(ears.bins);
      return (ears.bins[1] + ears.bins[2] + ears.bins[3]) / 765;
    },
  };

  for (const event of ['play', 'pause', 'waiting', 'durationchange', 'seeked']) audio.addEventListener(event, tell);
  audio.addEventListener('playing', () => {
    spares = 0;
    if (ears?.of !== song) listen();
    ears?.context.resume();
    session?.setPositionState?.({ duration: player.seconds, position: audio.currentTime });
    tell();
  });
  // This element is not in the page, so pulse.js cannot hear it. The state tells it that somebody listens.
  for (const event of ['playing', 'pause']) audio.addEventListener(event, () => { if (session) session.playbackState = audio.paused ? 'paused' : 'playing'; });
  const follow = (left) => {
    player.step(1);
    spares = left;
  };
  audio.addEventListener('ended', () => follow(3));
  audio.addEventListener('error', () => {
    // The list passes over a missing file, but stops when the line is down. A song that was pressed says that it did not load.
    if (spares && navigator.onLine) return follow(spares - 1);
    failed = true;
    tell();
  });
  audio.addEventListener('timeupdate', () => {
    const step = audio.currentTime - last;
    last = audio.currentTime;
    if (step <= 0 || step > 2) return; // a jump is not listening
    heard += step;
    // The next song starts without a gap when its first seconds are already here
    const next = beside(1).url;
    if (player.seconds - last < 15 && spare.src !== next) spare.src = next;
  });
  window.addEventListener('pagehide', leave);

  /** The line is back, or somebody looks again: a song that got stuck or did not load goes on where it was. */
  const stuck = () => last && !audio.paused && audio.readyState < 3;
  const resume = () => { if (failed || stuck()) start(); };
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', () => document.hidden || resume());
  // No event tells the end of a short break. So when nothing has come for three seconds, ask until the file answers.
  let asking = 0;
  const ask = () => {
    clearTimeout(asking);
    asking = setTimeout(() => {
      if (stuck()) fetch(song.url, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout?.(5000) }).then(resume, ask);
    }, 3000);
  };
  for (const event of ['waiting', 'progress']) audio.addEventListener(event, ask);

  const say = (name, fn) => { try { session?.setActionHandler(name, fn); } catch { /* an older browser does not know this one */ } };
  say('play', start);
  say('pause', () => audio.pause());
  say('previoustrack', () => player.step(-1));
  say('nexttrack', () => player.step(1));
  say('seekto', ({ seekTime }) => player.seek(seekTime));
  return player;
}
