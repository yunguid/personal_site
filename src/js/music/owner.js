// Luke's own view: every song, to play, to star and to add to. It opens behind the stroke in the clock.
import '../../styles/components/owner-list.css';

export const VIEW_KEY = 'yngMusicKey'; // music-page.js asks for it too
const UPLOAD_KEY = 'yngMusicUploadKey'; // The name the page has always used, so a browser that could upload still can.
const DEGREES = 360;

let view = null; // Stays when it is closed, so that the next press shows it at once.
let opening = false;

/**
 * Called at every press of the word, which is the stroke in the clock. Opens the view, or closes it again.
 * word: the button. place: an element for the view. While it is open, <html> has the class owner-open and #songs is gone.
 * player: the page's one player, { play(song, songs), toggle(), current(), onChange(listener) }.
 * onChange(songs): a star changed. songs is the new public list, because the CDN can hold the old one for a minute.
 */
export async function openOwner({ word, place, player, onChange }) {
  if (view) return view.toggle();
  if (opening) return;
  opening = true;
  const known = localStorage.getItem(VIEW_KEY);
  const answer = await ask(word, { label: 'Number', numeric: true, known }, async (key) => (
    { key, songs: (await api('library', { 'x-yng-key': key })).songs }
  ));
  opening = false;
  if (!answer) return;
  localStorage.setItem(VIEW_KEY, answer.key);
  view = makeView({ word, place, player, onChange, ...answer });
  view.toggle();
}

