# SDLC Audit: `personal-website` (`yng.sh`)

Audit date: 2026-12-15  
Audited revision: `origin/main` (`501f12e`, ahead of stale local `main` `1427701` by 12 commits)

## 1. Shape the Codebase Agents Inherit (Codebase as Memory)

### Suppression & Anti-Pattern Inventory
- **Source suppressions**: `0` matches across 74 scanned source files (`check-sdlc.sh` scan of `api/`, `src/`, `tools/`, `js/`, `_archive/`, `leetcode/`, root HTML/JS) for `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `# noqa`, `# type: ignore`, `#[allow(...)]`, `//nolint`, and `swiftlint:disable`.
- **Tracked `node_modules/` trap (`6,562` files in `HEAD`)**: Commit `e2fa4c4` ("installed aws") committed `node_modules/` before `node_modules/` was added to `.gitignore`. Later, `080303c` added `@aws-sdk/s3-request-presigner` to `package.json` without updating the committed `node_modules/`, and `vite` (`devDependencies`) is not committed or installed globally. Deleting `node_modules/` locally leaves `6,562 D node_modules/...` staged/unstaged in a dirty tree, while importing `api/_music-shared.mjs` in a clean checkout fails immediately with `ERR_MODULE_NOT_FOUND: Cannot find package '@aws-sdk/s3-request-presigner'`.
- **`.gitignore` gaps**: `.DS_Store` is committed at repo root and `_archive/forms/.DS_Store` (not listed in `.gitignore`). Root-level legacy build outputs (`index.html`, `montana_gallery.html`, `js/`, `assets/main-Bx6gu_t2.css`, `sw.js`, `manifest.webmanifest`, `images.json`, `analytics.html`, `favicon.svg`) duplicate `src/` + `public/` and have already drifted (`montana_gallery.html` at root lacks `<link rel="preload">` and `<main>` present in `src/montana_gallery.html`; root `index.html` uses protocol-relative `//gc.zgo.at/count.js` vs `https://` in `src/index.html`).

### Recent Fixup Sequence Traced to Root Cause (`git log`)
- Commits `46b6ccc` -> `469ff7f` -> `c8a44a5` -> `a57fe5e` (2026-08-24, four commits in 6 minutes) debugged live HTTP 401/500 failures in `api/_music-shared.mjs` and `api/music-favorites.mjs` on Vercel:
  - `46b6ccc` ("Support Vercel web request headers") added `request.headers?.get('x-yng-upload-key')` for Web `Request` objects in `requireMusicKey()`, **but left `readJsonBody()` (`api/_music-shared.mjs:48-56`) assuming Node `IncomingMessage` (`for await (const chunk of request)`)**, which throws `TypeError` on Web `Request` objects and bubbles `SyntaxError` on malformed JSON as HTTP `500` instead of `400`.
  - `api/music-catalog.mjs:9-12` lacks a `try/catch` around `readCatalog()`, inconsistent with `api/music-favorites.mjs` and `api/music-upload.mjs`.
  - `api/music-upload.mjs:15-18` omits `Allow: POST, OPTIONS` on `OPTIONS` responses.

### Top Foundational Cleanups
1. **Harden `api/_music-shared.mjs` request handling**: Support Web `Request` (`request.text()` / `request.json()`) alongside Node streams in `readJsonBody()`, cap body size (1 MiB), and return HTTP `400`/`413` via `HttpError` instead of `500`.
2. **Make `api/music-catalog.mjs` and `api/music-upload.mjs` consistent**: Wrap `readCatalog()` in `try/catch` and return `Allow` headers cleanly.
3. **Fix minor HTML/JS hygiene defects**: Add `rel="noopener noreferrer"` to external `target="_blank"` links (`src/index.html:36`, `src/js/sections/WorkSection.js:12`, `src/js/sections/PianoSection.js:22`) and remove the identical `if (variant) ... else ...` branch in `src/yng-music-page.js:1267-1271`.
4. **Isolate third-party/legacy directories from SDLC scans**: Add `.sdlcignore` for `_archive`, `assets/vendor`, and `leetcode`.

## 2. Give Agents Hands and Eyes (Self-Verification)

### Current "Brain in a Vat" Gaps
- `package.json` defines `dev`, `build`, `preview`, and 30 `music:*` operational scripts (requiring S3/Ableton/SoundCloud/local desktop paths), with **zero** `check`, `lint`, `test`, or `verify` scripts.
- `vite` is not installed offline, and `api/_music-shared.mjs` cannot be imported directly due to missing `@aws-sdk/s3-request-presigner`.

### Concrete Verification Path & Domain Evidence
- **Mechanical gate (`scripts/check.sh`)**: Offline, zero-`npm install` gate running:
  1. `check-sdlc.sh --strict .` (zero source suppressions + audit/doc hygiene).
  2. `node --check` on all authored `.js`/`.mjs` files (`api/`, `src/`, `tools/`, `js/`, `vite.config.js`, `sw.js`).
  3. JSON/webmanifest parsing (`package.json`, `vercel.json`, `src/data/*.json`, `public/*.json`, `public/manifest.webmanifest`).
  4. Static asset integrity: verify local `<script>`, `<link>`, preload `imagesrcset`, `src/montana.js` WebP thumbnails (`320`/`400`/`640`), and `src/yng-music-page.js` fallback artwork PNGs resolve on disk, plus `rel="noopener noreferrer"` on `src/` external links.
  5. `scripts/verify.sh`.
