/** What a song looks like: its cover, or a drawing of its loudness laid once around the disc. */

const TURN = Math.PI * 2;

// Flat inks of printed record labels, chosen to lie beside the covers. Each pair is used both ways: dark on light and light on dark.
const INKS = [
  ['#143c33', '#b9c99a'], ['#1d1c28', '#e8ddc2'], ['#6b2d1f', '#9cc3dd'], ['#5d4391', '#ecc468'], ['#472043', '#b9c99a'],
  ['#17244a', '#dc4a2d'], ['#17244a', '#8db6d8'], ['#5e1c26', '#a9cfc0'], ['#7c2d1c', '#dc9f35'], ['#2a6b70', '#f1e4c3'],
  ['#472043', '#d596a8'], ['#2746a6', '#f0c4b0'], ['#d8452a', '#f1dcae'], ['#143c33', '#e6b450'], ['#5d4391', '#a9cfc0'],
];

/** The loudness of a song, 0 to 1 for each degree. A song that was not measured yet gets an even groove. */
export function loudness(song) {
  song.loud ??= song.wave ? Float32Array.from(atob(song.wave), (c) => c.charCodeAt(0) / 255) : new Float32Array(360).fill(0.5);
  return song.loud;
}

/** The mean over `reach` degrees to both sides. */
export const smooth = (loud, reach) => loud.map((_, i) => {
  let sum = 0;
  for (let j = -reach; j <= reach; j += 1) sum += loud[(i + j + 360) % 360];
  return sum / (2 * reach + 1);
});

export function draw(song, size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const pen = canvas.getContext('2d');
  const large = size > 300;
  // These digits of the id give neighbours in the present list different inks
  const number = parseInt(song.id.slice(1, 10), 16);
  const pair = INKS[number % INKS.length];
  const [ground, shape] = number % 2 ? pair : [pair[1], pair[0]];
  const loud = loudness(song);
  const low = Math.min(...loud);
  const span = Math.max(0.1, Math.max(...loud) - low);
  /** The outline of the loudness, drawn at a part of its size. */
  const outline = (part, reach) => {
    pen.beginPath();
    smooth(loud, reach).forEach((v, i) => {
      const radius = part * (0.3 + 0.64 * (v - low) / span) * size / 2;
      const angle = (i / 360 - 0.25) * TURN;
      pen.lineTo(size / 2 + Math.cos(angle) * radius, size / 2 + Math.sin(angle) * radius);
    });
    pen.closePath();
  };

  pen.fillStyle = ground;
  pen.beginPath();
  pen.arc(size / 2, size / 2, size / 2, 0, TURN);
  pen.fill();
  outline(1, large ? 1 : 2);
  pen.fillStyle = shape;
  pen.fill();
  if (!large) return canvas;
  // Lines like the rings of a tree, calmer towards the middle
  pen.strokeStyle = ground;
  pen.lineWidth = size * 0.0028;
  for (let k = 1; k < 10; k += 1) {
    outline(k / 10, 1 + (10 - k) * 2);
    pen.stroke();
  }
  return canvas;
}

export const cover = (song, width) => `/_vercel/image?url=${encodeURIComponent(song.art)}&w=${width}&q=75`;

/** The round picture of a song. `size` counts pixels of the screen, because a drawing that has to shrink a lot gets rough edges.
    The small cover is ready at once and stands in until the large one has loaded. */
export function picture(song, size = 84 * devicePixelRatio) {
  if (!song.art) return draw(song, size);
  const large = size > 300;
  const image = new Image();
  image.alt = '';
  image.decoding = 'async';
  if (large) image.style.backgroundImage = `url("${cover(song, 160)}")`;
  else image.loading = 'lazy';
  image.onerror = () => image.replaceWith(draw(song, size));
  image.src = cover(song, size > 640 ? 1080 : large ? 640 : 160);
  return image;
}
