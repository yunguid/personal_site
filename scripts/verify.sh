#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

CHROME_BIN="${CHROME_BIN:-}"
if [ -z "$CHROME_BIN" ] || [ ! -x "$CHROME_BIN" ]; then
  CHROME_BIN=""
  for candidate in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "$(command -v google-chrome || true)" \
    "$(command -v chromium || true)"; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      CHROME_BIN="$candidate"
      break
    fi
  done
fi

exec node --input-type=module - "$ROOT_DIR" "$CHROME_BIN" <<'JS'
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const rootDir = process.argv[2];
const chromeBin = process.argv[3] || '';

// Register in-memory ESM hooks so api/_music-shared.mjs runs 100% offline
// without node_modules/, real AWS credentials, or network access.
const AWS_S3_MOCK_URL = 'data:text/javascript,' + encodeURIComponent(`
export class S3Client {
  constructor(config = {}) { this.config = config; }
  async send(_command) { throw new Error('Mock S3Client.send not configured'); }
}
export class GetObjectCommand { constructor(input = {}) { this.input = input; } }
export class PutObjectCommand { constructor(input = {}) { this.input = input; } }
export class HeadObjectCommand { constructor(input = {}) { this.input = input; } }
export class ListObjectsV2Command { constructor(input = {}) { this.input = input; } }
export class DeleteObjectsCommand { constructor(input = {}) { this.input = input; } }
`);

const AWS_PRESIGNER_MOCK_URL = 'data:text/javascript,' + encodeURIComponent(`
export async function getSignedUrl(_client, cmd) {
  return 'https://mock-s3.local/upload/' + encodeURIComponent(cmd?.input?.Key || 'track');
}
`);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@aws-sdk/s3-request-presigner') {
      return { shortCircuit: true, url: AWS_PRESIGNER_MOCK_URL };
    }
    if (specifier === '@aws-sdk/client-s3') {
      return { shortCircuit: true, url: AWS_S3_MOCK_URL };
    }
    return nextResolve(specifier, context);
  },
});

const s3State = {
  objects: new Map(),
  visits: new Map(), // the bucket yng-visits
  heads: new Map(),
  getError: null,
  etagSeq: 0,
  beforePut: null,
};

const { PutObjectCommand, S3Client } = await import('@aws-sdk/client-s3');

S3Client.prototype.send = async function mockSend(command) {
  const name = command?.constructor?.name || '';
  const input = command?.input || {};
  const objects = input.Bucket === 'yng-visits' ? s3State.visits : s3State.objects;
  if (name === 'GetObjectCommand') {
    if (s3State.getError) {
      const injected = typeof s3State.getError === 'function' ? s3State.getError(input) : s3State.getError;
      if (injected) throw injected;
    }
    if (!objects.has(input.Key)) {
      const err = new Error('NoSuchKey');
      err.name = 'NoSuchKey';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }
    const entry = objects.get(input.Key);
    return {
      ETag: entry.etag,
      Body: { transformToString: async () => entry.body },
    };
  }
  if (name === 'PutObjectCommand') {
    const { beforePut } = s3State;
    s3State.beforePut = null;
    await beforePut?.();
    if (input.IfMatch) {
      const current = objects.get(input.Key);
      if (!current || current.etag !== input.IfMatch) {
        const err = new Error('At least one of the pre-conditions you specified did not hold');
        err.name = 'PreconditionFailed';
        err.$metadata = { httpStatusCode: 412 };
        throw err;
      }
    }
    if (input.IfNoneMatch === '*' && objects.has(input.Key)) {
      const err = new Error('PreconditionFailed');
      err.name = 'PreconditionFailed';
      err.$metadata = { httpStatusCode: 412 };
      throw err;
    }
    s3State.etagSeq += 1;
    const body = String(input.Body ?? '');
    const etag = `"${createHash('sha256').update(body).update(`:${s3State.etagSeq}`).digest('hex').slice(0, 16)}"`;
    objects.set(input.Key, { body, etag });
    return { ETag: etag };
  }
  if (name === 'HeadObjectCommand') {
    const meta = s3State.heads.get(input.Key);
    if (!meta) {
      const err = new Error('NotFound');
      err.name = 'NotFound';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }
    return meta;
  }
  if (name === 'ListObjectsV2Command') {
    const keys = [...objects.keys()].sort().filter(key => key.startsWith(input.Prefix || '') && key > (input.StartAfter || ''));
    const listed = keys.slice(0, input.MaxKeys ?? 1000);
    const Contents = listed.map(Key => ({ Key, Size: Buffer.byteLength(objects.get(Key).body), LastModified: new Date() }));
    return { Contents, IsTruncated: listed.length < keys.length };
  }
  if (name === 'DeleteObjectsCommand') {
    const deleted = input.Delete?.Objects || [];
    for (const obj of deleted) {
      if (obj?.Key) objects.delete(obj.Key);
    }
    return { Deleted: deleted };
  }
  throw new Error(`Unexpected S3 command in mock: ${name}`);
};

process.env.YNG_MUSIC_UPLOAD_KEY = 'test-upload-key';
process.env.YNG_MUSIC_FAVORITES_KEY = ''; // Not set, so it must not open anything to a request without a key.
process.env.YNG_MUSIC_VIEW_KEY = '2468'; // Made up. The real number never stands in this public repository.

