#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SDLC_CHECK="${SDLC_CHECK:-}"
if [ -z "$SDLC_CHECK" ]; then
  for candidate in \
    "/Users/luke/atlas/projects/.agents/skills/reinvent-sdlc/scripts/check-sdlc.sh" \
    "$HOME/.agents/skills/reinvent-sdlc/scripts/check-sdlc.sh"; do
    if [ -x "$candidate" ]; then
      SDLC_CHECK="$candidate"
      break
    fi
  done
fi

if [ -n "$SDLC_CHECK" ] && [ -x "$SDLC_CHECK" ]; then
  "$SDLC_CHECK" --strict "$ROOT_DIR"
else
  echo "Warning: check-sdlc.sh not found; skipping global SDLC check" >&2
fi

echo "==> Checking shell and JS/MJS syntax"
bash -n scripts/check.sh
bash -n scripts/verify.sh
while IFS= read -r -d '' file; do
  node --check "$file"
done < <(find api src tools js -type f \( -name '*.js' -o -name '*.mjs' \) -print0 | sort -z)
node --check vite.config.js
node --check sw.js
node --check public/sw.js

echo "==> Checking JSON/manifest files, CSS/shader imports, and static asset references"
node --input-type=module - "$ROOT_DIR" <<'JS'
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const rootDir = process.argv[2];

function walkFiles(dir, predicate) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, predicate));
    } else if (entry.isFile() && predicate(fullPath)) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

const jsonPaths = [
  'package.json',
  'vercel.json',
  'public/images.json',
  'public/manifest.webmanifest',
  ...readdirSync(join(rootDir, 'src/data'))
    .filter(name => name.endsWith('.json'))
    .map(name => `src/data/${name}`),
];

for (const rel of jsonPaths) {
  JSON.parse(readFileSync(join(rootDir, rel), 'utf8'));
}

function checkLocalRef(ref, baseDirs, context) {
  if (!ref || ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('//') || ref.startsWith('mailto:') || ref.startsWith('#')) {
    return;
  }
  if (ref === '/yng-music') {
    assert.ok(existsSync(join(rootDir, 'src/yng-music.html')), `${context}: missing src/yng-music.html for /yng-music`);
    return;
  }
  const clean = decodeURIComponent(ref.split('?')[0].split('#')[0]).replace(/^\/+/, '');
  if (!clean) return;
  const candidates = clean.includes('.') ? [clean] : [clean, `${clean}.html`];
  const found = candidates.some(target =>
    baseDirs.some(dir => existsSync(resolve(rootDir, dir, target))),
  );
  assert.ok(found, `${context}: missing referenced asset ${ref}`);
}

// Verify all manifest icon paths exist under public/
const manifest = JSON.parse(readFileSync(join(rootDir, 'public/manifest.webmanifest'), 'utf8'));
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'public/manifest.webmanifest: icons array must be non-empty');
for (const icon of manifest.icons) {
  assert.ok(typeof icon?.src === 'string' && icon.src.length > 0, 'public/manifest.webmanifest: icon entry missing src');
  checkLocalRef(icon.src, ['public'], 'public/manifest.webmanifest');
}

const htmlSpecs = [
  { file: 'src/index.html', baseDirs: ['src', 'public'] },
  { file: 'src/montana_gallery.html', baseDirs: ['src', 'public'] },
  { file: 'src/yng-music.html', baseDirs: ['src', 'public'] },
  { file: 'src/analytics.html', baseDirs: ['src', 'public'] },
  { file: 'index.html', baseDirs: ['.', 'public'] },
  { file: 'montana_gallery.html', baseDirs: ['.', 'public'] },
];

for (const { file, baseDirs } of htmlSpecs) {
  const html = readFileSync(join(rootDir, file), 'utf8');
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    checkLocalRef(match[1], baseDirs, file);
  }
  for (const match of html.matchAll(/imagesrcset=["']([^"']+)["']/g)) {
    for (const candidate of match[1].split(',')) {
      const url = candidate.trim().split(/\s+/)[0];
      checkLocalRef(url, baseDirs, `${file} imagesrcset`);
    }
  }
}

// Scan all src/**/*.{html,js} for target="_blank" markup and imperative assignments missing noopener
const srcHtmlAndJs = walkFiles(
  join(rootDir, 'src'),
  file => file.endsWith('.html') || file.endsWith('.js'),
);

