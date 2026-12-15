#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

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

// Register in-memory ESM hooks so api/_music-shared.mjs can run offline without
// @aws-sdk/s3-request-presigner installed or real AWS credentials/network.
const s3State = {
  objects: new Map(),
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@aws-sdk/s3-request-presigner') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export async function getSignedUrl(_client, cmd){ return "https://mock-s3.local/upload/" + encodeURIComponent(cmd?.input?.Key || "track"); }',
      };
    }
    return nextResolve(specifier, context);
  },
});

const { S3Client } = await import('@aws-sdk/client-s3');
const staticCatalog = JSON.parse(await readFile(join(rootDir, 'src/data/yng-music.json'), 'utf8'));

S3Client.prototype.send = async function mockSend(command) {
  const name = command?.constructor?.name || '';
  const input = command?.input || {};
  if (name === 'GetObjectCommand') {
    if (!s3State.objects.has(input.Key)) {
      const err = new Error('NoSuchKey');
      err.name = 'NoSuchKey';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }
    const text = s3State.objects.get(input.Key);
    return { Body: { transformToString: async () => text } };
  }
  if (name === 'PutObjectCommand') {
    s3State.objects.set(input.Key, String(input.Body || ''));
    return {};
  }
  if (name === 'HeadObjectCommand') {
    const meta = s3State.objects.get(`__head__:${input.Key}`);
    if (!meta) throw new Error('HeadObject missing');
    return meta;
  }
  if (name === 'ListObjectsV2Command') {
    return { Contents: [], IsTruncated: false };
  }
  throw new Error(`Unexpected S3 command in mock: ${name}`);
};

process.env.YNG_MUSIC_UPLOAD_KEY = 'test-upload-key';
process.env.YNG_MUSIC_FAVORITES_KEY = 'test-favorites-key';

