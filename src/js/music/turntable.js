/** The large disc: it carries the song that plays, shows the one under the pointer, and its rim is the way through the song. */
import { loudness, picture, smooth } from './disc.js';

const TURN = Math.PI * 2;
const DIM = 'rgba(255, 255, 240, .44)';
const BRIGHT = '#fffff0';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function createTurntable(root, player, slotOf, onFrame) {
  const [platter, seek, groove, needle, ghost, plate, press, caption, title, time, controls] = ['.platter', '#seek', '.groove', '.needle:not(.ghost)', '.ghost', '.plate', '.press', '.caption', '.title', '.clock', '.controls'].map((name) => root.querySelector(name));
  const [heard, stroke, whole] = time.children; // the stroke between them is a button, see yng-music-page.js
  const pen = groove.getContext('2d');
  const letters = document.createRange();
  let song = null;
  let record = null; // the disc on the plate
  let guest = null; // the disc of the song under the pointer
  let wave = new Float32Array(360).fill(0.5);
  let morph = null;
  let angle = 0;
  let speed = 0;
  let held = null; // where the hand holds the needle, 0 to 1
  let bright = -1; // the groove is bright up to this degree, -1 asks for a new drawing
  let said = ''; // what the clock shows
  let last = 0;
  let frame = 0;

  /** The transform that lays the plate's picture over another place on the page. */
  function over(rect) {
    const home = plate.getBoundingClientRect();
    const scale = home.width / plate.offsetWidth; // on a phone the turntable itself is scaled
    const x = (rect.x + rect.width / 2 - home.x - home.width / 2) / scale;
    const y = (rect.y + rect.height / 2 - home.y - home.height / 2) / scale;
    return `translate(${x}px, ${y}px) scale(${rect.width / home.width})`;
  }

  function lay(next, className) {
    const disc = document.createElement('div');
    disc.className = className;
    disc.append(picture(next, Math.max(400, (plate.offsetWidth || 400) * devicePixelRatio)));
    plate.append(disc);
    return disc;
  }

  /** The disc on the plate goes back to its place in the list. Without a place, or with reduced motion, it fades. */
  function takeOff(disc, slot) {
    const now = over(disc.getBoundingClientRect());
    const home = slot && !calm.matches ? over(slot.getBoundingClientRect()) : now;
    const duration = home === now ? 200 : 460;
    slot?.setAttribute('data-out', '');
    disc.firstChild.animate({ rotate: `${Math.round(angle / 360) * 360}deg` }, { duration, fill: 'forwards', easing: 'ease-out' });
    disc.animate([{ transform: now, opacity: 1 }, { transform: home, opacity: home === now ? 0 : 1 }], { duration, fill: 'forwards', easing: 'cubic-bezier(.4, 0, .2, 1)' })
      .finished.then(() => {
        disc.remove();
        slot?.removeAttribute('data-out');
      }, () => {});
  }

  /** Puts a song on the turntable. Its disc comes from the list, or from under the pointer. */
  function show(next) {
    if (next === song) return;
    const start = guest?.song === next ? guest.disc : slotOf(next);
    const from = record && start && !calm.matches ? over(start.getBoundingClientRect()) : null;
    if (record) takeOff(record, slotOf(song));
    peek(null);
    record = lay(next, 'record');
    if (from) record.animate([{ transform: from }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.3, .1, .1, 1)' });
    else record.animate({ opacity: [0, 1] }, song ? 200 : 600);
    // One degree of smoothing keeps steep steps from filling the space between the lines
    morph = { from: wave, to: smooth(loudness(next), 1), at: song && !calm.matches ? performance.now() : 0 };
    song = next;
    angle = speed = 0;
    title.textContent = next.title;
    squeeze();
    wake();
  }

  /** Lays the disc under the pointer on top of the one that plays, a little smaller, as long as the pointer stays. */
  function peek(next) {
    if (guest?.song === next) return;
    const old = guest?.disc;
    old?.animate({ opacity: 0 }, { duration: 140, fill: 'forwards' }).finished.then(() => old.remove());
    guest = next && next !== song ? { song: next, disc: lay(next, 'guest') } : null;
    guest?.disc.animate(calm.matches ? { opacity: [0, 1] } : { opacity: [0, 1], scale: [0.86, 1] }, { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }

  /** Cuts the lines of the groove from one degree to another. Loud passages push them outwards. */
  function cut(from, to, ink) {
    const R = groove.width / 2;
    const lines = Math.round((R * 0.19) / (4.4 * devicePixelRatio)) || 1;
    pen.strokeStyle = ink;
    pen.lineWidth = Math.max(1, Math.min(devicePixelRatio, R / 260));
    pen.beginPath();
    for (let k = 1; k <= lines; k += 1) {
      for (let at = from, next; at !== undefined; at = next) {
        const i = Math.floor(at);
        const loud = wave[i % 360] + (wave[(i + 1) % 360] - wave[i % 360]) * (at - i);
        const r = R * (0.8 + 0.195 * (k / (lines + 1)) ** (2.1 - 1.7 * loud));
        const a = (at / 360 - 0.25) * TURN;
        pen[at === from ? 'moveTo' : 'lineTo'](R + Math.cos(a) * r, R + Math.sin(a) * r);
        next = at < to ? Math.min(to, i + 1) : undefined;
      }
    }
    pen.stroke();
  }

  /** What was heard is bright. Each frame only adds the piece since the last one. */
  function paint(degree) {
    if (bright < 0 || degree < bright) {
      pen.clearRect(0, 0, groove.width, groove.width);
      cut(0, 360, DIM);
      bright = 0;
    }
    if (degree - bright < 0.2) return;
    cut(Math.max(0, bright - 0.2), degree, BRIGHT);
    bright = degree;
  }

  function tick(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    speed += ((player.sounding && !calm.matches ? 1 : 0) - speed) * (1 - Math.exp(-dt / 0.4));
    angle += speed * 26 * dt;
    if (record) record.firstChild.style.rotate = `${angle}deg`;

    if (morph) {
      const t = Math.min(1, (now - morph.at) / 700);
      wave = t < 1 ? morph.from.map((v, i) => v + (morph.to[i] - v) * (1 - (1 - t) ** 3)) : morph.to;
      if (t === 1) morph = null;
      bright = -1;
    }
    const part = held ?? (player.seconds ? player.audio.currentTime / player.seconds : 0);
    needle.style.rotate = `${part * 360}deg`;
    paint(part * 360);
    const times = player.failed ? ['did not load', ''] : [clock(part * player.seconds), clock(player.seconds)];
    if (said !== times.join()) {
      said = times.join();
      [heard.textContent, whole.textContent] = times;
      stroke.hidden = player.failed;
      if (document.activeElement !== seek) tellSlider(); // a slider that speaks each second is a nuisance
    }
    onFrame(part);
    frame = player.playing || speed > 0.004 || morph || held !== null ? requestAnimationFrame(tick) : 0;
  }
  function wake() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function tellSlider() {
    seek.value = player.audio.currentTime / player.seconds;
    seek.setAttribute('aria-valuetext', `${clock(player.audio.currentTime)} of ${clock(player.seconds)}`);
  }
  seek.addEventListener('input', () => {
    player.seek(seek.value * player.seconds);
    tellSlider();
  });

  /** The place in the song under the hand, 0 to 1. */
  const under = (event) => {
    const box = platter.getBoundingClientRect();
    return (Math.atan2(event.clientY - box.y - box.height / 2, event.clientX - box.x - box.width / 2) / TURN + 1.25) % 1;
  };
  platter.addEventListener('pointerdown', (event) => {
    if (event.button || !song || event.target === press) return;
    platter.setPointerCapture(event.pointerId);
    held = under(event);
    wake();
  });
  platter.addEventListener('pointermove', (event) => {
    const place = under(event);
    ghost.style.rotate = `${place * 360}deg`;
    if (held !== null) held = Math.abs(place - held) > 0.5 ? Math.round(held) : place; // the end of the song does not run into its start
  });
  platter.addEventListener('pointerup', () => {
    if (held === null) return;
    player.seek(held * player.seconds);
    held = null;
    if (!player.playing) player.toggle(); // the needle is down, so it plays
  });
  platter.addEventListener('pointercancel', () => { held = null; });
  press.addEventListener('click', () => player.toggle());

  /** On a phone the names come up under the turntable and the disc makes room for them. It is always the largest circle
      that hangs from the top of the window and touches neither the name nor the controls. */
  function squeeze() {
    if (!platter.offsetWidth) return; // Luke's own view on a phone leaves the disc out
    const stacked = !root.offsetHeight;
    const R = platter.offsetWidth / 2;
    const line = caption.getBoundingClientRect();
    const middle = line.x + line.width / 2;
    letters.selectNodeContents(title);
    const name = letters.getBoundingClientRect();
    const glyph = controls.querySelector('svg').getBoundingClientRect();
    // The inner upper corners of both, from the middle of the disc and from the top of their line
    const corners = [[middle - name.right - 8, name.y + 4 - line.y], [glyph.x - middle - 8, glyph.y - line.y]];
    const least = Math.min(R, Math.max(R * 0.56, corners[1][0]));
    const rest = caption.offsetTop - platter.offsetTop;
    const nearest = corners.map(([x, y]) => (x < least ? least + Math.sqrt(least * least - x * x) - y : 0));
    const top = Math.max(2 * least - line.height, ...nearest, rest - Math.max(0, scrollY));
    const radius = Math.min(R, ...corners.map(([x, y]) => (x * x + (top + y) ** 2) / (2 * Math.max(1, top + y))));
    platter.style.scale = stacked ? radius / R : 1;
    root.style.setProperty('--shift', stacked ? `${top - rest}px` : 0);
    root.style.setProperty('--shade', Math.min(1, (rest - top) / 48));
  }
  addEventListener('scroll', squeeze, { passive: true });

  new ResizeObserver(() => {
    squeeze();
    groove.width = groove.height = Math.round(platter.offsetWidth * devicePixelRatio);
    bright = -1;
    wake();
  }).observe(platter);

  return { show, peek, wake };
}
