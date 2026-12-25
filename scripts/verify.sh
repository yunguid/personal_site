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
  listObjectsCalls: 0,
};

const { PutObjectCommand, S3Client } = await import('@aws-sdk/client-s3');
const staticCatalog = JSON.parse(await readFile(join(rootDir, 'src/data/yng-music.json'), 'utf8'));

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
    s3State.listObjectsCalls += 1;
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
process.env.YNG_MUSIC_FAVORITES_KEY = 'test-favorites-key';
process.env.YNG_ANALYTICS_KEY = 'test-analytics-key';

const { CATALOG_KEY, FAVORITES_KEY } = await import(pathToFileURL(join(rootDir, 'api/_music-shared.mjs')).href);
const catalogHandler = (await import(pathToFileURL(join(rootDir, 'api/music-catalog.mjs')).href)).default;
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

function transformSrcJs(sourceText) {
  return sourceText
    .replace(/^\s*import\s+['"][^'"]+\.css['"];?\s*$/gm, '/* css omitted in verify */')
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
  if (url.pathname === '/api/music-favorites') return favoritesHandler(req, res);
  if (url.pathname === '/api/music-upload') return uploadHandler(req, res);
  if (url.pathname === '/api/analytics-ingest') return analyticsIngestHandler(req, res);
  if (url.pathname === '/api/analytics-data') return analyticsDataHandler(req, res);

  const filePath = resolveSrcOrPublic(url.pathname);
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
  {
    const res = await fetch(`${baseUrl}/api/music-catalog`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /s-maxage=60/);
    assert.match(res.headers.get('x-robots-tag') || '', /noindex\s*,\s*nofollow/i);
    const etag = res.headers.get('etag');
    assert.ok(etag, 'GET /api/music-catalog must return ETag');
    const data = await res.json();
    assert.ok(Array.isArray(data.tracks) && data.tracks.length > 0, 'Catalog must contain tracks');
    assert.ok(data.tracks.every(t => !('sha256' in t) && !('s3Key' in t)), 'Public catalog must strip sha256 and s3Key');
    assert.equal(s3State.listObjectsCalls, 0, 'Static catalog fallback must not scan S3 bucket');

    const headRes = await fetch(`${baseUrl}/api/music-catalog`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), '', 'HEAD /api/music-catalog must return empty body');
    assert.equal(headRes.headers.get('etag'), etag, 'HEAD /api/music-catalog must match GET ETag');
    assert.match(headRes.headers.get('x-robots-tag') || '', /noindex\s*,\s*nofollow/i);

    const notModifiedRes = await fetch(`${baseUrl}/api/music-catalog`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(notModifiedRes.status, 304, 'Matching If-None-Match must return 304');
    assert.equal(await notModifiedRes.text(), '', '304 response must have empty body');

    const methodNotAllowed = await fetch(`${baseUrl}/api/music-catalog`, { method: 'POST' });
    assert.equal(methodNotAllowed.status, 405);
    assert.equal(methodNotAllowed.headers.get('allow'), 'GET, HEAD');
  }

  {
    const optFav = await fetch(`${baseUrl}/api/music-favorites`, { method: 'OPTIONS' });
    assert.equal(optFav.status, 204);
    const favAllow = optFav.headers.get('allow') || '';
    assert.match(favAllow, /\bGET\b/);
    assert.match(favAllow, /\bPUT\b/);
    assert.match(favAllow, /\bOPTIONS\b/);
    assert.match(optFav.headers.get('x-robots-tag') || '', /noindex\s*,\s*nofollow/i);

    const getEmpty = await fetch(`${baseUrl}/api/music-favorites`);
    assert.equal(getEmpty.status, 200);
    assert.match(getEmpty.headers.get('x-robots-tag') || '', /noindex\s*,\s*nofollow/i);
    assert.deepEqual(await getEmpty.json(), { trackIds: [], updatedAt: '' });

    const favWriteMethod = /\bPOST\b/.test(favAllow) ? 'POST' : 'PUT';

    const unauth = await fetch(`${baseUrl}/api/music-favorites`, {
      method: favWriteMethod,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackIds: [] }),
    });
    assert.equal(unauth.status, 401);

    const badJson = await fetch(`${baseUrl}/api/music-favorites`, {
      method: favWriteMethod,
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-favorites-key',
      },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    const oversizedFavRes = await fetch(`${baseUrl}/api/music-favorites`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-favorites-key',
      },
      body: `{"trackIds":["${'x'.repeat(1024 * 1024 + 128)}"]}`,
    });
    assert.equal(oversizedFavRes.status, 413, 'Oversized favorites JSON body must return 413');

    const validId = String(staticCatalog.tracks[0].id);
    const saveRes = await fetch(`${baseUrl}/api/music-favorites`, {
      method: favWriteMethod,
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-favorites-key',
      },
      body: JSON.stringify({ trackIds: [validId, 'non-existent-id'] }),
    });
    assert.equal(saveRes.status, 200);
    assert.match(saveRes.headers.get('x-robots-tag') || '', /noindex\s*,\s*nofollow/i);
    const saved = await saveRes.json();
    assert.deepEqual(saved.trackIds, [validId]);

    if (favWriteMethod !== 'PUT') {
      const putRes = await fetch(`${baseUrl}/api/music-favorites`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-yng-upload-key': 'test-favorites-key',
        },
        body: JSON.stringify({ trackIds: [validId] }),
      });
      assert.equal(putRes.status, 200);
      assert.deepEqual((await putRes.json()).trackIds, [validId]);
    }

    // Verify S3 mock enforces IfMatch -> 412 PreconditionFailed
    const mockClient = new S3Client({});
    await assert.rejects(
      mockClient.send(new PutObjectCommand({
        Key: FAVORITES_KEY,
        Body: '{}',
        IfMatch: '"mismatched-etag"',
      })),
      (err) => err?.name === 'PreconditionFailed' && err?.$metadata?.httpStatusCode === 412,
    );

    // Verify Web Request-compatible Headers + .text() path directly
    const webRes = makeMemoryResponse();
    await favoritesHandler({
      method: favWriteMethod,
      headers: new Headers({ 'x-yng-upload-key': 'test-favorites-key' }),
      text: async () => JSON.stringify({ trackIds: [validId] }),
    }, webRes);
    assert.equal(webRes.statusCode, 200);
    assert.deepEqual(JSON.parse(webRes.body).trackIds, [validId]);

    // Missing header on Web Headers must never coerce to "null"
    const prevKey = process.env.YNG_MUSIC_FAVORITES_KEY;
    process.env.YNG_MUSIC_FAVORITES_KEY = 'null';
    const nullCoercionRes = makeMemoryResponse();
    await favoritesHandler({
      method: favWriteMethod,
      headers: new Headers(),
      text: async () => JSON.stringify({ trackIds: [validId] }),
    }, nullCoercionRes);
    process.env.YNG_MUSIC_FAVORITES_KEY = prevKey;
    assert.equal(nullCoercionRes.statusCode, 401);

    // Pre-parsed array / Buffer bodies must be rejected with 400
    for (const invalidBody of [[validId], Buffer.from('{}')]) {
      const badBodyRes = makeMemoryResponse();
      await favoritesHandler({
        method: favWriteMethod,
        headers: { 'x-yng-upload-key': 'test-favorites-key' },
        body: invalidBody,
      }, badBodyRes);
      assert.equal(badBodyRes.statusCode, 400);
    }

    // Pre-parsed oversized object body must be rejected with 413
    const oversizedObjRes = makeMemoryResponse();
    await favoritesHandler({
      method: 'PUT',
      headers: { 'x-yng-upload-key': 'test-favorites-key' },
      body: { trackIds: ['x'.repeat(1024 * 1024 + 128)] },
    }, oversizedObjRes);
    assert.equal(oversizedObjRes.statusCode, 413);

    // Transient S3 503 during PUT /api/music-favorites must fail closed without overwriting S3 or leaking internals
    const favBefore503 = s3State.objects.get(FAVORITES_KEY)?.body;
    assert.ok(favBefore503, 'Expected favorites object in mock S3 before 503 check');
    const secretFavErr = 'INTERNAL_S3_FAVORITES_503_DO_NOT_LEAK';
    s3State.getError = Object.assign(new Error(secretFavErr), {
      name: 'ServiceUnavailable',
      $metadata: { httpStatusCode: 503 },
    });
    try {
      const failFavRes = await fetch(`${baseUrl}/api/music-favorites`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-yng-upload-key': 'test-favorites-key',
        },
        body: JSON.stringify({ trackIds: [] }),
      });
      assert.ok(failFavRes.status >= 500, `Expected >=500 on transient S3 503, got ${failFavRes.status}`);
      const failFavBody = await failFavRes.text();
      assert.ok(!failFavBody.includes(secretFavErr), `500 response leaked internal error text: ${failFavBody}`);
      assert.equal(
        s3State.objects.get(FAVORITES_KEY)?.body,
        favBefore503,
        'PUT /api/music-favorites must not overwrite S3 state on transient S3 503',
      );
    } finally {
      s3State.getError = null;
    }
  }

  {
    const optRes = await fetch(`${baseUrl}/api/music-upload`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('allow'), 'POST, OPTIONS');

    const badExt = await fetch(`${baseUrl}/api/music-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-upload-key',
      },
      body: JSON.stringify({
        action: 'sign',
        fileName: 'malware.exe',
        contentType: 'application/octet-stream',
        sizeBytes: 1234,
        sha256: 'a'.repeat(64),
      }),
    });
    assert.equal(badExt.status, 400);

    for (const bareName of ['mp3', 'wav']) {
      const bareRes = await fetch(`${baseUrl}/api/music-upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-yng-upload-key': 'test-upload-key',
        },
        body: JSON.stringify({
          action: 'sign',
          fileName: bareName,
          contentType: 'audio/mpeg',
          sizeBytes: 1234,
          sha256: 'a'.repeat(64),
        }),
      });
      assert.equal(bareRes.status, 400, `Bare filename "${bareName}" without dot must be rejected with 400`);
    }

    for (const badDuration of [-5, 'not-a-number']) {
      const badDurRes = await fetch(`${baseUrl}/api/music-upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-yng-upload-key': 'test-upload-key',
        },
        body: JSON.stringify({
          action: 'sign',
          fileName: 'valid.mp3',
          contentType: 'audio/mpeg',
          sizeBytes: 1234,
          sha256: 'a'.repeat(64),
          durationSeconds: badDuration,
        }),
      });
      assert.equal(badDurRes.status, 400);
    }

    const oversizedUploadRes = await fetch(`${baseUrl}/api/music-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-upload-key',
      },
      body: JSON.stringify({
        action: 'sign',
        fileName: 'valid.mp3',
        title: 't'.repeat(1024 * 1024 + 128),
        contentType: 'audio/mpeg',
        sizeBytes: 1234,
        sha256: 'a'.repeat(64),
      }),
    });
    assert.equal(oversizedUploadRes.status, 413, 'Oversized upload JSON body must return 413');

    const sha256 = createHash('sha256').update('mock-mp3-bytes').digest('hex');
    const signPayload = {
      action: 'sign',
      fileName: 'Verify Track.mp3',
      contentType: 'audio/mpeg',
      sizeBytes: 1024,
      sha256,
      durationSeconds: 42,
    };
    const signRes = await fetch(`${baseUrl}/api/music-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-upload-key',
      },
      body: JSON.stringify(signPayload),
    });
    assert.equal(signRes.status, 200);
    assert.match(signRes.headers.get('x-robots-tag') || '', /noindex\s*,\s*nofollow/i);
    const signed = await signRes.json();
    assert.ok(signed.uploadUrl.startsWith('https://mock-s3.local/upload/'));
    assert.equal(signed.track.sha256, sha256);

    s3State.heads.set(signed.track.s3Key, {
      ContentLength: 1024,
      ContentType: 'audio/mpeg',
      Metadata: { sha256 },
    });

    const completeRes = await fetch(`${baseUrl}/api/music-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-upload-key',
      },
      body: JSON.stringify({ ...signPayload, action: 'complete' }),
    });
    assert.equal(completeRes.status, 200);
    assert.match(completeRes.headers.get('x-robots-tag') || '', /noindex\s*,\s*nofollow/i);
    const completed = await completeRes.json();
    assert.ok(
      completed.catalog.tracks.some(t => t.id === signed.track.id),
      'Completed catalog must contain uploaded track',
    );
    assert.ok(
      completed.catalog.tracks.every(t => !('sha256' in t) && !('s3Key' in t)),
      'Upload complete catalog must strip sha256 and s3Key',
    );

    // Transient S3 503 during upload complete must fail closed without clobbering S3 or leaking internals
    const catalogBefore503 = s3State.objects.get(CATALOG_KEY)?.body;
    assert.ok(catalogBefore503, 'Expected catalog object in mock S3 before 503 check');
    const secretUploadErr = 'INTERNAL_S3_UPLOAD_503_DO_NOT_LEAK';
    s3State.getError = Object.assign(new Error(secretUploadErr), {
      name: 'ServiceUnavailable',
      $metadata: { httpStatusCode: 503 },
    });
    try {
      const failUploadRes = await fetch(`${baseUrl}/api/music-upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-yng-upload-key': 'test-upload-key',
        },
        body: JSON.stringify({ ...signPayload, action: 'complete' }),
      });
      assert.ok(failUploadRes.status >= 500, `Expected >=500 on transient S3 503, got ${failUploadRes.status}`);
      const failUploadBody = await failUploadRes.text();
      assert.ok(!failUploadBody.includes(secretUploadErr), `500 response leaked internal error text: ${failUploadBody}`);
      assert.equal(
        s3State.objects.get(CATALOG_KEY)?.body,
        catalogBefore503,
        'Upload complete must not overwrite S3 catalog on transient S3 503',
      );
    } finally {
      s3State.getError = null;
    }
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

      const searchTrack = staticCatalog.tracks.find((track) => {
        const title = String(track?.title || '').trim();
        if (title.length < 6) return false;
        const lower = title.toLowerCase();
        const matches = staticCatalog.tracks.filter(t => String(t?.title || '').toLowerCase().includes(lower)).length;
        return matches >= 1 && matches < staticCatalog.tracks.length;
      }) || staticCatalog.tracks[0];
      const searchQuery = String(searchTrack.title || '').trim();

      await checkPage(
        '/yng-music',
        '({ rows: document.querySelectorAll("#music-list .music-archive-track").length, summary: document.getElementById("music-summary")?.textContent || "" })',
        (state) => state.rows > 0 && /exported tracks/.test(state.summary),
        (state) => {
          assert.ok(state.rows > 0, `Expected YNG Music track rows, got ${JSON.stringify(state)}`);
          assert.match(state.summary, /exported tracks/);
        },
        async () => {
          const a11y = await evalValue(`({
            nestedButtons: document.querySelectorAll(
              '.music-archive-track button button, .music-archive-track [role="button"] button, .music-archive-track button [role="button"], .music-archive-track [role="button"] [role="button"]'
            ).length,
            playButtons: document.querySelectorAll('.music-archive-track .music-track-play').length,
            favButtons: document.querySelectorAll('.music-archive-track .music-track-favorite').length,
            listHasAriaLive: Boolean(document.getElementById('music-list')?.hasAttribute('aria-live')),
            initialCount: document.getElementById('music-count')?.textContent?.trim() || '',
          })`);
          assert.equal(a11y.nestedButtons, 0, `Found nested interactive buttons inside .music-archive-track: ${JSON.stringify(a11y)}`);
          assert.ok(a11y.playButtons > 0, `Expected .music-track-play buttons, got ${JSON.stringify(a11y)}`);
          assert.ok(a11y.favButtons > 0, `Expected .music-track-favorite sibling buttons, got ${JSON.stringify(a11y)}`);
          assert.equal(a11y.listHasAriaLive, false, '#music-list must not have aria-live');

          await evalValue(`(() => {
            const input = document.getElementById('music-search');
            input.value = ${JSON.stringify(searchQuery)};
            input.dispatchEvent(new Event('input', { bubbles: true }));
          })()`);
          const filtered = await pollValue(
            `({
              countText: document.getElementById('music-count')?.textContent?.trim() || '',
              rows: document.querySelectorAll('#music-list .music-archive-track').length,
            })`,
            (state) => state.countText !== a11y.initialCount && / of | \/ /.test(state.countText) && state.rows > 0,
            3000,
          );
          assert.ok(
            / of | \/ /.test(filtered.countText) && filtered.rows > 0,
            `Expected search "${searchQuery}" to filter tracks, got ${JSON.stringify(filtered)} (initial: "${a11y.initialCount}")`,
          );

          await evalValue(`(() => {
            const input = document.getElementById('music-search');
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
          })()`);
          await pollValue(
            'document.getElementById("music-count")?.textContent?.trim() || ""',
            (text) => text === a11y.initialCount,
            3000,
          );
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
      await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  }
} finally {
  server.closeAllConnections?.();
  server.close();
}
JS