const catalogHandler = (await import(pathToFileURL(join(rootDir, 'api/music-catalog.mjs')).href)).default;
const favoritesHandler = (await import(pathToFileURL(join(rootDir, 'api/music-favorites.mjs')).href)).default;
const uploadHandler = (await import(pathToFileURL(join(rootDir, 'api/music-upload.mjs')).href)).default;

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
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function resolveSrcOrPublic(urlPathname) {
  const clean = decodeURIComponent(urlPathname.split('?')[0]);
  const mapped = clean === '/'
    ? 'index.html'
    : clean === '/yng-music'
      ? 'yng-music.html'
      : clean.replace(/^\/+/, '');
  for (const base of [resolve(rootDir, 'src'), resolve(rootDir, 'public')]) {
    const candidate = resolve(base, mapped);
    if (candidate.startsWith(base + '/') && existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function transformSrcJs(sourceText) {
  return sourceText
    .replace(/^\s*import\s+['"][^'"]+\.css['"];?\s*$/gm, '/* css omitted in verify */')
    .replace(/import\s+(\w+)\s+from\s+(['"][^'"]+\.json['"]);/g, "import $1 from $2 with { type: 'json' };")
    .replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (url.pathname === '/api/music-catalog') return catalogHandler(req, res);
  if (url.pathname === '/api/music-favorites') return favoritesHandler(req, res);
  if (url.pathname === '/api/music-upload') return uploadHandler(req, res);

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

  const ext = extname(filePath).toLowerCase();
  if (ext === '.js' && filePath.startsWith(resolve(rootDir, 'src') + '/')) {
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
    const data = await res.json();
    assert.ok(Array.isArray(data.tracks) && data.tracks.length > 0, 'Catalog must contain tracks');
    assert.ok(data.tracks.every(t => !('sha256' in t) && !('s3Key' in t)), 'Public catalog must strip sha256 and s3Key');

    const methodNotAllowed = await fetch(`${baseUrl}/api/music-catalog`, { method: 'POST' });
    assert.equal(methodNotAllowed.status, 405);
    assert.equal(methodNotAllowed.headers.get('allow'), 'GET');
  }

  {
    const getEmpty = await fetch(`${baseUrl}/api/music-favorites`);
    assert.equal(getEmpty.status, 200);
    assert.deepEqual(await getEmpty.json(), { trackIds: [], updatedAt: '' });

    const unauth = await fetch(`${baseUrl}/api/music-favorites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackIds: [] }),
    });
    assert.equal(unauth.status, 401);

    const badJson = await fetch(`${baseUrl}/api/music-favorites`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-favorites-key',
      },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    const validId = String(staticCatalog.tracks[0].id);
    const saveRes = await fetch(`${baseUrl}/api/music-favorites`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-yng-upload-key': 'test-favorites-key',
      },
      body: JSON.stringify({ trackIds: [validId, 'non-existent-id'] }),
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.deepEqual(saved.trackIds, [validId]);

    // Verify Web Request-compatible Headers + .text() path directly
    const webRes = makeMemoryResponse();
    await favoritesHandler({
      method: 'POST',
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
      method: 'POST',
      headers: new Headers(),
      text: async () => JSON.stringify({ trackIds: [validId] }),
    }, nullCoercionRes);
    process.env.YNG_MUSIC_FAVORITES_KEY = prevKey;
    assert.equal(nullCoercionRes.statusCode, 401);

    // Pre-parsed array / Buffer bodies must be rejected with 400
    for (const invalidBody of [[validId], Buffer.from('{}')]) {
      const badBodyRes = makeMemoryResponse();
      await favoritesHandler({
        method: 'POST',
        headers: { 'x-yng-upload-key': 'test-favorites-key' },
        body: invalidBody,
      }, badBodyRes);
      assert.equal(badBodyRes.statusCode, 400);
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
    const signed = await signRes.json();
    assert.ok(signed.uploadUrl.startsWith('https://mock-s3.local/upload/'));
    assert.equal(signed.track.sha256, sha256);

    s3State.objects.set(`__head__:${signed.track.s3Key}`, {
      ContentLength: 1024,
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
    const completed = await completeRes.json();
    assert.ok(completed.catalog.tracks.some(t => t.sha256 === sha256));
  }

  console.log('verify: API contract checks PASS');

  // 2. Headless Chrome smoke verification against src/ + public/ + local API
  if (!chromeBin) {
    console.log('verify: Chrome binary not found; skipped headless DOM check');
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
            if (!request.url.startsWith(baseUrl)) {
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

      await cdp('Page.enable');
      await cdp('Runtime.enable');
      await cdp('Network.enable');
      await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

      async function checkPage(pathName, expr, isReady, validate, timeoutMs = 5000) {
        events.length = 0;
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

        let value;
        const pollStart = Date.now();
        while (Date.now() - pollStart < timeoutMs) {
          const evalRes = await cdp('Runtime.evaluate', {
            expression: expr,
            returnByValue: true,
          });
          value = evalRes?.result?.value;
          if (value && isReady(value)) break;
          await new Promise(r => setTimeout(r, 50));
        }
        validate(value);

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

      await checkPage(
        '/index.html',
        '({ work: document.querySelectorAll("#work-container .resume-item").length, piano: document.querySelectorAll("#piano-grid .music-item").length, prod: document.querySelectorAll("#production-list .custom-audio-player").length, books: document.querySelectorAll("#books-grid .book-card").length })',
        (counts) => counts.work > 0 && counts.piano > 0 && counts.prod > 0 && counts.books > 0,
        (counts) => {
          assert.ok(counts.work > 0, `Expected work items, got ${JSON.stringify(counts)}`);
          assert.ok(counts.piano > 0, `Expected piano items, got ${JSON.stringify(counts)}`);
          assert.ok(counts.prod > 0, `Expected production players, got ${JSON.stringify(counts)}`);
          assert.ok(counts.books > 0, `Expected book cards, got ${JSON.stringify(counts)}`);
        },
      );

      await checkPage(
        '/montana_gallery.html',
        '({ gallery: document.querySelectorAll("#gallery .gallery-item").length })',
        (counts) => counts.gallery === 18,
        (counts) => {
          assert.equal(counts.gallery, 18, `Expected 18 Montana gallery items, got ${JSON.stringify(counts)}`);
        },
      );

      await checkPage(
        '/yng-music',
        '({ rows: document.querySelectorAll("#music-list .music-archive-track").length, summary: document.getElementById("music-summary")?.textContent || "" })',
        (state) => state.rows > 0 && /exported tracks/.test(state.summary),
        (state) => {
          assert.ok(state.rows > 0, `Expected YNG Music track rows, got ${JSON.stringify(state)}`);
          assert.match(state.summary, /exported tracks/);
        },
      );

      ws.close();
      console.log('verify: headless Chrome src/ DOM/console/network smoke checks PASS (index, montana, yng-music)');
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
  server.close();
}
JS
