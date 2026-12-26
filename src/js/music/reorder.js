/** Luke puts the songs in another order, on the page for everyone. The mouse takes a song at once, a finger holds it for a moment first. */
import { api, VIEW_KEY } from './owner.js';

const HOLD = 300; // milliseconds. A finger that moves earlier scrolls.
const SLACK = { mouse: 5, touch: 10, pen: 10 }; // pixels that a hand may move and still press or hold
const EDGE = 64; // this close to the edge of the window, a song in the hand moves the page
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/**
 * list: the element with one <li> for each song. getSongs(): the songs in the same order, an array that is changed in
 * place, because the player plays from it. fill(songs): lays out the list again, when the server knows better.
 */
export function reorder(list, getSongs, fill) {
  let hand = null; // what is under the pointer that was pressed, from then until it is let go
  let taken = false; // the last press took a song, so its click must not play it
  list.classList.add('movable');

  /** Moves an item from where it was seen last to its new place. One that goes to another column at its other end fades in there. */
  function glide(item, from) {
    for (const animation of item.getAnimations()) animation.cancel();
    const to = item.getBoundingClientRect();
    const [x, y] = [from.x - to.x, from.y - to.y];
    if (calm.matches || (!x && !y)) return;
    const wraps = item !== hand?.item && Math.abs(y) > 2 * to.height;
    item.animate(wraps ? { opacity: [0, 1] } : { translate: [`${x}px ${y}px`, '0 0'] }, { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }

  /** Shows the song in the hand at another place, and the others make room. The elements stay where they are in the document until the end. */
  function put(place) {
    const { item, order } = hand;
    const seen = order.map((other) => [other, other.getBoundingClientRect()]);
    order.splice(place, 0, ...order.splice(order.indexOf(item), 1));
    order.forEach((other, i) => { other.style.order = i; });
    for (const [other, from] of seen) if (other !== item) glide(other, from);
  }

  function take() {
    const { item, startX, startY } = hand;
    const { x, y } = item.getBoundingClientRect();
    const order = [...list.children];
    Object.assign(hand, { order, place: order.indexOf(item), grip: [startX - x, startY - y], at: performance.now() });
    taken = true;
    list.setPointerCapture(hand.id);
    list.classList.add('moving');
    item.classList.add('held');
    follow(hand.at);
  }

  /** The place under the pointer becomes free, and the song stays under the pointer. */
  function carry() {
    const { item, order, grip, x, y } = hand;
    const page = item.offsetParent.getBoundingClientRect();
    const [left, down] = [x - page.x, y - page.y];
    const distance = ({ offsetLeft, offsetTop, offsetWidth, offsetHeight }) => Math.hypot(
      Math.max(0, offsetLeft - left, left - offsetLeft - offsetWidth),
      Math.max(0, offsetTop - down, down - offsetTop - offsetHeight),
    );
    const nearest = order.reduce((best, other) => (distance(other) < distance(best) ? other : best), item);
    if (nearest !== item) put(order.indexOf(nearest));
    item.style.translate = `${left - grip[0] - item.offsetLeft}px ${down - grip[1] - item.offsetTop}px`;
  }

  /** Each frame: near an edge of the window the page moves under the song. */
  function follow(now) {
    const { y } = hand;
    const cover = document.querySelector('.caption').getBoundingClientRect(); // on a phone the names run under the turntable
    const top = cover.right > list.getBoundingClientRect().left ? cover.bottom : 0;
    const beyond = Math.min(0, y - top - EDGE) + Math.max(0, y - innerHeight + EDGE);
    if (hand.far) scrollBy({ top: Math.max(-EDGE, Math.min(EDGE, beyond)) * 12 * Math.min(0.05, (now - hand.at) / 1000), behavior: 'instant' });
    hand.at = now;
    carry();
    hand.frame = requestAnimationFrame(follow);
  }

  function letGo(isWanted) {
    const { item, order, place, frame, hold } = hand;
    clearTimeout(hold);
    if (order) {
      cancelAnimationFrame(frame);
      if (isWanted) carry();
      else put(place);
      const now = order.indexOf(item);
      const from = item.getBoundingClientRect();
      list.insertBefore(item, order[now + 1] ?? null);
      for (const other of order) other.style.order = '';
      item.style.translate = '';
      item.classList.remove('held');
      list.classList.remove('moving');
      glide(item, from);
      if (now !== place) save(place, now);
    }
    hand = null;
  }

  let confirmed = null; // the list as the server has it, while changes are on their way
  let queue = Promise.resolve();
  let waiting = 0;
  /** Changes go out one after the other. When the server has another list in the end, the page shows that one. */
  function save(from, to) {
    const songs = getSongs();
    confirmed ??= [...songs];
    const [song] = songs.splice(from, 1);
    songs.splice(to, 0, song);
    const before = songs[to + 1]?.id ?? null;
    waiting += 1;
    queue = queue.then(async () => {
      const answer = await api('favorites', { 'x-yng-key': localStorage.getItem(VIEW_KEY) }, 'PUT', { id: song.id, before }).catch(() => null);
      if (answer) confirmed = answer.songs;
      waiting -= 1;
      if (waiting) return;
      const ids = (some) => some.map(({ id }) => id).join();
      if (ids(confirmed) !== ids(getSongs())) {
        if (hand) letGo(false);
        fill(confirmed);
      }
      confirmed = null;
    });
  }

  list.addEventListener('pointerdown', (event) => {
    taken = false;
    const item = event.target.closest('li');
    if (!item || hand || !event.isPrimary || event.button || !localStorage.getItem(VIEW_KEY)) return;
    const [x, y] = [event.clientX, event.clientY];
    hand = { item, id: event.pointerId, slack: SLACK[event.pointerType], x, y, startX: x, startY: y };
    if (event.pointerType !== 'mouse') hand.hold = setTimeout(take, HOLD);
  });
  addEventListener('pointermove', (event) => {
    if (event.pointerId !== hand?.id) return;
    Object.assign(hand, { x: event.clientX, y: event.clientY });
    hand.far ||= Math.hypot(hand.x - hand.startX, hand.y - hand.startY) > hand.slack;
    if (hand.order || !hand.far) return;
    if (hand.hold) letGo(false);
    else take();
  });
  addEventListener('pointerup', (event) => { if (event.pointerId === hand?.id) letGo(true); });
  addEventListener('pointercancel', (event) => { if (event.pointerId === hand?.id) letGo(false); });
  addEventListener('keydown', (event) => { if (hand?.order && event.key === 'Escape') letGo(false); });

  // What the browser would do with the same hand: play the song, drag its picture away, scroll, or open a menu
  list.addEventListener('click', (event) => { if (taken && event.detail) event.stopPropagation(); }, true);
  list.addEventListener('dragstart', (event) => event.preventDefault());
  list.addEventListener('touchmove', (event) => { if (hand?.order) event.preventDefault(); }, { passive: false });
  list.addEventListener('contextmenu', (event) => { if (hand?.order) event.preventDefault(); });
}