function makeView({ word, place, player, onChange, key, songs }) {
  place.classList.add('owner');
  place.tabIndex = -1;
  place.innerHTML = `<div id="owner-view">
    <div class="owner-tools">
      <input type="search" placeholder="Search" aria-label="Search" enterkeyhint="done"
        autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <button type="button" aria-pressed="false">Starred</button>
      <button type="button">Upload</button>
      <button type="button">Close</button>
      <button type="button">Lock</button>
      <input type="file" accept=".mp3,.wav,audio/mpeg,audio/wav" multiple hidden>
    </div>
    <ul class="owner-list" role="list"></ul>
  </div>`;
  const [tools, list] = place.firstChild.children;
  const [search, onlyStarred, uploadWord, closeWord, lockWord, picker] = tools.children;
  list.append(...songs.map(makeRow));
  const rows = () => [...list.children].filter((row) => row.song); // A row without a song is a file on its way.

  // Open and close

  let open = false;
  let scrollBefore = 0;
  const showStart = () => {
    const { top } = place.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight / 2) place.scrollIntoView({ behavior: 'instant' });
  };
  const toggle = () => {
    open = !open;
    if (open) scrollBefore = window.scrollY;
    place.hidden = !open;
    document.documentElement.classList.toggle('owner-open', open);
    if (open) showStart();
    else window.scrollTo({ top: scrollBefore, behavior: 'instant' });
    // On a phone, the focus on the search would bring up the keyboard, over half of the list.
    const first = window.matchMedia('(pointer: fine)').matches ? search : place;
    (open ? first : word).focus({ preventScroll: true });
  };
  closeWord.addEventListener('click', toggle);
  lockWord.addEventListener('click', () => {
    localStorage.removeItem(VIEW_KEY);
    toggle();
    place.replaceChildren();
    view = null;
  });

  // Find

  const filter = () => {
    const text = search.value.trim().toLowerCase();
    const starred = onlyStarred.getAttribute('aria-pressed') === 'true';
    for (const row of rows()) {
      row.hidden = (starred && !row.song.starred) || !row.song.title.toLowerCase().includes(text);
    }
    showStart();
  };
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') search.blur(); // Puts the keyboard of a phone away.
  });
  onlyStarred.addEventListener('click', () => {
    onlyStarred.setAttribute('aria-pressed', String(onlyStarred.getAttribute('aria-pressed') === 'false'));
    filter();
  });

  // Play

  let marked;
  const mark = () => {
    const id = player.current()?.id;
    if (marked?.song.id === id) return;
    marked?.lastElementChild.removeAttribute('aria-current');
    marked = rows().find((row) => row.song.id === id);
    marked?.lastElementChild.setAttribute('aria-current', 'true');
  };
  player.onChange(mark);
  mark();
  list.addEventListener('click', ({ target, detail }) => {
    const row = target.closest('li');
    if (!row?.song) return;
    if (target.closest('.owner-star')) star(row);
    else if (detail > 1) return; // The second press of a double click.
    else if (row.song.id === player.current()?.id) player.toggle();
    else player.play(row.song, rows().filter((other) => !other.hidden).map((other) => other.song));
  });

  // Star

  let queue = Promise.resolve();
  /** Changes go out one after the other. What counts is the star at that moment, not at the time of the press. */
  const save = (row, wave) => {
    queue = queue.then(async () => {
      const { song, saved } = row;
      const { starred } = song;
      if (wave ? !starred : starred === saved) return;
      try {
        const answer = await api('favorites', { 'x-yng-key': key }, 'PUT', { id: song.id, starred, wave });
        row.saved = starred;
        if (wave) Object.assign(song, { wave, loud: null }); // Its disc and its groove are drawn anew.
        onChange(answer.songs);
      } catch {
        if (song.starred === starred) setStar(row, saved);
      }
    });
    return queue;
  };

  let listening = false;
  /** A disc shows how loud its song is all the way round. For that this browser reads the file once, after the star. */
  const addWaves = async () => {
    if (listening) return;
    listening = true;
    const next = () => rows().find(({ song, heard }) => song.starred && !song.wave && !heard);
    for (let row = next(); row; row = next()) {
      row.heard = true;
      const wave = await loudness(row.song.url).catch(() => null);
      if (wave) await save(row, wave);
    }
    listening = false;
  };
  addWaves(); // One can be missing, when the page was closed too early.

  const star = (row) => {
    setStar(row, !row.song.starred);
    save(row).then(addWaves);
  };

  // Upload

  uploadWord.addEventListener('click', async () => {
    if (!localStorage.getItem(UPLOAD_KEY)) {
      const uploadKey = await ask(uploadWord, { label: 'Upload key' }, async (given) => {
        // Without a file the answer is 400 for the right key and 401 for a wrong one.
        await api('upload', { 'x-yng-upload-key': given }, 'POST', {}).catch((error) => {
          if (error.status !== 400) throw error;
        });
        return given;
      });
      if (!uploadKey) return;
      localStorage.setItem(UPLOAD_KEY, uploadKey);
    }
    picker.click();
  });
  picker.addEventListener('change', async () => {
    const waiting = [...picker.files].map((file) => {
      const row = makeRow();
      row.querySelector('span').textContent = file.name;
      list.prepend(row);
      return { file, row, status: row.querySelector('span:last-child') };
    });
    picker.value = '';
    showStart();
    for (const { file, row, status } of waiting) {
      try {
        const song = await upload(file, (part) => { status.textContent = `${Math.round(part * 100)}%`; });
        rows().find((other) => other.song.id === song.id)?.remove(); // The same file again is the same song.
        row.replaceWith(makeRow(song));
      } catch (error) {
        if (error.status === 401) localStorage.removeItem(UPLOAD_KEY);
        status.textContent = error.message;
      }
    }
  });

  return { toggle };
}

const make = (html) => {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content.firstElementChild;
};

const emptyRow = make(`<li>
  <button class="owner-star" type="button" disabled></button>
  <button class="owner-song" type="button" disabled><span></span><span></span></button>
</li>`);

/** The row of a song, or an empty one for a file that is on its way. */
function makeRow(song) {
  const row = emptyRow.cloneNode(true);
  if (!song) return row;
  const [star, name] = row.children;
  row.song = song;
  row.saved = song.starred;
  star.setAttribute('aria-label', `Star ${song.title}`);
  star.disabled = name.disabled = false;
  name.firstChild.textContent = song.title;
  name.lastChild.textContent = `${Math.floor(song.seconds / 60)}:${String(song.seconds % 60).padStart(2, '0')}`;
  setStar(row, song.starred);
  return row;
}

function setStar(row, starred) {
  row.song.starred = starred;
  row.firstElementChild.setAttribute('aria-pressed', String(starred));
}