- **Cold-start runtime harness (`scripts/verify.sh`)**:
  - Boots an ephemeral local `node:http` server on `127.0.0.1` using Node 24's `node:module` `registerHooks` to stub `@aws-sdk/s3-request-presigner` and mock S3 commands (zero external network calls).
  - Exercises `api/music-catalog.mjs`, `api/music-favorites.mjs`, and `api/music-upload.mjs` across Node and Web `Request` payloads (auth 401, malformed JSON 400, `sha256`/`s3Key` stripping, upload `sign` + `complete` round-trip).
  - Drives headless Google Chrome via CDP over Node 24 WebSocket against `/index.html` and `/montana_gallery.html` (blocking external hosts so verification stays offline), asserting zero console errors, zero uncaught page errors, zero local HTTP 404s, and real DOM rendering (`#work-container .resume-item`, `#piano-grid .music-item`, `#production-list .custom-audio-player`, `#books-grid .book-card`, `#gallery .gallery-item`).

## 3. Selective Formal Verification & Property-Testing Targets

- **Explicitly skipped**: Static portfolio sections (`WorkSection.js`, `PianoSection.js`, `BooksSection.js`, `montana.js` gallery DOM wiring) where static reference checks + headless browser smoke verification are cheaper and sufficient.
- **High-value algorithmic / state-heavy candidates**:
  1. **`src/js/audio/track-loader.js` (Buffer-ahead gate & Range retry state machine)**: `gateSatisfied()`, `effectiveThroughput()`, `holdForRebuffer()`, and `pumpDownload()` maintain throughput EMAs, buffer lead margins (`MIN_START_LEAD = 5s`, `REBUFFER_LEAD = 8s`, `SAFETY = 1.4`), and Range resume invariants. Best verified with a deterministic time/chunk simulator driving synthetic throughput drops and checking that `gateSatisfied` never opens when `downloadTimeLeft * SAFETY > playTimeLeft` and never deadlocks once `fillDone` is true.
  2. **`api/_music-shared.mjs` + `src/yng-music-page.js` (Upload validation, catalog merge/sort, and track-group clustering)**: `validateUpload()`, `mergeTrack()`, `similarTrackKey()`, and `buildTrackGroups()` can be tested with property-style randomized track/filename generators to guarantee idempotent merges, deterministic sorting, and `sha256`/`s3Key` redaction in `publicCatalog()`.

## 4. Audit and Ablate Agent Rules and Skills

- **`AGENTS.md` (14 lines)**: Concise and high-signal. Lines 7–14 contain critical Vercel deployment safety rules (`yunguid` / `team_I1JJp4YfhZ3GwPk3JBcT7S4q` / `prj_IJns9I4dMOJAnNrmK002tshYypRO` vs forbidden Quikirr team) that must remain verbatim/intact. Line 5 ("Do not add low impact tests") governs verification scope.
- **`CLAUDE.md`**: Missing; add `@AGENTS.md` delegation.
- **Promotion up the Inverted Pyramid**: Rather than adding prose about syntax checks, asset links, `noopener`, or API header handling, `scripts/check.sh` and `scripts/verify.sh` enforce them mechanically.
- **Ablation candidates**:
  1. `"The best code is the code you don't write..."` (`AGENTS.md:3-4`) — evaluate across 2–3 feature tasks whether removing generic aphorisms changes diff size/clarity while keeping `"Do not add low impact tests"` and `"Deployment Safety"`.

## 5. High-Trust Local Feedback Loop

- **Local verification loop**: Before committing or deploying (`vercel`), run `./scripts/check.sh`. Any failure in syntax, static asset references, API contracts, or headless Chrome DOM rendering halts the change locally with exact file/route diagnostics.
- **Meta-loop**: Whenever a production or local bug escapes (e.g., Web `Request` incompatibilities or broken asset paths), encode a deterministic check for that failure class in `scripts/verify.sh` or `scripts/check.sh` rather than appending prose warnings to `AGENTS.md`.

## Prioritized Quick Wins (Executed in Phase 2)
1. Add `.sdlcignore` (`_archive`, `assets/vendor`, `leetcode`) and verify `check-sdlc.sh --strict .`.
2. Fix `api/_music-shared.mjs`, `api/music-catalog.mjs`, `api/music-favorites.mjs`, `api/music-upload.mjs` (`readJsonBody` Web `Request` + 400/413 `HttpError` handling, `music-catalog` error guard, `Allow` header), plus `rel="noopener noreferrer"` and `src/yng-music-page.js` dead branch cleanup.
3. Implement offline `scripts/check.sh` and cold-start `scripts/verify.sh` (API contract + headless Chrome smoke check).
4. Update `AGENTS.md` (preserving Vercel safety rules intact) and add `CLAUDE.md`.
