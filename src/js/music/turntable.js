/** The large disc: it carries the song that plays, shows the one under the pointer, and its rim is the way through the song. */
import { cover, loudness, picture, smooth } from './disc.js';

const TURN = Math.PI * 2;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function createTurntable(root, player, slotOf, onFrame) {
  const [platter, seek, groove, needle, ghost, plate, press, caption, title, time, controls] = ['.platter', '#seek', '.groove', '.needle:not(.ghost)', '.ghost', '.plate', '.press', '.caption', '.title', '.clock', '.controls'].map((name) => root.querySelector(name));
  const [heard, stroke, whole] = time.children; // the stroke between them is a button, see music-page.js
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
  let grip = null; // where a finger touched the rim, until its first move tells what it wants
  let drawn = -1; // the part of the groove that was bright in the last drawing, -1 asks for a new one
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
    if (document.hidden) return disc.remove(); // behind another tab no animation ends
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
    if (next === song && next.loud) return; // a song that was just measured comes on again, with its own groove
    const start = guest?.song === next ? guest.disc : slotOf(next);
    const from = record && start && !calm.matches ? over(start.getBoundingClientRect()) : null;
    if (record) takeOff(record, slotOf(song));
    peek(null);
    record = lay(next, 'record');
    if (from) record.animate([{ transform: from }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.3, .1, .1, 1)' });
    else {
      const fade = record.animate({ opacity: [0, 1] }, song ? 200 : 600);
      if (!song && next.art) { // the first cover has to come over the line before it can fade in
        fade.pause();
        Object.assign(new Image(), { src: cover(next, 160) }).decode().catch(() => {}).then(() => fade.play());
      }
    }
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
    guest = next && next.id !== song?.id ? { song: next, disc: lay(next, 'guest') } : null;
    guest?.disc.animate(calm.matches ? { opacity: [0, 1] } : { opacity: [0, 1], scale: [0.86, 1] }, { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }

  /** Cuts the lines of the groove. Loud passages push them outwards, and the part that was heard is bright. */
  function cut(part) {
    const R = groove.width / 2;
    const lines = Math.round((R * 0.19) / (4.4 * devicePixelRatio)) || 1;
    pen.clearRect(0, 0, 2 * R, 2 * R);
    pen.strokeStyle = '#fffff0';
    pen.lineWidth = Math.max(1, Math.min(devicePixelRatio, R / 260));
    pen.beginPath();
    for (let k = 1; k <= lines; k += 1) {
      const points = Array.from(wave, (loud, i) => {
        const r = R * (0.8 + 0.195 * (k / (lines + 1)) ** (2.1 - 1.7 * loud));
        const a = (i / 360 - 0.25) * TURN;
        return [R + Math.cos(a) * r, R + Math.sin(a) * r];
      });
      // Each degree bends the line, and the line passes between the degrees. So it has no corners.
      points.forEach(([x, y], i) => {
        const [nextX, nextY] = points[(i + 1) % 360];
        if (!i) pen.moveTo((x + points[359][0]) / 2, (y + points[359][1]) / 2);
        pen.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
      });
    }
    pen.stroke();
    // What was not heard yet keeps 44 % of the light
    pen.globalCompositeOperation = 'destination-out';
    pen.fillStyle = 'rgba(0, 0, 0, .56)';
    pen.beginPath();
    pen.moveTo(R, R);
    pen.arc(R, R, R, (part - 0.25) * TURN, 0.75 * TURN);
    pen.fill();
    pen.globalCompositeOperation = 'source-over';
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
      drawn = -1;
    }
    const part = held ?? (player.seconds ? Math.min(1, player.audio.currentTime / player.seconds) : 0);
    needle.style.rotate = `${part * 360}deg`;
    if (drawn < 0 || Math.abs(part - drawn) > 0.0005) cut(drawn = part);
    const times = player.failed ? ['did not load', ''] : [clock(part * player.seconds), clock(player.seconds)];
    if (said !== times.join()) {
      said = times.join();
      time.role = player.failed ? 'alert' : null; // a screen reader says this once, and not the clock each second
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
  seek.addEventListener('keydown', tellSlider); // the arrows go on from where the song is now

  /** The place in the song under the hand, 0 to 1. */
  const under = (event) => {
    const box = platter.getBoundingClientRect();
    return (Math.atan2(event.clientY - box.y - box.height / 2, event.clientX - box.x - box.width / 2) / TURN + 1.25) % 1;
  };
  platter.addEventListener('pointerdown', (event) => {
    if (event.button || !song || event.target === press) return;
    platter.setPointerCapture(event.pointerId);
    held = under(event);
    grip = event;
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
  // A finger that follows the rim keeps the needle. One that goes across it scrolls the page, and the browser sends pointercancel.
  platter.addEventListener('touchmove', (event) => {
    if (held === null) return;
    if (grip) {
      const [{ clientX, clientY }] = event.touches;
      const way = Math.atan2(clientY - grip.clientY, clientX - grip.clientX) - (under(grip) - 0.25) * TURN; // 0 is outwards
      if (Math.abs(Math.cos(way)) > 0.7) return;
      grip = null;
    }
    event.preventDefault();
  }, { passive: false });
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
    root.style.setProperty('--shade', Math.min(1, Math.max(0, scrollY) / 48));
  }
  addEventListener('scroll', squeeze, { passive: true });

  new ResizeObserver(() => {
    squeeze();
    groove.width = groove.height = Math.round(platter.offsetWidth * devicePixelRatio);
    drawn = -1;
    wake();
  }).observe(platter);

  return { show, peek, wake };
}
