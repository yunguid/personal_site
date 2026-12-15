#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SDLC_CHECK="/Users/luke/atlas/projects/.agents/skills/reinvent-sdlc/scripts/check-sdlc.sh"
if [ -x "$SDLC_CHECK" ]; then
  "$SDLC_CHECK" --strict "$ROOT_DIR"
else
  echo "Warning: $SDLC_CHECK not found; skipping global SDLC check" >&2
fi

echo "==> Checking JS/MJS syntax"
while IFS= read -r -d '' file; do
  node --check "$file"
done < <(find api src tools js -type f \( -name '*.js' -o -name '*.mjs' \) -print0 | sort -z)
node --check vite.config.js
node --check sw.js
node --check public/sw.js

echo "==> Checking JSON/manifest files and static asset references"
node --input-type=module - "$ROOT_DIR" <<'JS'
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootDir = process.argv[2];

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
  if (!ref || ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('//') || ref.startsWith('mailto:') || ref.startsWith('#') || ref === '/yng-music') {
    return;
  }
  const clean = decodeURIComponent(ref.split('?')[0].split('#')[0]).replace(/^\/+/, '');
  const found = baseDirs.some(dir => existsSync(resolve(rootDir, dir, clean)));
  assert.ok(found, `${context}: missing referenced asset ${ref}`);
}

const htmlSpecs = [
  { file: 'src/index.html', baseDirs: ['src', 'public'] },
  { file: 'src/montana_gallery.html', baseDirs: ['src', 'public'] },
  { file: 'src/yng-music.html', baseDirs: ['src', 'public'] },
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

// Verify external target="_blank" links in src/ specify rel="noopener noreferrer"
for (const file of ['src/index.html', 'src/montana_gallery.html', 'src/yng-music.html', 'src/js/sections/WorkSection.js']) {
  const text = readFileSync(join(rootDir, file), 'utf8');
  for (const match of text.matchAll(/<a\b[^>]*target=["']_blank["'][^>]*>/g)) {
    assert.match(match[0], /rel=["'][^"']*noopener[^"']*["']/, `${file}: target="_blank" link missing rel="noopener": ${match[0]}`);
  }
}

// Verify every Montana gallery entry has 320/400/640 WebP thumbnails
const montanaJs = readFileSync(join(rootDir, 'src/montana.js'), 'utf8');
const listMatch = montanaJs.match(/const imageNames = \[([\s\S]*?)\];/);
assert.ok(listMatch, 'src/montana.js: imageNames array not found');
for (const match of listMatch[1].matchAll(/'([^']+)'/g)) {
  const webp = match[1].replace(/\.jpe?g$/i, '.webp');
  for (const size of ['320', '400', '640']) {
    const thumbPath = join(rootDir, 'public/assets/img/montana_thumbnails', size, webp);
    assert.ok(existsSync(thumbPath), `Missing Montana thumbnail: public/assets/img/montana_thumbnails/${size}/${webp}`);
  }
}

// Verify fallback music artwork PNGs exist
const musicJs = readFileSync(join(rootDir, 'src/yng-music-page.js'), 'utf8');
const artMatch = musicJs.match(/const FALLBACK_TRACK_ARTWORK_URLS = \[([\s\S]*?)\];/);
assert.ok(artMatch, 'src/yng-music-page.js: FALLBACK_TRACK_ARTWORK_URLS not found');
for (const match of artMatch[1].matchAll(/'([^']+)'/g)) {
  checkLocalRef(match[1], ['public'], 'src/yng-music-page.js');
}
JS

echo "==> Running cold-start verification"
"$ROOT_DIR/scripts/verify.sh"
echo "ALL CHECKS PASSED"
