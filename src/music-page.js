import './styles/music-page.css';
import { picture } from './js/music/disc.js';
import { openOwner } from './js/music/owner.js';
import { createPlayer } from './js/music/player.js';
import { createTurntable } from './js/music/turntable.js';

const PLAY = 'M5 2.5v15L18 10z';
const PAUSE = 'M4 3h4v14H4zM12 3h4v14h-4z';

const main = document.getElementById('main');
const list = document.getElementById('songs');
const toggle = document.getElementById('toggle');
const player = createPlayer();
const rows = new Map(); // song id to its button in the list
let songs = [];
let fluid = null;

/** Luke's browsers keep his number, see owner.js. One that keeps nothing at all is not his. */
function isLuke() {
  try {
    return Boolean(localStorage.getItem('yngMusicKey'));
  } catch {
    return false;
  }
}

// Luke's own view hides the list. Then no disc has a place in it.
const slotOf = (song) => (list.clientWidth ? rows.get(song.id)?.firstChild : null);

const turntable = createTurntable(document.getElementById('turntable'), player, slotOf, (part) => {
  fluid?.push(player.push());
  rows.get(player.current()?.id)?.style.setProperty('--part', part.toFixed(3));
});

function row(song) {
  const button = document.createElement('button');
  const disc = document.createElement('span');
  const name = document.createElement('span');
  button.type = 'button';
  button.dataset.id = song.id;
  disc.className = 'disc';
  disc.append(picture(song));
  name.className = 'name';
  name.textContent = song.title;
  button.append(disc, name);
  rows.set(song.id, button);
  const item = document.createElement('li');
  item.append(button);
  return item;
}

/** A wide window shows the names in four columns, and in fewer when the letters are set larger. */
function arrange() {
  if (!list.clientWidth) return; // hidden behind Luke's own view
  const letter = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const columns = Math.min(4, Math.max(1, Math.floor(list.clientWidth / (9 * letter))));
  main.style.setProperty('--rows', Math.ceil(songs.length / columns));
}
new ResizeObserver(arrange).observe(list);

/** Lays out the starred songs. What plays goes on playing. */
function fill(starred) {
  songs = starred;
  rows.clear();
  list.replaceChildren(...songs.map(row));
  arrange();
  if (player.current()) mark();
  else if (songs.length) player.choose(songs[0], songs);
}

async function load() {
  // The CDN can hold an old list for a minute. Luke sees his changes at once.
  const answer = await fetch(`/api/music-catalog${isLuke() ? `?now=${Date.now()}` : ''}`, { signal: AbortSignal.timeout?.(15_000) });
  if (!answer.ok) throw new Error(`The list answered ${answer.status}`);
  fill((await answer.json()).songs);
}

function mark() {
  const song = player.current();
  turntable.show(song);
  turntable.wake();
  list.querySelector('[aria-current]')?.removeAttribute('aria-current');
  rows.get(song.id)?.setAttribute('aria-current', 'true');
  main.classList.toggle('waiting', player.playing && !player.sounding);
  document.title = `${player.playing ? song.title : 'Music'} · Luke Young`;
  toggle.setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  toggle.querySelector('path').setAttribute('d', player.playing ? PAUSE : PLAY);
}
player.onChange(mark);

const songAt = (event) => songs.find((song) => song.id === event.target.closest?.('button')?.dataset.id);

list.addEventListener('click', (event) => {
  const song = songAt(event);
  if (!song || event.detail > 1) return; // the second press of a double click
  if (song.id === player.current().id) player.toggle();
  else player.play(song, songs);
});

// A name under the pointer, or reached with the keyboard, shows its disc on the turntable. The short wait keeps a hand that only crosses the list quiet.
let dwell = 0;
const look = (song) => {
  clearTimeout(dwell);
  dwell = setTimeout(() => turntable.peek(song ?? null), 70);
};
if (matchMedia('(hover: hover)').matches) list.addEventListener('pointerover', (event) => look(songAt(event)));
list.addEventListener('pointerleave', () => look(null));
list.addEventListener('focusin', (event) => { if (event.target.matches(':focus-visible')) look(songAt(event)); });
list.addEventListener('focusout', () => look(null));

document.getElementById('previous').addEventListener('click', () => player.step(-1));
document.getElementById('next').addEventListener('click', () => player.step(1));
toggle.addEventListener('click', () => player.toggle());

// After a press with the mouse the keys belong to the page again: space pauses, and does not press the last name once more.
main.addEventListener('click', (event) => { if (event.detail) document.activeElement?.closest('button, a')?.blur(); });

// Back to where the visitor was on this site. Everyone else lands at the music on the home page, which is the address of the link.
document.getElementById('back').addEventListener('click', (event) => {
  const cameFromHere = history.length > 1 && document.referrer.startsWith(`${location.origin}/`);
  if (!cameFromHere || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  history.back();
});

// The stroke in the clock leads to Luke's own view.
const word = document.getElementById('key-word');
word.addEventListener('click', async () => {
  await openOwner({ word, place: document.getElementById('owner'), player, onChange: fill });
  if (isLuke()) letReorder();
});

let ordering = null;
function letReorder() {
  ordering ??= import('./js/music/reorder.js')
    .then(({ reorder }) => reorder(list, () => songs, fill))
    .catch(() => { ordering = null; }); // the line was down, and the next look at his view tries again
}
if (isLuke()) letReorder();

/** Plays the song before or after the one that plays, or the one whose name has the focus. The list and the focus follow. */
function walk(by) {
  const at = songs.findIndex((song) => song.id === document.activeElement?.dataset.id);
  if (at < 0) player.step(by);
  else player.play(songs[(at + by + songs.length) % songs.length], songs);
  const button = rows.get(player.current().id);
  if (at >= 0) button.focus();
  button?.scrollIntoView({ block: 'nearest' });
}

const KEYS = {
  ' ': (event) => event.repeat || player.toggle(),
  ArrowRight: () => player.seek(player.audio.currentTime + 5),
  ArrowLeft: () => player.seek(player.audio.currentTime - 5),
  ArrowDown: () => walk(1),
  ArrowUp: () => walk(-1),
};
document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || !KEYS[event.key] || !player.current()) return;
  // Space presses the button that has the focus, and the arrows move the slider that has it
  if (event.target.closest(event.key === ' ' ? 'button, a, input:not(#seek)' : 'input')) return;
  // Where the page is longer than the window, up and down scroll it, unless a name has the focus
  const scrolls = document.documentElement.scrollHeight > innerHeight + 1;
  if (/Up|Down/.test(event.key) && scrolls && !list.contains(document.activeElement)) return;
  event.preventDefault();
  KEYS[event.key](event);
});

load()
  .catch(() => { list.innerHTML = '<li>The songs did not load.</li>'; })
  .finally(() => main.classList.add('ready'));

requestAnimationFrame(() => requestAnimationFrame(() => {
  import('./js/webgl/FluidSimulation.js')
    .then(({ initFluidSimulation }) => { fluid = initFluidSimulation(false, true); })
    .catch(() => document.documentElement.classList.add('no-fluid'));
}));
