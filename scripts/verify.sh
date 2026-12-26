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
import { createHash } from 'node:crypto';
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
  heads: new Map(),
  getError: null,
  etagSeq: 0,
  beforePut: null,
};

const { PutObjectCommand, S3Client } = await import('@aws-sdk/client-s3');

S3Client.prototype.send = async function mockSend(command) {
  const name = command?.constructor?.name || '';
  const input = command?.input || {};
  if (name === 'GetObjectCommand') {
    if (s3State.getError) {
      const injected = typeof s3State.getError === 'function' ? s3State.getError(input) : s3State.getError;
      if (injected) throw injected;
    }
    if (!s3State.objects.has(input.Key)) {
      const err = new Error('NoSuchKey');
      err.name = 'NoSuchKey';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }
    const entry = s3State.objects.get(input.Key);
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
      const current = s3State.objects.get(input.Key);
      if (!current || current.etag !== input.IfMatch) {
        const err = new Error('At least one of the pre-conditions you specified did not hold');
        err.name = 'PreconditionFailed';
        err.$metadata = { httpStatusCode: 412 };
        throw err;
      }
    }
    if (input.IfNoneMatch === '*' && s3State.objects.has(input.Key)) {
      const err = new Error('PreconditionFailed');
      err.name = 'PreconditionFailed';
      err.$metadata = { httpStatusCode: 412 };
      throw err;
    }
    s3State.etagSeq += 1;
    const body = String(input.Body ?? '');
    const etag = `"${createHash('sha256').update(body).update(`:${s3State.etagSeq}`).digest('hex').slice(0, 16)}"`;
    s3State.objects.set(input.Key, { body, etag });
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
    const prefix = String(input.Prefix || '');
    const Contents = [];
    for (const key of s3State.objects.keys()) {
      if (!prefix || key.startsWith(prefix)) {
        Contents.push({ Key: key, LastModified: new Date() });
      }
    }
    Contents.sort((a, b) => a.Key.localeCompare(b.Key));
    return { Contents, IsTruncated: false };
  }
  if (name === 'DeleteObjectsCommand') {
    const objects = input.Delete?.Objects || [];
    for (const obj of objects) {
      if (obj?.Key) s3State.objects.delete(obj.Key);
    }
    return { Deleted: objects };
  }
  throw new Error(`Unexpected S3 command in mock: ${name}`);
};

process.env.YNG_MUSIC_UPLOAD_KEY = 'test-upload-key';
process.env.YNG_MUSIC_FAVORITES_KEY = ''; // Not set, so it must not open anything to a request without a key.
process.env.YNG_MUSIC_VIEW_KEY = '2468'; // Made up. The real number never stands in this public repository.
process.env.YNG_ANALYTICS_KEY = 'test-analytics-key';

const { CATALOG_KEY, FAVORITES_KEY } = await import(pathToFileURL(join(rootDir, 'api/_music-shared.mjs')).href);
const catalogHandler = (await import(pathToFileURL(join(rootDir, 'api/music-catalog.mjs')).href)).default;
const libraryHandler = (await import(pathToFileURL(join(rootDir, 'api/music-library.mjs')).href)).default;
const favoritesHandler = (await import(pathToFileURL(join(rootDir, 'api/music-favorites.mjs')).href)).default;
const uploadHandler = (await import(pathToFileURL(join(rootDir, 'api/music-upload.mjs')).href)).default;
const analyticsIngestHandler = (await import(pathToFileURL(join(rootDir, 'api/analytics-ingest.mjs')).href)).default;
const analyticsDataHandler = (await import(pathToFileURL(join(rootDir, 'api/analytics-data.mjs')).href)).default;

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
const musicHtmlPath = resolve(srcDir, 'yng-music.html');