const { CATALOG_KEY, FAVORITES_KEY } = await import(pathToFileURL(join(rootDir, 'api/_music-shared.mjs')).href);
const catalogHandler = (await import(pathToFileURL(join(rootDir, 'api/music-catalog.mjs')).href)).default;
const libraryHandler = (await import(pathToFileURL(join(rootDir, 'api/music-library.mjs')).href)).default;
const favoritesHandler = (await import(pathToFileURL(join(rootDir, 'api/music-favorites.mjs')).href)).default;
const uploadHandler = (await import(pathToFileURL(join(rootDir, 'api/music-upload.mjs')).href)).default;
const pulseUrl = pathToFileURL(join(rootDir, 'api/pulse.mjs')).href;
const { default: livePulseHandler, pulse } = await import(pulseUrl);
const storedReports = () => [...s3State.visits].filter(([key]) => !key.startsWith('.keys/')).map(([key, { body }]) => ({ key, ...JSON.parse(body) }));
const reader = generateKeyPairSync('ed25519');
const pulseHandler = pulse(reader.publicKey);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const srcDir = resolve(rootDir, 'src');
const publicDir = resolve(rootDir, 'public');
const indexHtmlPath = resolve(srcDir, 'index.html');
const musicHtmlPath = resolve(srcDir, 'music.html');