/** Throws an error with the status, so that a wrong key and a lost connection can be told apart. */
export async function api(name, headers, method = 'GET', body) {
  const response = await fetch(`/api/music-${name}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout?.(15_000), // One request without an answer would hold up all the stars after it.
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error || 'Not possible now.'), { status: response.status });
  return answer;
}

/**
 * Tries the key this browser knows. Without one, or when it fails, a small field takes the place of the word until a
 * key works. Escape, or leaving the field empty, brings the word back.
 */
function ask(word, { label, numeric = false, known = '' }, attempt) {
  return new Promise((resolve) => {
    const field = make(`<span class="owner-key"><input aria-label="${label}" ${numeric ? 'inputmode="numeric"' : ''}
      enterkeyhint="go" autocomplete="off" autocapitalize="off" spellcheck="false"><span role="status"></span></span>`);
    const [input, status] = field.children;
    let over = false;
    const show = () => {
      if (!field.isConnected) word.replaceWith(field);
      input.focus();
    };
    const end = (answer) => {
      if (over) return; // Taking a field with the focus away can send one more blur.
      over = true;
      if (field.isConnected) field.replaceWith(word);
      resolve(answer);
    };
    const send = async () => {
      if (input.readOnly) return;
      input.readOnly = true;
      word.setAttribute('aria-busy', 'true');
      try {
        end(await attempt(input.value.trim()));
      } catch (error) {
        if (over) return; // Escape was faster than the answer.
        if (error.status === 401) input.value = '';
        status.textContent = error.status === 401 ? 'No.' : 'Try again.';
        input.readOnly = false; // Before the focus, or an iPhone brings no keyboard.
        show();
      } finally {
        word.removeAttribute('aria-busy');
      }
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && input.value) send();
      if (event.key === 'Escape') {
        end();
        word.focus();
      }
    });
    input.addEventListener('input', () => { status.textContent = ''; });
    // The number pad of an iPhone has no Enter. There, Done takes the focus away, and that sends the number.
    input.addEventListener('blur', () => {
      if (document.activeElement === input) return; // Only the window lost the focus.
      if (input.value) send();
      else end();
    });
    input.value = known;
    if (known) send();
    else show();
  });
}

/** The same sum as for the first 60 songs: root mean square of each degree, against the loudest, to the power 0.8. */
async function loudness(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(response.status);
  // 11,025 samples a second are enough for loudness and take a quarter of the memory.
  const sound = await new OfflineAudioContext(1, 1, 11025).decodeAudioData(await response.arrayBuffer());
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i));
  const parts = Array.from({ length: DEGREES }, (_, degree) => {
    const from = Math.floor((degree * sound.length) / DEGREES);
    const to = Math.floor(((degree + 1) * sound.length) / DEGREES);
    let sum = 0;
    for (let i = from; i < to; i += 1) {
      let sample = 0;
      for (const channel of channels) sample += channel[i];
      sum += (sample / channels.length) ** 2;
    }
    return Math.sqrt(sum / (to - from));
  });
  const loudest = Math.max(...parts);
  return btoa(String.fromCharCode(...parts.map((part) => Math.round((part / loudest) ** 0.8 * 255))));
}

/** Sends one file to the storage and answers its song. */
async function upload(file, onProgress) {
  const headers = { 'x-yng-upload-key': localStorage.getItem(UPLOAD_KEY) };
  const durationSeconds = await duration(file);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const order = {
    fileName: file.name,
    contentType: file.type,
    sizeBytes: file.size,
    sha256: Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join(''),
    durationSeconds,
  };
  const target = await api('upload', headers, 'POST', { ...order, action: 'sign' });
  await new Promise((resolve, reject) => {
    const request = new XMLHttpRequest(); // fetch cannot tell how far it is.
    request.open('PUT', target.uploadUrl);
    for (const [name, value] of Object.entries(target.headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => onProgress(event.loaded / event.total);
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error('Not stored.')));
    request.onerror = () => reject(new Error('Not stored.'));
    request.send(file);
  });
  return api('upload', headers, 'POST', { ...order, action: 'complete' });
}

/** A file that the browser cannot read could not be played on the page either. */
async function duration(file) {
  const audio = new Audio();
  const url = URL.createObjectURL(file);
  await new Promise((resolve, reject) => {
    audio.onloadedmetadata = resolve;
    audio.onerror = () => reject(new Error('Not a song.'));
    audio.preload = 'metadata';
    audio.src = url;
  }).finally(() => URL.revokeObjectURL(url));
  return audio.duration;
}