function resolveSrcOrPublic(urlPathname) {
  const clean = decodeURIComponent(urlPathname.split('?')[0]);
  const mapped = clean === '/'
    ? 'index.html'
    : clean === '/yng-music'
      ? 'yng-music.html'
      : clean === '/montana_gallery'
        ? 'montana_gallery.html'
        : clean === '/analytics'
          ? 'analytics.html'
          : clean.replace(/^\/+/, '');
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
  if (url.pathname === '/api/analytics-ingest') return analyticsIngestHandler(req, res);
  if (url.pathname === '/api/analytics-data') return analyticsDataHandler(req, res);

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
    assert.match(visitor.headers.get('cache-control'), /s-maxage=60\b.*stale-if-error=/);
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

  // Private analytics API contract checks
  {
    const sampleBatch = (sessionId) => ({
      kind: 'pageview',
      pvId: `pv-${sessionId}`,
      sessionId,
      visitorId: 'verify-vis-1',
      visitCount: 1,
      fpHash: 'fpverify01',
      sentAt: Date.now(),
      page: { path: '/', title: 'Luke Young', referrerHost: 'Direct', navType: 'navigate' },
      env: {
        vw: 1440,
        vh: 900,
        dpr: 2,
        gpuRenderer: 'Apple M3 Pro',
        webgl2: true,
        scheme: 'dark',
        langs: ['en-US'],
      },
      engagement: {
        wallMs: 14000,
        activeMs: 12000,
        maxScrollPct: 68,
        sections: { about: 5000, work: 7000 },
      },
      rum: {
        ttfb: 45,
        fcp: 210,
        lcp: 390,
        cls: 0.002,
        fluid: { active: true, paused: false, qualityTier: 'high', avgFps: 60 },
      },
      events: [
        { type: 'click', ts: Date.now() - 2000, tag: 'a', text: 'Music', href: '/yng-music', section: 'music', x: 0.42, y: 0.35, dy: 0.48 },
      ],
    });

    const ingestHeaders = {
      'Content-Type': 'application/json',
      'x-forwarded-for': '203.0.113.10',
      'x-vercel-ip-country': 'US',
      'x-vercel-ip-country-region': 'NY',
      'x-vercel-ip-city': 'New%20York',
      'x-vercel-ip-latitude': '40.7128',
      'x-vercel-ip-longitude': '-74.0060',
      'x-vercel-ip-as-number': '15169',
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'accept-language': 'en-US,en;q=0.9',
    };

    const badMethod = await fetch(`${baseUrl}/api/analytics-ingest`, { method: 'GET' });
    assert.equal(badMethod.status, 405);
    assert.equal(badMethod.headers.get('allow'), 'POST');

    const badJson = await fetch(`${baseUrl}/api/analytics-ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    const oversized = await fetch(`${baseUrl}/api/analytics-ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(70000) }),
    });
    assert.equal(oversized.status, 413);

    const ingestOk = await fetch(`${baseUrl}/api/analytics-ingest`, {
      method: 'POST',
      headers: ingestHeaders,
      body: JSON.stringify(sampleBatch('verify-sess-1')),
    });
    assert.equal(ingestOk.status, 204);
    assert.equal(ingestOk.headers.get('cache-control'), 'no-store');
    assert.match(ingestOk.headers.get('x-robots-tag') || '', /\bnoindex\b/i);

    for (const headers of [{}, { Authorization: 'Bearer wrong-key' }]) {
      const unauth = await fetch(`${baseUrl}/api/analytics-data`, { headers });
      assert.equal(unauth.status, 401);
      assert.equal(unauth.headers.get('cache-control'), 'no-store');
      assert.match(unauth.headers.get('x-robots-tag') || '', /\bnoindex\b/i);
    }

    // Missing header on Web Headers must never coerce to "null"
    const prevAnalyticsKey = process.env.YNG_ANALYTICS_KEY;
    process.env.YNG_ANALYTICS_KEY = 'null';
    const nullAuthRes = makeMemoryResponse();
    await analyticsDataHandler({
      method: 'GET',
      url: '/api/analytics-data?period=7d',
      headers: new Headers(),
    }, nullAuthRes);
    assert.equal(nullAuthRes.statusCode, 401);
    assert.equal(nullAuthRes.headers.get('cache-control'), 'no-store');
    assert.match(nullAuthRes.headers.get('x-robots-tag') || '', /\bnoindex\b/i);

    // Fallback to YNG_MUSIC_UPLOAD_KEY when YNG_ANALYTICS_KEY is unset
    delete process.env.YNG_ANALYTICS_KEY;
    const fallbackRes = await fetch(`${baseUrl}/api/analytics-data?period=7d`, {
      headers: { 'x-yng-analytics-key': 'test-upload-key' },
    });
    process.env.YNG_ANALYTICS_KEY = prevAnalyticsKey;
    assert.equal(fallbackRes.status, 200);

    // Authenticated overview (KPIs, geo, sessions)
    const overviewRes = await fetch(`${baseUrl}/api/analytics-data?period=7d&bots=all`, {
      headers: { Authorization: 'Bearer test-analytics-key' },
    });
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.headers.get('cache-control'), 'no-store');
    assert.match(overviewRes.headers.get('x-robots-tag') || '', /\bnoindex\b/i);
    const overview = await overviewRes.json();
    assert.ok(overview.kpis.sessions >= 1, `Expected >=1 analytics session, got ${JSON.stringify(overview.kpis)}`);
    assert.ok(overview.kpis.pageviews >= 1);
    assert.ok(overview.geo.clusters.some(c => c.country === 'US' && c.city === 'New York'));
    assert.ok(overview.sessions.some(s => s.sessionId === 'verify-sess-1'));

    // Session dossier
    const dossierRes = await fetch(`${baseUrl}/api/analytics-data?session=verify-sess-1`, {
      headers: { 'x-yng-analytics-key': 'test-analytics-key' },
    });
    assert.equal(dossierRes.status, 200);
    const dossier = await dossierRes.json();
    assert.equal(dossier.summary.sessionId, 'verify-sess-1');
    assert.equal(dossier.headers.ip, '203.0.113.10');
    assert.ok(Array.isArray(dossier.timeline) && dossier.timeline.length > 0);

    // Export JSON
    const exportRes = await fetch(`${baseUrl}/api/analytics-data?period=7d&format=export`, {
      headers: { Authorization: 'Bearer test-analytics-key' },
    });
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('content-disposition') || '', /attachment; filename="yng-analytics-7d-/);
    const exported = await exportRes.json();
    assert.ok(Array.isArray(exported.rawBatches) && exported.rawBatches.length >= 1);
    assert.ok(exported.summary.kpis.sessions >= 1);

    // Purge stored telemetry, verify cleared, then re-seed 1 batch for Chrome smoke test
    const purgeRes = await fetch(`${baseUrl}/api/analytics-data`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-analytics-key',
      },
      body: JSON.stringify({ action: 'purge', beforeDays: 0 }),
    });
    assert.equal(purgeRes.status, 200);
    const purged = await purgeRes.json();
    assert.equal(purged.ok, true);
    assert.ok(purged.deletedCount >= 1);

    const afterPurgeRes = await fetch(`${baseUrl}/api/analytics-data?period=all&fresh=1`, {
      headers: { Authorization: 'Bearer test-analytics-key' },
    });
    assert.equal(afterPurgeRes.status, 200);
    const afterPurge = await afterPurgeRes.json();
    assert.equal(afterPurge.kpis.sessions, 0);

    const reseed = await fetch(`${baseUrl}/api/analytics-ingest`, {
      method: 'POST',
      headers: ingestHeaders,
      body: JSON.stringify(sampleBatch('verify-sess-chrome')),
    });
    assert.equal(reseed.status, 204);
  }

  console.log('verify: API contract checks PASS (music + analytics)');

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
        '({ work: document.querySelectorAll("#work-container .resume-item").length, piano: document.querySelectorAll("#piano-grid .music-item").length, prod: document.querySelectorAll("#production-list .custom-audio-player").length, books: document.querySelectorAll("#books-grid .book-card").length, main: Boolean(document.querySelector("main#main")) })',
        (counts) => counts.work > 0 && counts.piano > 0 && counts.prod > 0 && counts.books > 0,
        (counts) => {
          assert.ok(counts.work > 0, `Expected work items, got ${JSON.stringify(counts)}`);
          assert.ok(counts.piano > 0, `Expected piano items, got ${JSON.stringify(counts)}`);
          assert.ok(counts.prod > 0, `Expected production players, got ${JSON.stringify(counts)}`);
          assert.ok(counts.books > 0, `Expected book cards, got ${JSON.stringify(counts)}`);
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

      // The songs page: the starred songs for everyone, and every song behind the word and the number
      await checkPage(
        '/yng-music',
        '({ songs: document.getElementById("songs")?.children.length, text: document.body.innerText, word: document.getElementById("key-word")?.tagName })',
        (state) => state.songs > 0,
        (state) => {
          assert.equal(state.songs, 3, `Expected the 3 starred songs in #songs, got ${JSON.stringify(state)}`);
          for (const title of ['Title gamma', 'Title beta', 'Title alpha']) assert.ok(state.text.includes(title), `Expected the name "${title}" on the page`);
          for (const title of ['Title delta', 'New song']) assert.ok(!state.text.includes(title), `"${title}" has no star and must not show`);
          assert.equal(state.word, 'BUTTON', 'Expected the word to be a button');
        },
        async () => {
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
          const refused = events.findIndex(({ params }) => params?.response?.status === 401);
          events.splice(refused, 1); // This one was wanted, any other is a fault.

          const view = await send(
            '2468',
            '({ songs: document.querySelectorAll(".owner-list li").length, publicSongs: getComputedStyle(document.getElementById("songs")).display })',
            (state) => state.songs > 0 && state.publicSongs === 'none',
          );
          assert.deepEqual(view, { songs: 5, publicSongs: 'none' }, "Expected all 5 songs in Luke's view, in place of the public ones");
        },
      );

      // Private analytics console: verify locked Auth Gate renders cleanly, then unlock against mock API
      await checkPage(
        '/analytics',
        '({ gateVisible: !document.getElementById("auth-gate")?.hidden, consoleHidden: Boolean(document.getElementById("console-shell")?.hidden), hasInput: Boolean(document.getElementById("auth-key-input")) })',
        (state) => state.gateVisible && state.consoleHidden && state.hasInput,
        (state) => {
          assert.ok(state.gateVisible && state.consoleHidden && state.hasInput, `Expected analytics auth gate, got ${JSON.stringify(state)}`);
        },
        async () => {
          await evalValue('(() => { const input = document.getElementById("auth-key-input"); input.value = "test-analytics-key"; document.getElementById("auth-form").requestSubmit(); })()');
          const unlocked = await pollValue(
            '({ gateHidden: Boolean(document.getElementById("auth-gate")?.hidden), consoleVisible: !document.getElementById("console-shell")?.hidden, kpis: document.querySelectorAll("#kpi-grid .kpi-card").length, sessions: document.querySelectorAll("#sessions-tbody tr").length })',
            (state) => state.gateHidden && state.consoleVisible && state.kpis > 0 && state.sessions > 0,
            5000,
          );
          assert.ok(
            unlocked?.gateHidden && unlocked?.consoleVisible && unlocked.kpis > 0 && unlocked.sessions > 0,
            `Expected analytics console to unlock with KPIs and sessions, got ${JSON.stringify(unlocked)}`,
          );
        },
      );

      ws.close();
      console.log('verify: headless Chrome styled desktop+mobile smoke checks PASS (index, montana_gallery, yng-music, analytics)');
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