function resolveSrcOrPublic(urlPathname) {
  const clean = decodeURIComponent(urlPathname.split('?')[0]);
  const mapped = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  const candidates = [mapped];
  if (!extname(mapped) && !mapped.endsWith('/')) {
    candidates.push(`${mapped}.html`);
  }
  for (const rel of candidates) {
    for (const base of [srcDir, publicDir]) {
      const candidate = resolve(base, rel);
      if (candidate.startsWith(base + '/') && existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

// The browser cannot import CSS from a module, so a link does it.
const linkStylesheet = (_, path) => `document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL(${path}, import.meta.url) }));`;

function transformSrcJs(sourceText) {
  return sourceText
    .replace(/^\s*import\s+(['"][^'"]+\.css['"]);?\s*$/gm, linkStylesheet)
    .replace(/import\s+(\w+)\s+from\s+(['"][^'"]+\.json['"]);/g, "import $1 from $2 with { type: 'json' };")
    .replace(/import\(\s*(['"][^'"]+\.json['"])\s*\)/g, "import($1, { with: { type: 'json' } })")
    .replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
}

function injectStylesheet(html, href) {
  if (html.includes(href)) return html;
  return html.replace('</head>', `    <link rel="stylesheet" href="${href}">\n</head>`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (url.pathname === '/api/music-catalog') return catalogHandler(req, res);
  if (url.pathname === '/api/music-library') return libraryHandler(req, res);
  if (url.pathname === '/api/music-favorites') return favoritesHandler(req, res);
  if (url.pathname === '/api/music-upload') return uploadHandler(req, res);
  if (url.pathname === '/api/pulse') return pulseHandler(req, res);

  // Vercel makes the small covers. Here any picture will do.
  const filePath = resolveSrcOrPublic(url.pathname === '/_vercel/image' ? '/favicon.svg' : url.pathname);
  if (!filePath) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }

  if (url.searchParams.has('raw')) {
    const raw = await readFile(filePath, 'utf8');
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.statusCode = 200;
    res.end(`export default ${JSON.stringify(raw)};`);
    return;
  }

  if (filePath === indexHtmlPath) {
    const html = injectStylesheet(await readFile(filePath, 'utf8'), '/styles/main.css');
    res.setHeader('Content-Type', MIME_TYPES['.html']);
    res.statusCode = 200;
    res.end(html);
    return;
  }

  if (filePath === musicHtmlPath) {
    const html = injectStylesheet(await readFile(filePath, 'utf8'), '/styles/music-page.css');
    res.setHeader('Content-Type', MIME_TYPES['.html']);
    res.statusCode = 200;
    res.end(html);
    return;
  }

  const ext = extname(filePath).toLowerCase();
  if (ext === '.js' && filePath.startsWith(srcDir + '/')) {
    const js = transformSrcJs(await readFile(filePath, 'utf8'));
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.statusCode = 200;
    res.end(js);
    return;
  }

  const body = await readFile(filePath);
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  res.statusCode = 200;
  res.end(body);
});

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

function makeMemoryResponse() {
  const headers = new Map();
  let body = '';
  return {
    statusCode: 200,
    headers,
    get body() { return body; },
    setHeader(name, value) { headers.set(name.toLowerCase(), String(value)); },
    end(chunk = '') { body += chunk; },
  };
}

try {
  // 1. API contract checks
  // The storage holds four songs, and two of them have a star.
  {
    const song = (id, day) => ({
      id,
      title: `Title ${id}`,
      fileName: `File ${id}.wav`,
      sha256: `checksum-${id}`,
      s3Key: `tracks/${id}.wav`,
      url: `https://songs.test/${id}.wav`,
      artworkUrl: `https://songs.test/${id}.jpg`,
      soundcloudUrl: `https://soundcloud.com/${id}`,
      uploadedAt: `2024-01-0${day}T12:00:00.000Z`,
      durationSeconds: 61.4,
    });
    const store = (Key, data) => new S3Client().send(new PutObjectCommand({ Key, Body: JSON.stringify(data) }));
    await store(CATALOG_KEY, { tracks: [song('alpha', 1), song('beta', 2), song('gamma', 3), song('delta', 4)] });
    await store(FAVORITES_KEY, { trackIds: ['beta', 'alpha'], updatedAt: '2024-01-05T12:00:00.000Z' });

    const call = async (name, { method, headers, body, key = '', uploadKey = '' } = {}) => {
      const response = await fetch(`${baseUrl}/api/music-${name}`, {
        method,
        headers: { 'x-yng-key': key, 'x-yng-upload-key': uploadKey, ...headers },
        body: typeof body === 'object' ? JSON.stringify(body) : body,
      });
      assert.match(response.headers.get('x-robots-tag') || '', /noindex, nofollow/);
      const text = await response.text();
      return { status: response.status, headers: response.headers, text, data: text && JSON.parse(text) };
    };
    const ids = ({ data }) => data.songs.map(({ id }) => id);

    // A visitor gets the starred songs in the order of the stars, six things about each, and nothing about the others.
    const visitor = await call('catalog');
    assert.equal(visitor.status, 200);
    assert.deepEqual(visitor.data, {
      songs: ['beta', 'alpha'].map((id) => ({
        id,
        title: `Title ${id}`,
        seconds: 61,
        url: `https://songs.test/${id}.wav`,
        art: `https://songs.test/${id}.jpg`,
        wave: null,
      })),
    });
    // With stale-while-revalidate here, the first visitor after a new star would still get the old list.
    assert.match(visitor.headers.get('cache-control'), /s-maxage=60, stale-if-error=/);
    const etag = visitor.headers.get('etag');
    const head = await call('catalog', { method: 'HEAD' });
    assert.deepEqual([head.status, head.text, head.headers.get('etag')], [200, '', etag]);
    const known = await call('catalog', { headers: { 'If-None-Match': etag } });
    assert.deepEqual([known.status, known.text], [304, '']);
    const posted = await call('catalog', { method: 'POST' });
    assert.deepEqual([posted.status, posted.headers.get('allow')], [405, 'GET, HEAD']);

    // A wrong key gets nothing, and the short number does not upload.
    const refused = await Promise.all([
      call('library'),
      call('library', { key: '1' }),
      call('favorites', { method: 'PUT', key: '1', body: { id: 'gamma', starred: true } }),
      call('upload', { method: 'POST', uploadKey: '2468', body: {} }),
    ]);
    for (const { status, data } of refused) assert.deepEqual([status, data], [401, { error: 'Key required.' }]);

    // Luke gets every song, the newest upload first. The long key works too.
    for (const key of ['2468', 'test-upload-key']) {
      const library = await call('library', { key });
      assert.equal(library.headers.get('cache-control'), 'no-store');
      assert.deepEqual(ids(library), ['delta', 'gamma', 'beta', 'alpha']);
      assert.deepEqual(library.data.songs.map(({ starred }) => starred), [false, false, true, true]);
      assert.doesNotMatch(library.text, /2024|File|checksum|tracks|soundcloud/);
    }

    // One star is added and taken back. A wave follows it and stays.
    const star = (body) => call('favorites', { method: 'PUT', key: '2468', body });
    const wave = Buffer.alloc(360, 7).toString('base64');
    assert.deepEqual(ids(await star({ id: 'gamma', starred: true })), ['gamma', 'beta', 'alpha']);
    await star({ id: 'gamma', starred: true, wave });
    assert.equal((await call('catalog')).data.songs[0].wave, wave);
    assert.deepEqual((await star({ id: 'gamma', starred: false })).data, visitor.data);
    for (const [body, status] of [
      [{ id: 'nobody', starred: true }, 404],
      [{ id: 'gamma', starred: 'yes' }, 400],
      [{ id: 'gamma', starred: true, wave: wave.slice(4) }, 400],
      [{ id: 'gamma', starred: true, before: null }, 400],
      ['{not json', 400],
      ['x'.repeat(1024 * 1024 + 1), 413],
    ]) assert.equal((await star(body)).status, status);
    assert.deepEqual((await call('catalog')).data, visitor.data);

    // Another star comes between the reading and the writing of this one. Both must stay.
    s3State.beforePut = () => star({ id: 'delta', starred: true });
    assert.deepEqual(ids(await star({ id: 'gamma', starred: true })), ['gamma', 'delta', 'beta', 'alpha']);

    // On Vercel the body has been read and parsed already.
    const parsed = makeMemoryResponse();
    await favoritesHandler({ method: 'PUT', headers: { 'x-yng-key': '2468' }, body: { id: 'delta', starred: false } }, parsed);
    assert.deepEqual(ids({ data: JSON.parse(parsed.body) }), ['gamma', 'beta', 'alpha']);

    // A song takes another place in the list. Without a star on both songs nothing moves, and a star at the same moment stays.
    const move = (id, before) => star({ id, before });
    for (const [id, before] of [['alpha', 'gamma'], ['beta', 'delta'], ['delta', 'beta']]) {
      assert.deepEqual(ids(await move(id, before)), ['alpha', 'gamma', 'beta']);
    }
    s3State.beforePut = () => star({ id: 'delta', starred: true });
    const moved = await move('alpha', null);
    assert.deepEqual(ids(moved), ['delta', 'gamma', 'beta', 'alpha']);
    assert.equal(moved.data.songs[1].wave, wave);
    await star({ id: 'delta', starred: false });

    // An upload is signed, then added to the library, and no visitor sees it before it has a star.
    const file = { fileName: 'New_song.mp3', contentType: 'audio/mpeg', sizeBytes: 1024, sha256: 'ab'.repeat(32), durationSeconds: 42 };
    const upload = (action, change) => call('upload', { method: 'POST', uploadKey: 'test-upload-key', body: { ...file, action, ...change } });
    for (const change of [{ fileName: 'malware.exe' }, { fileName: 'mp3' }, { sizeBytes: 0 }, { sha256: 'ab' }, { durationSeconds: -5 }]) {
      assert.equal((await upload('sign', change)).status, 400);
    }
    const key = decodeURIComponent((await upload('sign')).data.uploadUrl.replace('https://mock-s3.local/upload/', ''));
    s3State.heads.set(key, { ContentLength: file.sizeBytes, ContentType: file.contentType, Metadata: { sha256: file.sha256 } });
    const { data: added } = await upload('complete');
    assert.match(added.url, new RegExp(`/${key}$`));
    assert.deepEqual(added, { id: 'ab'.repeat(8), title: 'New song', seconds: 42, url: added.url, art: null, wave: null, starred: false });
    assert.deepEqual((await call('library', { key: '2468' })).data.songs[0], added);
    assert.deepEqual(ids(await call('catalog')), ['gamma', 'beta', 'alpha']);

    // The storage fails: everyone gets an error and nothing else, above all no older list, and nothing is written.
    const before = [...s3State.objects];
    const { error: logError } = console;
    console.error = () => {};
    for (const broken of [CATALOG_KEY, FAVORITES_KEY]) {
      s3State.getError = ({ Key }) => (Key === broken
        ? Object.assign(new Error('Not for visitors'), { $metadata: { httpStatusCode: 503 } })
        : null);
      const failed = await Promise.all([
        call('catalog'),
        call('library', { key: '2468' }),
        star({ id: 'delta', starred: true }),
        upload('complete'),
      ]);
      for (const { status, data, headers } of failed) {
        assert.deepEqual([status, data, headers.get('cache-control')], [500, { error: 'Internal server error' }, 'no-store']);
      }
    }
    s3State.getError = null;
    console.error = logError;
    assert.deepEqual([...s3State.objects], before);
  }

  // Visits: what a page may report, what is kept of it, and who may read it
  {
    const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
    const report = {
      v: 2, site: 'art', view: '0123456789abcdef', n: 0, path: '/dali?name=me', host: 'www.google.com', link: 'www.google.com/?q=me', tag: null,
      times: 1, away: 0, w: 402, h: 700, dpr: 3, touch: true, lang: 'pt-BR', tz: 'America/Sao_Paulo', robot: false,
      open: 9000.4, used: 9500, depth: 100.4, parts: { wall: 8000.2, dust: 0 }, speed: { ttfb: 30.2, fcp: 99_999, cls: 0.12345 },
      did: [['painting', 1200, 'Lobster\u202e\ud83dTelephone', 6], ['walk', 5000, null, 2], ['go', 9000, 'www.tate.org.uk/art/'], ['typed', 1, 'a password']], cookies: 'all of them',
    };
    const send = (body, headers) => fetch(`${baseUrl}/api/pulse`, {
      method: 'POST',
      headers: {
        origin: 'https://art.yng.sh', 'user-agent': PHONE, 'x-real-ip': '203.0.113.7',
        'x-vercel-ip-country': 'BR', 'x-vercel-ip-city': 'S%C3%A3o%20Paulo', 'x-vercel-ip-latitude': '-23.5475', 'x-vercel-ip-longitude': '-46.6361', ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const newest = () => storedReports().at(-1);

    const clock = Date.now;
    const midnight = Date.UTC(2026, 11, 27, 5); // in New York
    try {
      Date.now = () => midnight - 1000;
      assert.equal((await send(report)).status, 204);
      const { key, who, ...kept } = newest();
      assert.match(key, /^2026-12-27\/1798347599000-[0-9a-f]{8}\.json$/);
      assert.match(who, /^[0-9a-f]{16}$/);
      assert.deepEqual(kept, {
        v: 2, site: 'art', view: '0123456789abcdef', n: 0, path: '/dali', host: 'google.com', link: 'google.com',
        times: 1, w: 402, h: 700, dpr: 3, touch: true, lang: 'pt-BR', tz: 'America/Sao_Paulo',
        open: 9000, used: 9000, depth: 100, parts: { wall: 8000 }, speed: { ttfb: 30, cls: 0.1235 },
        did: [['painting', 1200, 'Lobster Telephone', 6], ['walk', 5000, null, 2], ['go', 9000, 'tate.org.uk/art', null]],
        at: midnight - 1000, country: 'BR', city: 'São Paulo', lat: -23.55, lng: -46.64, device: 'phone', os: 'iOS', browser: 'Safari', mine: false,
      });

      // The name of a visitor holds for one day. Only a visit that runs over midnight carries the old one beside the new one.
      Date.now = () => midnight;
      await send({ ...report, gone: 5000 });
      const next = newest();
      assert.equal(next.was, who);
      assert.notEqual(next.who, who);
      for (const [later, more] of [[0, {}], [15_000, { gone: 5000 }], [2_400_000, { gone: 5000, open: 86_400_000 }]]) {
        Date.now = () => midnight + later;
        await send({ ...report, ...more });
        assert.deepEqual([newest().who, newest().was], [next.who, undefined]);
      }
      await send(report, { 'x-real-ip': '203.0.113.8' });
      assert.notEqual(newest().who, next.who);

      // Another instance of the function gives the same names
      const { pulse: elsewhere } = await import(`${pulseUrl}?elsewhere`);
      const headers = { origin: 'https://art.yng.sh', 'content-type': 'text/plain', 'user-agent': PHONE, 'x-real-ip': '203.0.113.7' };
      await elsewhere(reader.publicKey)({ method: 'POST', url: '/api/pulse', headers, body: JSON.stringify(report) }, makeMemoryResponse());
      assert.equal(newest().who, next.who);

      const before = s3State.visits.size;
      for (const [status, why, body, headers] of [
        [403, 'a foreign page', report, { origin: 'https://example.com' }],
        [403, 'a page of ours that does not count', report, { origin: 'https://other.yng.sh' }],
        [415, 'a form', report, { 'content-type': 'application/x-www-form-urlencoded' }],
        [413, 'more than 16 KB', { ...report, more: 'x'.repeat(16_384) }],
        [400, 'broken JSON', '{"v":2'],
        [400, 'nothing', 'null'],
        [400, 'an unknown site', { ...report, site: 'music' }],
        [400, 'the site of another address', { ...report, site: 'yng' }],
        [400, 'no page view', { ...report, view: '../../etc' }],
      ]) assert.equal((await send(body, headers)).status, status, why);
      assert.equal(s3State.visits.size, before, 'What is refused must not be kept');

      // Luke's own browsers carry a mark, on all four sites
      const marked = (await fetch(`${baseUrl}/api/pulse?me=1`)).headers.get('set-cookie');
      assert.match(marked, /^pulse=mine; Domain=yng\.sh; .*Secure; HttpOnly/);
      assert.match((await fetch(`${baseUrl}/api/pulse?me=0`)).headers.get('set-cookie'), /^pulse=; .*Max-Age=0;/);
      const backTo = async (back) => { const r = await fetch(`${baseUrl}/api/pulse?me=1&back=${encodeURIComponent(back)}`, { redirect: 'manual' }); return [r.status, r.headers.get('location')]; };
      assert.deepEqual(await backTo('http://hetzner-1:4070/'), [303, 'http://hetzner-1:4070/']);
      for (const elsewhere of ['http://134744072:80/', 'http://0x08080808:80/', 'http://evil.example:80/', 'http://evil:80/@evil.example', 'http://evil:80@evil.example/', '//evil.example/', 'https://evil:443/', 'http://evil:80/\nX: 1']) assert.deepEqual(await backTo(elsewhere), [200, null]);
      const cookie = marked.split(';')[0];
      assert.equal((await send(report, { cookie })).headers.get('set-cookie'), null);
      assert.equal(newest().mine, true);
      const luke = newest().who;
      await send(report);
      assert.deepEqual([newest().mine, newest().who === luke], [false, false], 'a guest with the same browser at the same address is somebody else');
      assert.equal((await send({ ...report, site: 'yng' }, { cookie, origin: 'https://yng.sh' })).headers.get('set-cookie'), marked, 'a page of yng.sh renews it');
    } finally {
      Date.now = clock;
    }

    // Only the one reader gets an answer, and only to the question that was signed a moment ago
    const question = (since, { time = Date.now(), signed = since, key = reader.privateKey } = {}) => ({
      'x-stats-time': String(time),
      'x-stats-sign': sign(null, Buffer.from(`GET /api/pulse?since=${signed}\n${time}`), key).toString('base64'),
    });
    const ask = (since, how) => fetch(`${baseUrl}/api/pulse?since=${since}`, { headers: question(since, how) });
    assert.equal((await ask(0)).status, 200);
    assert.equal((await ask(0, { key: generateKeyPairSync('ed25519').privateKey })).status, 401, 'another key');
    assert.equal((await ask(0, { time: Date.now() - 61_000 })).status, 401, 'an old question');
    assert.equal((await ask(0, { signed: midnight })).status, 401, 'a changed address');
    assert.equal((await fetch(`${baseUrl}/api/pulse?since=0`)).status, 401, 'no signature');
    assert.equal((await fetch(`${baseUrl}/api/pulse`)).status, 400);
    const live = makeMemoryResponse();
    await livePulseHandler({ method: 'GET', url: '/api/pulse?since=0', headers: question(0) }, live);
    assert.equal(live.statusCode, 401, 'yng.sh must know only the key of the real reader');

    // At most 400 at a time and never more than Vercel sends. The next question goes on after the last file, also when 500 share one moment.
    for (let i = 0; i < 1100; i++) {
      const at = midnight + 172_800_000 + Math.max(0, i - 499);
      s3State.visits.set(`2026-12-29/${at}-${i.toString(16).padStart(8, '0')}.json`, { body: JSON.stringify({ i, text: 'x'.repeat(i < 450 ? 10 : 15_000) }) });
    }
    const read = [];
    for (let since = 0; since !== undefined;) {
      const res = await ask(since);
      const text = await res.text();
      assert.ok(text.length < 4_500_000, `an answer of ${text.length} bytes`);
      const { reports, next } = JSON.parse(text);
      assert.ok(reports.length > 0 && reports.length <= 400);
      read.push(...reports);
      since = next;
    }
    assert.deepEqual(read, storedReports().sort((a, b) => (a.key < b.key ? -1 : 1)).map(({ key, ...report }) => report));
    s3State.visits.clear();
  }

  console.log('verify: API contract checks PASS (music + visits)');

  // 2. Headless Chrome smoke verification against src/ + public/ + local API
  if (!chromeBin) {
    if (process.env.ALLOW_SKIP_BROWSER === '1') {
      console.log('verify: Chrome binary not found; skipped headless DOM check (ALLOW_SKIP_BROWSER=1)');
    } else {
      assert.fail('Chrome binary not found; install Chrome/Chromium or set ALLOW_SKIP_BROWSER=1 to skip browser verification');
    }
  } else {
    const userDataDir = await mkdtemp(join(tmpdir(), 'pw-verify-chrome-'));
    const chrome = spawn(chromeBin, [
      '--headless=new',
      '--no-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    const wsUrl = await new Promise((resolveWs, rejectWs) => {
      const timeout = setTimeout(() => rejectWs(new Error('Chrome DevTools timeout')), 10000);
      let stderr = '';
      chrome.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
        const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timeout);
          resolveWs(match[1]);
        }
      });
      chrome.on('exit', (code) => {
        clearTimeout(timeout);
        rejectWs(new Error(`Chrome exited early (${code}): ${stderr}`));
      });
    });

    try {
      const targetsRes = await fetch(wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '/json/list'));
      const targets = await targetsRes.json();
      const pageTarget = targets.find(t => t.type === 'page') || targets[0];
      assert.ok(pageTarget?.webSocketDebuggerUrl, 'Missing Chrome page debugger URL');

      const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
      await new Promise((resolveOpen, rejectOpen) => {
        ws.addEventListener('open', resolveOpen, { once: true });
        ws.addEventListener('error', rejectOpen, { once: true });
      });

      let nextId = 1;
      const pending = new Map();
      const events = [];
      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && pending.has(msg.id)) {
          const { resolveCmd, rejectCmd } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) rejectCmd(new Error(msg.error.message));
          else resolveCmd(msg.result);
        } else if (msg.method) {
          events.push(msg);
          if (msg.method === 'Fetch.requestPaused') {
            const { requestId, request } = msg.params;
            if (request.url.startsWith('https://yng.sh/')) {
              // Visits count only at the real address, so it is answered from here.
              const { pathname } = new URL(request.url);
              const { method, headers, postData: body } = request;
              fetch(baseUrl + pathname, { method, headers, body }).then(async res => cdp('Fetch.fulfillRequest', {
                requestId,
                responseCode: res.status,
                responseHeaders: [{ name: 'Content-Type', value: res.headers.get('content-type') ?? '' }],
                body: Buffer.from(await res.arrayBuffer()).toString('base64'),
              })).catch(() => {});
              return;
            }
            const isHttp = request.url.startsWith('http://') || request.url.startsWith('https://');
            if (isHttp && !request.url.startsWith(baseUrl)) {
              cdp('Fetch.fulfillRequest', {
                requestId,
                responseCode: 204,
                responseHeaders: [],
              }).catch(() => {});
            } else {
              cdp('Fetch.continueRequest', { requestId }).catch(() => {});
            }
          }
        }
      });

      function cdp(method, params = {}) {
        const id = nextId++;
        return new Promise((resolveCmd, rejectCmd) => {
          pending.set(id, { resolveCmd, rejectCmd });
          ws.send(JSON.stringify({ id, method, params }));
        });
      }

      async function evalValue(expression, { awaitPromise = false } = {}) {
        const res = await cdp('Runtime.evaluate', {
          expression,
          returnByValue: true,
          ...(awaitPromise ? { awaitPromise: true } : {}),
        });
        if (res?.exceptionDetails) {
          throw new Error(`Runtime.evaluate exception: ${JSON.stringify(res.exceptionDetails)}`);
        }
        return res?.result?.value;
      }

      async function pollValue(expression, isReady, timeoutMs = 5000) {
        let value;
        const pollStart = Date.now();
        while (Date.now() - pollStart < timeoutMs) {
          value = await evalValue(expression);
          if (value && isReady(value)) return value;
          await new Promise(r => setTimeout(r, 50));
        }
        return value;
      }

      async function setViewport(width, height, mobile = false) {
        await cdp('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: mobile ? 2 : 1,
          mobile,
        });
        await evalValue('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', { awaitPromise: true });
        if (mobile) {
          await new Promise(r => setTimeout(r, 180));
          await evalValue('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', { awaitPromise: true });
        }
      }

      async function assertNoOverflow(routeLabel) {
        const metrics = await evalValue('({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })');
        assert.ok(
          metrics.scrollWidth <= metrics.innerWidth,
          `${routeLabel} horizontal overflow: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
        );
      }

      async function checkPage(pathName, expr, isReady, validate, extraChecks, timeoutMs = 5000) {
        events.length = 0;
        await setViewport(1280, 800, false);
        await cdp('Page.navigate', { url: `${baseUrl}${pathName}` });
        await new Promise((resolveLoad) => {
          const started = Date.now();
          const timer = setInterval(() => {
            if (events.some(e => e.method === 'Page.loadEventFired') || Date.now() - started > 8000) {
              clearInterval(timer);
              resolveLoad();
            }
          }, 50);
        });

        const value = await pollValue(expr, isReady, timeoutMs);
        validate(value);

        const sheetCount = await evalValue('document.styleSheets.length');
        assert.ok(sheetCount > 0, `${pathName}: expected loaded stylesheets (document.styleSheets.length > 0), got ${sheetCount}`);

        await assertNoOverflow(`${pathName} (desktop 1280x800)`);

        if (extraChecks) {
          await extraChecks();
        }

        await setViewport(390, 844, true);
        await assertNoOverflow(`${pathName} (mobile 390x844)`);

        const exceptions = events.filter(e => e.method === 'Runtime.exceptionThrown');
        assert.equal(exceptions.length, 0, `${pathName} threw uncaught JS exceptions: ${JSON.stringify(exceptions)}`);

        const consoleErrors = events.filter(
          e => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error',
        );
        assert.equal(consoleErrors.length, 0, `${pathName} logged console errors: ${JSON.stringify(consoleErrors)}`);

        const localHttpErrors = events.filter(
          e => e.method === 'Network.responseReceived'
            && e.params?.response?.url?.startsWith(baseUrl)
            && e.params?.response?.status >= 400,
        );
        assert.equal(localHttpErrors.length, 0, `${pathName} had local HTTP >=400 responses: ${JSON.stringify(localHttpErrors)}`);
      }

      await cdp('Page.enable');
      await cdp('Runtime.enable');
      await cdp('Network.enable');
      await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

      await checkPage(
        '/index.html',
        '({ work: document.querySelectorAll("#work-container .resume-item").length, piano: document.querySelectorAll("#piano-grid .music-item").length, prod: document.querySelectorAll("#production-list .custom-audio-player").length, main: Boolean(document.querySelector("main#main")) })',
        (counts) => counts.work > 0 && counts.piano > 0 && counts.prod > 0,
        (counts) => {
          assert.ok(counts.work > 0, `Expected work items, got ${JSON.stringify(counts)}`);
          assert.ok(counts.piano > 0, `Expected piano items, got ${JSON.stringify(counts)}`);
          assert.ok(counts.prod > 0, `Expected production players, got ${JSON.stringify(counts)}`);
          assert.ok(counts.main, 'Homepage must include <main id="main">');
        },
        async () => {
          const beforePage = await evalValue('document.getElementById("piano-page-info")?.textContent?.trim() || ""');
          assert.equal(beforePage, '1 / 3', `Expected initial piano pagination "1 / 3", got "${beforePage}"`);
          await evalValue('document.getElementById("piano-next-btn")?.click()');
          const afterPage = await pollValue(
            'document.getElementById("piano-page-info")?.textContent?.trim() || ""',
            (text) => text === '2 / 3',
            2000,
          );
          assert.equal(afterPage, '2 / 3', `Expected pagination click to advance to "2 / 3", got "${afterPage}"`);

          // The buttons stay in one place on every page of a list, on a desktop and on a phone.
          for (const width of [1280, 390]) {
            await cdp('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
            const places = await evalValue(`['piano-', 'prod-'].map((list) => {
              const [previous, next] = ['prev-btn', 'next-btn'].map((name) => document.getElementById(list + name));
              while (!previous.disabled) previous.click();
              const seen = new Set();
              for (;; next.click()) {
                seen.add(next.getBoundingClientRect().top + scrollY);
                if (next.disabled) return seen.size;
              }
            })`);
            assert.deepEqual(places, [1, 1], `Expected piano and productions not to move at ${width} px`);
          }
          await cdp('Emulation.clearDeviceMetricsOverride');
        },
      );

      await checkPage(
        '/montana_gallery',
        '({ gallery: document.querySelectorAll("#gallery .gallery-item").length })',
        (counts) => counts.gallery === 18,
        (counts) => {
          assert.equal(counts.gallery, 18, `Expected 18 Montana gallery items, got ${JSON.stringify(counts)}`);
        },
        async () => {
          await evalValue('document.querySelector("#gallery .gallery-item")?.click()');
          const lightbox = await pollValue(
            `(() => {
              const dlg = document.getElementById("lightbox");
              const img = document.getElementById("lightbox-img");
              const counter = document.getElementById("lightbox-counter");
              return {
                open: Boolean(dlg?.open),
                complete: Boolean(img?.complete),
                naturalWidth: img?.naturalWidth || 0,
                src: img?.currentSrc || img?.src || "",
                counter: counter?.textContent?.trim() || "",
              };
            })()`,
            (state) => state.open && state.complete && state.naturalWidth > 0 && state.counter === '1 / 18',
            4000,
          );
          assert.equal(lightbox.open, true, `Expected #lightbox dialog to open, got ${JSON.stringify(lightbox)}`);
          assert.ok(lightbox.naturalWidth > 0, `Expected non-broken lightbox image (naturalWidth > 0), got ${JSON.stringify(lightbox)}`);
          assert.match(
            lightbox.src,
            /\/assets\/img\/montana_(?:full|thumbnails)\/.*\.webp/i,
            `Expected local WebP in lightbox, got ${lightbox.src}`,
          );
          assert.equal(lightbox.counter, '1 / 18', `Expected #lightbox-counter "1 / 18", got "${lightbox.counter}"`);

          await evalValue('document.querySelector(".lightbox-close")?.click()');
          const stillOpen = await evalValue('Boolean(document.getElementById("lightbox")?.open)');
          assert.equal(stillOpen, false, 'Expected lightbox to close on .lightbox-close click');
        },
      );

      // The songs page: the starred songs for everyone, and every song behind the stroke in the clock and the number
      await checkPage(
        '/music',
        '({ songs: document.getElementById("songs")?.children.length, text: document.body.innerText, word: document.getElementById("key-word")?.tagName })',
        (state) => state.songs > 0,
        (state) => {
          assert.equal(state.songs, 3, `Expected the 3 starred songs in #songs, got ${JSON.stringify(state)}`);
          for (const title of ['Title gamma', 'Title beta', 'Title alpha']) assert.ok(state.text.includes(title), `Expected the name "${title}" on the page`);
          for (const title of ['Title delta', 'New song']) assert.ok(!state.text.includes(title), `"${title}" has no star and must not show`);
          assert.equal(state.word, 'BUTTON', 'Expected the stroke in the clock to be a button');
        },
        async () => {
          // With many songs, on a phone on its side: the way back must not lie over the time.
          await evalValue('document.getElementById("songs").append(...Array.from({ length: 60 }, () => document.querySelector("#songs li").cloneNode(true)))');
          await setViewport(844, 390);
          const gap = await evalValue(`(() => {
            scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
            return document.querySelector('#back').getBoundingClientRect().top - document.querySelector('.clock').getBoundingClientRect().bottom;
          })()`);
          assert.ok(gap > 0, `The way back lies ${-gap}px over the time of the song`);

          // The disc fills half of a phone. A finger that starts there must scroll the page.
          await setViewport(390, 844, true);
          await evalValue('scrollTo({ top: 0, behavior: "instant" })');
          await cdp('Input.synthesizeScrollGesture', { x: 195, y: 190, yDistance: -200, gestureSourceType: 'touch' });
          assert.ok(await evalValue('scrollY') > 0, 'A finger that starts on the disc must scroll the page');
          await evalValue('[...document.querySelectorAll("#songs li")].slice(-60).forEach((row) => row.remove())');
          await setViewport(1280, 800);

          // An iPhone brings no keyboard to a field that is read-only when it gets the focus.
          await evalValue(`(() => {
            const { focus } = HTMLInputElement.prototype;
            HTMLInputElement.prototype.focus = function () { window.lockedAtFocus = this.readOnly; focus.call(this); };
          })()`);

          const send = async (number, expression, isReady) => {
            await pollValue('Boolean(document.querySelector(".owner-key input"))', Boolean);
            await evalValue(`(() => {
              const field = document.querySelector('.owner-key input');
              field.value = '${number}';
              field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            })()`);
            return pollValue(expression, isReady);
          };
          await evalValue('document.getElementById("key-word").click()');
          assert.equal(await send('1', 'document.querySelector(".owner-key [role=status]").textContent', Boolean), 'No.');
          assert.equal(await evalValue('window.lockedAtFocus'), false, 'After a wrong number the field must take letters again before it gets the focus');
          const refused = events.findIndex(({ params }) => params?.response?.status === 401);
          events.splice(refused, 1); // This one was wanted, any other is a fault.

          const view = await send(
            '2468',
            '({ songs: document.querySelectorAll(".owner-list li").length, publicSongs: getComputedStyle(document.getElementById("songs")).display })',
            (state) => state.songs > 0 && state.publicSongs === 'none',
          );
          assert.deepEqual(view, { songs: 5, publicSongs: 'none' }, "Expected all 5 songs in Luke's view, in place of the public ones");

          // Back on the page for everyone, he takes the first song by its disc and puts it in the last place.
          await evalValue('document.getElementById("key-word").click()');
          const [first, , last] = await pollValue(`[...document.querySelectorAll('.movable .disc')].map((disc) => {
            const { x, y, width } = disc.getBoundingClientRect();
            return { x: x + width / 2, y: y + width / 2 };
          })`, (discs) => discs.length === 3 && discs[0].x > 0);
          for (const [type, place] of [['mousePressed', first], ['mouseMoved', last], ['mouseReleased', last]]) {
            await cdp('Input.dispatchMouseEvent', { type, ...place, button: 'left', buttons: 1, clickCount: 1 });
          }
          const order = '[...document.querySelectorAll("#songs .name")].map(({ textContent }) => textContent).join()';
          assert.equal(await evalValue(order), 'Title beta,Title alpha,Title gamma', 'Expected the first song in the last place');
          for (const start = Date.now(); Date.now() - start < 4000; await new Promise((r) => setTimeout(r, 50))) {
            if (JSON.parse(s3State.objects.get(FAVORITES_KEY).body).trackIds.at(-1) === 'gamma') return;
          }
          assert.fail('Expected the new order in the storage');
        },
      );

      // One visit at the real address: a photo in the gallery, then the work section of the homepage. Leaving a page reports the rest.
      assert.equal(s3State.visits.size, 0, 'The checks above must not count as visits');
      const reported = async (test) => {
        for (const start = Date.now(); Date.now() - start < 8000; await new Promise(r => setTimeout(r, 50))) {
          const found = storedReports().find(test);
          if (found) return found;
        }
        return assert.fail(`No such report: ${test}, only ${JSON.stringify(storedReports())}`);
      };
      await cdp('Page.navigate', { url: 'https://yng.sh/montana_gallery' });
      await pollValue('document.querySelectorAll("#gallery .gallery-item").length', (count) => count === 18);
      await evalValue('document.querySelector("#gallery .gallery-item").click()');
      await new Promise(r => setTimeout(r, 1200));
      await evalValue('document.querySelector(".lightbox-close").click()');
      await cdp('Page.navigate', { url: 'https://yng.sh/' });
      const gallery = await reported(({ did }) => did.some(([name, , photo, seconds]) => name === 'photo' && photo === '1' && seconds >= 1));
      assert.deepEqual([gallery.site, gallery.path, gallery.device, gallery.robot], ['yng', '/montana_gallery', 'computer', 'names itself a robot']);
      await pollValue('document.querySelectorAll("#work-container .resume-item").length', (count) => count > 0);
      await evalValue('document.getElementById("work").scrollIntoView({ behavior: "instant", block: "center" })');
      await new Promise(r => setTimeout(r, 1200));
      await cdp('Page.navigate', { url: 'about:blank' });
      const home = await reported(({ path, parts }) => path === '/' && parts.work > 1000);
      assert.notEqual(home.view, gallery.view);
      assert.equal(home.who, gallery.who);

      ws.close();
      console.log('verify: headless Chrome styled desktop+mobile smoke checks PASS (index, montana_gallery, music, one counted visit)');
    } finally {
      if (chrome.exitCode === null) {
        chrome.kill('SIGTERM');
        await new Promise((resolveExit) => {
          const timer = setTimeout(() => {
            try { chrome.kill('SIGKILL'); } catch {}
            resolveExit();
          }, 2000);
          chrome.once('exit', () => {
            clearTimeout(timer);
            resolveExit();
          });
        });
      }
      // Chrome can start its updater. That outlives it, holds the same pipes, and would keep this process waiting.
      chrome.stdout.destroy();
      chrome.stderr.destroy();
      await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  }
} finally {
  server.closeAllConnections?.();
  server.close();
}
JS