for (const fullPath of srcHtmlAndJs) {
  const relFile = relative(rootDir, fullPath);
  const text = readFileSync(fullPath, 'utf8');
  const lines = text.split('\n');

  for (const match of text.matchAll(/<a\b[^>]*\btarget\s*=\s*["']_blank["'][^>]*>/gi)) {
    assert.match(
      match[0],
      /\brel\s*=\s*["'][^"']*\bnoopener\b[^"']*["']/i,
      `${relFile}: target="_blank" link missing rel="noopener": ${match[0]}`,
    );
  }

  const imperativePatterns = [
    /(\b[\w$]+)\s*\.\s*target\s*=\s*['"]_blank['"]/g,
    /(\b[\w$]+)\s*\.\s*setAttribute\(\s*['"]target['"]\s*,\s*['"]_blank['"]\s*\)/g,
  ];
  for (const pattern of imperativePatterns) {
    for (const match of text.matchAll(pattern)) {
      const ident = match[1];
      const lineIdx = text.slice(0, match.index).split('\n').length - 1;
      const windowText = lines.slice(Math.max(0, lineIdx - 10), Math.min(lines.length, lineIdx + 11)).join('\n');
      const escapedIdent = ident.replace(/\$/g, '\\$');
      const relCheck = new RegExp(
        `\\b${escapedIdent}\\s*\\.\\s*(?:rel\\s*=\\s*['"\`][^'"\`]*\\bnoopener\\b|setAttribute\\(\\s*['"]rel['"]\\s*,\\s*['"\`][^'"\`]*\\bnoopener\\b)`,
        'i',
      );
      assert.match(
        windowText,
        relCheck,
        `${relFile}:${lineIdx + 1}: ${ident}.target = '_blank' missing rel="noopener"`,
      );
    }
  }
}

// Validate all CSS @import paths in src/styles/**/*.css resolve on disk
const cssFiles = walkFiles(join(rootDir, 'src/styles'), file => file.endsWith('.css'));
assert.ok(cssFiles.length > 0, 'src/styles: no CSS files found');
for (const cssPath of cssFiles) {
  const relFile = relative(rootDir, cssPath);
  const css = readFileSync(cssPath, 'utf8');
  for (const match of css.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]\s*\)?/g)) {
    const ref = match[1].trim();
    if (!ref || ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('//')) {
      continue;
    }
    const clean = ref.split('?')[0].split('#')[0];
    const resolved = clean.startsWith('/')
      ? resolve(rootDir, 'src', clean.replace(/^\/+/, ''))
      : resolve(dirname(cssPath), clean);
    assert.ok(existsSync(resolved), `${relFile}: missing CSS @import target ${ref}`);
  }
}

// Validate all src/shaders/* files referenced in src/js/webgl/FluidSimulation.js exist
const fluidSimPath = join(rootDir, 'src/js/webgl/FluidSimulation.js');
const fluidSimJs = readFileSync(fluidSimPath, 'utf8');
const shaderImports = [...fluidSimJs.matchAll(/from\s+['"]([^'"]*shaders\/[^'"?]+)(?:\?raw)?['"]/g)];
assert.ok(shaderImports.length > 0, 'src/js/webgl/FluidSimulation.js: no shader imports found');
for (const match of shaderImports) {
  const shaderPath = resolve(dirname(fluidSimPath), match[1]);
  assert.ok(existsSync(shaderPath), `src/js/webgl/FluidSimulation.js: missing shader ${match[1]}`);
}

// Verify vercel.json enforces X-Robots-Tag noindex and Cache-Control no-store on analytics routes
const vercelConfig = JSON.parse(readFileSync(join(rootDir, 'vercel.json'), 'utf8'));
assert.ok(Array.isArray(vercelConfig.headers), 'vercel.json: headers array required');
for (const expectedPrefix of ['/analytics', '/api/analytics-']) {
  const rule = vercelConfig.headers.find(h => typeof h.source === 'string' && h.source.startsWith(expectedPrefix));
  assert.ok(rule, `vercel.json: missing header rule for ${expectedPrefix}*`);
  const headers = rule.headers || [];
  const robotsHeader = headers.find(h => String(h.key || '').toLowerCase() === 'x-robots-tag');
  assert.ok(robotsHeader && /\bnoindex\b/i.test(robotsHeader.value || ''), `vercel.json: ${expectedPrefix}* missing X-Robots-Tag noindex header`);
  const cacheHeader = headers.find(h => String(h.key || '').toLowerCase() === 'cache-control');
  assert.ok(cacheHeader && /\bno-store\b/i.test(cacheHeader.value || ''), `vercel.json: ${expectedPrefix}* missing Cache-Control no-store header`);
}

// Verify public/images.json entries exist in public/
const imagesManifest = JSON.parse(readFileSync(join(rootDir, 'public/images.json'), 'utf8'));
assert.ok(Array.isArray(imagesManifest) && imagesManifest.length > 0, 'public/images.json must be a non-empty array');
for (const entry of imagesManifest) {
  checkLocalRef(entry, ['public'], 'public/images.json');
}

// Verify every Montana gallery entry has 320/400/640 WebP thumbnails and full-size WebP
const montanaJs = readFileSync(join(rootDir, 'src/montana.js'), 'utf8');
const listMatch = montanaJs.match(/const imageNames = \[([\s\S]*?)\];/);
assert.ok(listMatch, 'src/montana.js: imageNames array not found');
for (const match of listMatch[1].matchAll(/['"]([^'"]+)['"]/g)) {
  const webp = match[1].replace(/\.jpe?g$/i, '.webp');
  for (const size of ['320', '400', '640']) {
    const thumbPath = join(rootDir, 'public/assets/img/montana_thumbnails', size, webp);
    assert.ok(existsSync(thumbPath), `Missing Montana thumbnail: public/assets/img/montana_thumbnails/${size}/${webp}`);
  }
  const fullPath = join(rootDir, 'public/assets/img/montana_full', webp);
  assert.ok(existsSync(fullPath), `Missing Montana full WebP: public/assets/img/montana_full/${webp}`);
}

// Verify fallback music artwork WebPs exist (never multi-MB PNGs)
const musicJs = readFileSync(join(rootDir, 'src/yng-music-page.js'), 'utf8');
const artMatch = musicJs.match(/const FALLBACK_TRACK_ARTWORK_URLS = \[([\s\S]*?)\];/);
assert.ok(artMatch, 'src/yng-music-page.js: FALLBACK_TRACK_ARTWORK_URLS not found');
const artUrls = [...artMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1]);
assert.ok(artUrls.length > 0, 'src/yng-music-page.js: FALLBACK_TRACK_ARTWORK_URLS must not be empty');
for (const url of artUrls) {
  assert.match(url, /\.webp(?:[?#]|$)/i, `src/yng-music-page.js: fallback artwork must be .webp, got ${url}`);
  checkLocalRef(url, ['public'], 'src/yng-music-page.js');
}
JS

echo "==> Running cold-start verification"
"$ROOT_DIR/scripts/verify.sh"
echo "ALL CHECKS PASSED"
