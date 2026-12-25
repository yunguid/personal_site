# Improvement roadmap: personal-website (`yng.sh`)

Audit date: 2026-12-25  
Baseline commit: `708f289` (`origin/main`)  
Evidence: Stage 1 full-codebase audit (homepage, Montana gallery, WebGL fluid, YNG Music archive, API routes, verification harness, tooling, and asset footprint) plus Stage 2 live Chrome capture on port `18302` (`docs/audit-artifacts/live-experience-baseline.md`).

Items are rank-ordered from highest immediate user, reliability, and performance leverage (#1) through deeper maintenance and ambitious multi-week platform leaps (#25).

## Summary table

## Sprint outcomes (2026-12-25, items #1 to #9 shipped)

| Metric | Before (`708f289`) | After sprint | Delta |
| --- | --- | --- | --- |
| Fallback artwork disk weight (`public/assets/img/music/`) | 15,678,371 B (6 PNGs, 1254x1254) | 220,780 B (6 WebPs, 400x400) | -98.59% (-15.46 MB) |
| `/yng-music` desktop initial transfer (1440x900) | 7,336.6 KB | 495.8 KB | -93.2% (-6.84 MB) |
| `/yng-music` mobile initial transfer (390x844) | 13,176.9 KB | 577.7 KB | -95.6% (-12.60 MB) |
| `/yng-music` oversized images (desktop) | 10 (`1254x1254` at `160x160`) | 0 (`400x400` at `160x160`) | Resolved |
| `/yng-music` mobile cards per page | 5 (orphan in 2-col grid) | 6 (clean 2x3 grid) | Resolved |
| `/yng-music` WCAG 4.1.2 nested buttons & live-region spam | Present | 0 nested buttons, `#music-list` not `aria-live` | Resolved |
| `/montana_gallery` lightbox on S3 403/ORB | Broken image (`naturalWidth: 0`), 3 failed reqs | Loaded 640px local WebP (`naturalWidth: 640`), `1 / 18` counter | Resolved |
| Offline `./scripts/check.sh` (without `node_modules/`) | Failed (`ERR_MODULE_NOT_FOUND: @aws-sdk/client-s3`) | PASS (67 files, 0 suppressions, API + styled Chrome desktop+mobile) | 100% green |

### Ranked backlog table

| Rank | Priority | Area | Item | Effort | Status |
| ---: | --- | --- | --- | --- | --- |
| 1 | P0 | YNG Music / Perf | Replace 14.9 MB fallback artwork PNGs with 400x400 WebP | Low | Shipped (2026-12-25) |
| 2 | P0 | Homepage / WebGL | Fix broken staged shader compile, scroll restoration, resize thrash, and FBO fallback | Low | Shipped (2026-12-25) |
| 3 | P0 | YNG Music / Audio | Fix track-switch overlap, WAV `forceStart`, `sourceopen` leak, transport, Media Session, and warmup churn | Medium | Shipped (2026-12-25) |
| 4 | P0 | Homepage / UX & A11y | Repair `AudioPlayer` (mute, seek slider, Media Session, GPU waveform), semantics, focus rings, contrast, and SEO | Medium | Shipped (2026-12-25) |
| 5 | P0 | Montana / UX | Fix broken S3 `ERR_BLOCKED_BY_ORB` lightbox via immediate local WebP fallback, counter, and swipe | Low | Shipped (2026-12-25) |
| 6 | P0 | YNG Music / A11y & Mobile | Eliminate nested interactive controls, `#music-list` live-region spam, focus loss, low contrast, and broken mobile layout | Medium | Shipped (2026-12-25) |
| 7 | P0 | API / Integrity | Stop write-path S3 static-catalog data loss, add ETag `IfMatch`, sanitize 500s, harden validation, and strip upload response | Medium | Shipped (2026-12-25) |
| 8 | P1 | Vercel / Tooling | Add security/cache/`X-Robots-Tag` headers, harden `.vercelignore`, and patch destructive/broken CLI tool guards | Low | Shipped (2026-12-25) |
| 9 | P0 | QA / SDLC / Docs | Repair offline `scripts/verify.sh` (`@aws-sdk/client-s3` mock + real CSS in Chrome), harden `check.sh`, and refresh docs | Low | Shipped (2026-12-25) |
| 10 | P0 | Deploy Safety | Reconcile `.vercel/project.json` mismatch against `AGENTS.md` allowed personal team/project | Low | Open (Needs Luke confirmation) |
| 11 | P0 | Cloud Storage / Media | Audit and repair S3 bucket policies (`lukeyoung-montana-gallery`, `lukemusicbucket`, `yng-music-archive`) and backfill `uploadedAt` | Medium | Open (External AWS) |
| 12 | P1 | Repo / Deploy Bloat | Remove 77 MB unused `public/assets/img/montana_pics/`, dead `public/analytics.html`, `public/sw.js`, template imagery, and stale root build artifacts | Low | Open (Needs deletion sign-off) |
| 13 | P1 | Git Hygiene | Untrack 6,562 committed `node_modules/` files and add `.DS_Store` to `.gitignore` | Low | Open (Needs git cleanup sign-off) |
| 14 | P1 | Security / S3 | Move `catalog.json` and `favorites.json` out of public S3 read prefix and scope CORS `PUT` origins | Medium | Open |
| 15 | P1 | Tooling Architecture | Refactor `tools/*.mjs` onto shared `tools/lib/` SDK modules with ETag locking, RFC 4180 CSV, and env-configurable paths | High | Open |
| 16 | P1 | CI / Testing | Add GitHub Actions CI running `npm ci`, `vite build`, `scripts/check.sh`, `dist/` smoke checks, and deterministic `track-loader.js` state-machine tests | Medium | Open |
| 17 | P2 | YNG Music / Streaming | Build segmented Opus/AAC streaming renditions for multi-10 MB WAV tracks with lossless toggle and byte-range seek-ahead | High | Open (Ambitious) |
| 18 | P2 | YNG Music / Audio DSP | Precompute waveform peaks and integrated LUFS loudness normalization (`GainNode`) at upload/sync time | High | Open (Ambitious) |
| 19 | P2 | YNG Music / UX | Add deep-linkable track and timestamp URLs (`?track=<id>&t=<sec>`), Up Next queue, and timestamp-matched A/B take comparison inside multi-track groups | High | Open (Ambitious) |
| 20 | P2 | YNG Music / Artwork | Complete SoundCloud real-artwork sync and replace static fallback images with deterministic zero-byte generative SVG/Canvas sleeves | High | Open (Ambitious) |
| 21 | P2 | YNG Music / Visualizer | Rebuild visualizer on a unified `ImageData` spectrogram canvas with optional reduced-motion-safe audio-reactive impulses into the WebGL fluid field | High | Open (Ambitious) |
| 22 | P2 | Homepage / Interactive Fluid | Add pointer/touch fluid splats, vorticity confinement, and improved multi-stop tonemapping in `src/shaders/display.frag` | High | Open (Ambitious) |
| 23 | P2 | Homepage / Audio & Music Bridge | Replace randomized Production bars with real `AnalyserNode` or peak-envelope waveforms and promote `/yng-music` from a subtle heading link to a first-class entry | Medium | Open (Ambitious) |
| 24 | P2 | Montana / Photo Essay | Build an editorial photo essay with natural landscape/portrait aspect ratios, 1600-2048 px WebP/AVIF lightbox renditions, trail captions/EXIF metadata, and `#photo-N` deep links | High | Open (Ambitious) |
| 25 | P2 | Homepage / Content & Discovery | Add `All / Read / To Read` filters and stable ordering for Books, expandable engineering highlights under Work, and a custom `404.html` + social `1200x630` OG card | Medium | Open (Ambitious) |

## Detailed findings and specifications

### #1 Replace 14.9 MB fallback artwork PNGs with 400x400 WebP (P0)
- **Evidence**: `public/assets/img/music/yng-music-placeholder*.png` holds 6 uncompressed `1254x1254` PNGs (`2.2 MB` to `3.0 MB` each, `14.9 MB` total). Because `0/342` catalog tracks carry `artworkUrl`, `src/yng-music-page.js:60-67,1161-1169` loads these on every card (`160x160` desktop, `159x159` mobile). Live capture measured `7,336.6 KB` on desktop and `13,176.9 KB` on mobile first load, breaking the `51 KB` budget in `PERFORMANCE.md:45` by ~250x.
- **Fix**: Resize and encode all 6 images to `400x400` WebP (`cwebp -q 82 -m 6`), update `FALLBACK_TRACK_ARTWORK_URLS`, remove the 14.9 MB PNGs, set explicit `width`/`height` attributes, and load above-the-fold discs eagerly with `decoding="async"`.

### #2 Fix homepage WebGL staged compile, scroll restoration, resize thrash, and FBO fallback (P0)
- **Evidence**: `src/main.js:17` calls `requestAnimationFrame(initFluidSimulation)`, passing `DOMHighResTimeStamp` (truthy) as `syncCompile` in `src/js/webgl/FluidSimulation.js:405,412`, compiling all 6 programs synchronously on one frame. `src/js/app.js:7-11` forces `history.scrollRestoration = 'manual'` and `window.scrollTo(0, 0)`, breaking back navigation and `#about`/`#work`/`#music`/`#books` anchors. `src/js/webgl/Framebuffer.js:7-15` and `FluidSimulation.js:104-129,366-375` lack `RGBA16F` half-float fallback probing, omit density FBO completeness checks, scale `vy` by `sw / simWidth` on resize, attach context-loss listeners late, and reallocate 7 FBOs on every unthrottled mobile `100dvh` scroll resize tick.
- **Fix**: Wrap `() => initFluidSimulation()`, purge only `site-cache-*` caches on SW unregister, preserve hash/history scroll restoration, probe `RGBA16F` fallback, scale `vx`/`vy` independently, attach context-loss listeners immediately, and debounce `resize`.

### #3 Fix YNG Music audio engine bugs, transport behavior, Media Session, and cold-load warmup (P0)
- **Evidence**: `src/yng-music-page.js:1475-1501` and `src/js/audio/track-loader.js:488-558` never pause/clear `audio` before async `cacheMatch`/`downloadToBlob`, causing Track A to play over Track B during WAV loads. `forceStart()` (`track-loader.js:569-586`) returns `false` on the blob path and `yng-music-page.js:1747-1795` falls through to `startAudioPlayback()` on stale `audio.src`. `track-loader.js:399` attaches `sourceopen` without `{ once: true }`, `holdForRebuffer` (`295-315`) leaks overlapping timers, and `warmup()` (`628-647`) fetches 3 random tracks (up to 50+ MB) on every cold visit. `yng-music-page.js` lacks `ended` auto-advance (`1843`), drops `<350ms` Next taps (`1537`), requires double-click at `0:00` for Previous (`1522`), ignores iOS `'interrupted'` AudioContext (`826`), permanently locks out visualizer on one error (`818`), allocates spectrum `CanvasGradient` per frame (`765`), recomputes 342-track duration every 1% tick (`1362`), silently swallows audio `'error'` events (`1833`), and can overwrite remote S3 favorites after a failed initial GET (`422-437,1863-1869`).
- **Fix**: Pause/reset cleanly on switch, guard WAV `forceStart`, add `{ once: true }` on `sourceopen`, track hold timers and `QuotaExceededError` abort, limit idle warmup to 1 non-WAV track on fast non-saveData connections, cache total duration and spectrum gradient, add `ended` auto-advance, standard <=3s Previous / unthrottled Next, Media Session + keyboard shortcuts, error display, and safe `favoriteRemoteLoaded` tracking without blocking `window.prompt()` on local star toggles.

### #4 Repair homepage `AudioPlayer`, Pagination, SEO metadata, contrast, and focus visibility (P0)
- **Evidence**: `src/js/components/AudioPlayer.js` has a dead `.volume-btn` (`52-55`), overwrites `navigator.mediaSession` in `bindEvents()` (`114-124`) with handlers that bypass UI/exclusivity, uses an untappable 2 px `<div class="progress-bar">` (`49-51`), never toggles Play/Pause `aria-label`, never shows elapsed time or audio load errors, animates `height` on 50 random bars (layout reflow, ignoring reduced motion), and leaves `<source>` populated in `destroy()`. `src/styles/layout/sections.css:75-85` strips `:focus-visible` (`outline: 0`) on `.section-title-link`; `.header-links` (`0.6`), `.resume-date` (`0.6`), and `.site-footer` (`0.58`) drop below 4.5:1 over the `#3380FF` fluid glow; `.link:hover` draws a double underline; `responsive.css:1,110` collides at `768px`; mobile `.player-button` is `36x36px`. `src/index.html` lacks `<main>`, skip link, `<meta name="description">`, Twitter cards, JSON-LD, `robots.txt`, and `sitemap.xml`; `manifest.webmanifest` claims `192x192` for a `32x32` PNG and uses white `#ffffff` background.
- **Fix**: Wire mute button, range seek slider with elapsed/total time, `play()`-scoped Media Session, error feedback, GPU `scaleY()` waveform + reduced-motion support, Pagination empty-state guard, `<main>`, skip link, clickable smooth-scroll hero button, global `:focus-visible` styles, WCAG AA contrast tokens, `44x44px` mobile touch target, clean meta/JSON-LD/`robots.txt`/`sitemap.xml`, and accurate `manifest.webmanifest`.

### #5 Fix Montana Gallery broken S3 lightbox (`ERR_BLOCKED_BY_ORB`) and add counter/swipe UX (P0)
- **Evidence**: Live capture on `/montana_gallery.html` showed every lightbox click failing with `net::ERR_BLOCKED_BY_ORB` (`lukeyoung-montana-gallery.s3.amazonaws.com` returns `403` XML), leaving `#lightbox-img` broken plus 2 failed adjacent preloads. `src/montana_gallery.html:227` starts with empty `src=""`, `<dialog>` lacks `aria-label`, buttons lack `type="button"`, `.lightbox-btn` has low contrast (`opacity: 0.6` transparent), and mobile has no swipe navigation.
- **Fix**: Render the cached local `640px` WebP immediately in the lightbox, upgrade asynchronously to S3 full-res only when it loads cleanly, show a crisp `N / 18` counter and high-contrast pill buttons with `:focus-visible`, add touch swipe left/right, preload `+1` only after load (respecting `saveData`), align canonical/links to `/montana_gallery`, and add full SEO/OG/Twitter meta tags.

### #6 Fix YNG Music WCAG 4.1.2 accessibility blockers and mobile layout regressions (P0)
- **Evidence**: `src/yng-music-page.js:1145-1208` nests `<button class="music-track-favorite">` inside `<div role="button" tabindex="0">`. `src/yng-music.html:127` puts `aria-live="polite"` on `#music-list`, announcing `timeupdate` DOM writes ~4x/sec. `toggleFavorite` (`472`) and group expand (`1726`) call `replaceChildren()`, destroying keyboard focus. `music-archive.css` leaves text/icons at `0.34-0.45` alpha (2.3-3.6:1) and `9px` on mobile (`1659`), removes `.music-page-button:focus-visible` (`1568`), sticks the ~170 px filter toolbar while the player scrolls away on mobile (`1030,1106`), squeezes mobile player titles onto 3 lines (`before-music-mobile.png`), pairs `MOBILE_GROUPS_PER_PAGE = 5` with a 2-column grid (guaranteed orphan card), and carries ~600 lines of dead list-view CSS + excessive `backdrop-filter`/`will-change`.
- **Fix**: Split play trigger `<button>` from sibling favorite/expand buttons, remove `aria-live` from `#music-list`, add `aria-valuetext` on scrubber, preserve focus on favorite/expand, raise contrast >=4.5:1 and mobile min text to `11px`, restore `:focus-visible`, fix 2-row mobile player and un-sticky mobile toolbar, align mobile pagination to `6` cards with `matchMedia` resize sync, add `scroll-margin-top`, and prune dead list-view CSS.

### #7 Prevent S3 write-path catalog data loss and harden API validation/errors (P0)
- **Evidence**: `api/_music-shared.mjs:316-331` catches ALL S3 read errors and falls back to the stale May 2026 `staticCatalog`. Both `api/music-upload.mjs:44-45` and `api/_music-shared.mjs:352-368` call `readCatalog()` before writing, meaning a transient S3 503/timeout permanently overwrites live S3 `catalog.json` or strips favorites. `writeCatalog`/`writeFavorites` use unconditional `PutObjectCommand` with no `IfMatch` ETag precondition. `sendError()` (`21-24`) returns raw 500 `error.message`; `uploadFormatFromFilename()` (`176-179`) accepts extensionless `"mp3"`/`"wav"`; `publicUrlForKey()` (`172-174`) uses `encodeURI`; `readJsonBody()` (`75-106`) skips size limit on pre-parsed objects; `api/music-upload.mjs:46` returns unstripped `catalog`; `api/music-catalog.mjs` rejects `HEAD` (`405`) and lacks `ETag`/`304`; `api/music-favorites.mjs` rejects `OPTIONS`.
- **Fix**: Restrict static fallback to `NoSuchKey` on read-only paths and fail closed on write paths; pass S3 `IfMatch` ETag when present (returning `409` on conflict); guard `ListObjectsV2` backfill; sanitize 500 errors; bind `ContentLength` on presigned PUT and validate `HeadObject` size/content-type; hash keys before `timingSafeEqual`; fix extension/length/encoding validation; return `publicCatalog(updated)` on upload completion; support `HEAD` + `ETag`/`304` on catalog and `OPTIONS` on favorites; add `X-Robots-Tag: noindex, nofollow`.

### #8 Add Vercel security/cache headers, harden `.vercelignore`, and patch CLI tool footguns (P1)
- **Evidence**: `vercel.json:1-8` sets zero security headers, zero immutable caching on `/assets/*` and `/js/*`, and no `X-Robots-Tag: noindex, nofollow` on `/yng-music`, `/analytics`, or `/api/*`. `.vercelignore:1-3` only excludes `node_modules`, `dist`, and `.git`, uploading `tmp/` (125 MB), root `assets/` (92 MB), `.aider*` (21 MB), `_archive/`, `tools/`, `scripts/`, and `docs/`. `tools/music-verify-archive.mjs:7,81` validates tracks from static `src/data/yng-music.json` even when `YNG_MUSIC_CATALOG_PATH` is set. `tools/music-sync.mjs:595-602` deletes local audio masters with `--delete-after-verify` and no confirmation guard.
- **Fix**: Add security headers, immutable cache headers, and `X-Robots-Tag` rules in `vercel.json`; expand `.vercelignore`; fix `tools/music-verify-archive.mjs` catalog path reading; add `--confirm-delete` safeguard and per-segment URL encoding in `tools/music-sync.mjs`; normalize LF line endings in `vite.config.js`.

### #9 Repair offline `scripts/verify.sh`, strengthen `scripts/check.sh`, and refresh docs (P0)
- **Evidence**: `./scripts/check.sh` fails offline with `ERR_MODULE_NOT_FOUND: '@aws-sdk/client-s3'` because `scripts/verify.sh:39-49` only stubs `@aws-sdk/s3-request-presigner`. `scripts/verify.sh:109-114` strips CSS imports so Chrome verifies unstyled HTML, skips dynamic JSON `import()`, and silently exits `0` without Chrome. `.sdlcignore` omits `tmp` so `check-sdlc.sh` scans `tmp/`. `package.json` lacks `check`/`verify` scripts and `engines.node`. `Readme.md` still says "Template Name: MyResume / BootstrapMade.com", and `PERFORMANCE.md:26` contradicts `:161`.
- **Fix**: Stub `@aws-sdk/client-s3` in `scripts/verify.sh`, inject real stylesheets and dynamic JSON transforms in the verify server, assert styled layout + zero horizontal overflow + interactive UI + expanded API error/concurrency contracts, fail closed without Chrome, add `$HOME` fallback + CSS `@import` + all-`src/` `noopener` + manifest icon checks in `scripts/check.sh`, add `tmp` to `.sdlcignore`, add `check`/`verify`/`engines` to `package.json`, and rewrite `Readme.md` + update `AGENTS.md`/`PERFORMANCE.md`.

### #10 Reconcile `.vercel/project.json` deployment scope mismatch (P0 - Needs confirmation)
- **Evidence**: `.vercel/project.json:1` specifies `orgId: "team_T0jbOZn2SkfEsSDj44ILJ57y"` and `projectId: "prj_xXAi2HHlnspps5WNwgnXw2stakw8"`, matching neither the allowed personal scope (`team_I1JJp4YfhZ3GwPk3JBcT7S4q` / `prj_IJns9I4dMOJAnNrmK002tshYypRO`) nor the forbidden Quikirr scope in `AGENTS.md:14-17`.
- **Next step**: Confirm canonical personal Vercel team/project with Luke before running any deploy command, then re-link `.vercel/project.json` or update `AGENTS.md`.

### #11 Repair external S3 bucket policies and backfill `uploadedAt` metadata (P0 - External AWS)
- **Evidence**: `lukeyoung-montana-gallery`, `lukemusicbucket`, and `yng-music-archive` all returned HTTP `403 Forbidden` during live capture. All `342/342` tracks in `src/data/yng-music.json` lack `uploadedAt`, triggering `ListObjectsV2` backfill overhead in `api/_music-shared.mjs`.
- **Next step**: Verify AWS IAM/bucket policies for public read on intended media prefixes and run a one-time backfill writing `uploadedAt` into S3 `catalog.json` and `src/data/yng-music.json`.

### #12 Prune 79+ MB of unused `public/` and stale root build artifacts (P1)
- **Evidence**: `public/assets/img/montana_pics/` (77 MB, unused at runtime), `public/analytics.html` (60 KB live broken prototype), `public/sw.js` (931 B conflicting with SW unregister), `public/images.json`, `public/assets/img/{headshot.jpg,portfolio,testimonials}`, plus stale root GitHub Pages files (`index.html`, `montana_gallery.html`, `js/`, `assets/main-Bx6gu_t2.css`, `assets/vendor/`, `assets/js/analytics-tests.js`, `.nojekyll`) bloat every Vite build and repo clone.
- **Next step**: After Luke confirms archival/removal, delete dead `public/` files and root legacy build outputs so `src/` + `public/` remain the single source of truth.

### #13 Untrack 6,562 committed `node_modules/` files and ignore `.DS_Store` (P1)
- **Evidence**: Commit `e2fa4c4` committed `node_modules/` before `.gitignore` listed it; `6,562` tracked files pollute every local `git status` when `node_modules/` is absent, and `.DS_Store` is missing from `.gitignore`.
- **Next step**: Run `git rm -r --cached node_modules` in a dedicated hygiene commit after Luke approves, and add `.DS_Store` to `.gitignore`.

### #14 Isolate private S3 metadata (`catalog.json`, `favorites.json`) and tighten S3 CORS (P1)
- **Evidence**: `tools/music-sync.mjs:279-302` grants public `s3:GetObject` over `${PREFIX}/*`, exposing raw `catalog.json` (`sha256`, `s3Key`) and `favorites.json` directly on S3, and sets CORS `PUT` `AllowedOrigins: ['*']`.
- **Next step**: Store `catalog.json` and `favorites.json` under a private prefix (read only via Vercel API IAM role) and restrict S3 CORS `PUT` origins to `https://yng.sh` and local dev.

### #15 Consolidate `tools/*.mjs` onto shared `tools/lib/` SDK modules (P1)
- **Evidence**: 14 scripts (4,704 LOC) duplicate `slugify`, `normalize`, `sha256`, `parseTsv`, and S3 CLI invocations with subtle drift, hardcode `/Users/luke/...` desktop/AWS paths, shell out to `scp` on host `m2` (`tools/soundcloud-watch.mjs:47-74`), transcode during `plan` (`tools/soundcloud-export-upload.mjs:138`), parse `.als` XML with regexes (`tools/ableton-project-audit.mjs:41`), and decompress 80 MB zip entries during `plan` (`tools/ableton-sample-repair.mjs:43`).
- **Next step**: Extract shared `tools/lib/{s3,catalog,csv,paths}.mjs` using `@aws-sdk/client-s3` with ETag `IfMatch` locking, env-configurable roots, safe zip listing, and strict CLI validation.

### #16 Add GitHub Actions CI and deterministic audio state-machine tests (P1)
- **Evidence**: No `.github/workflows/` exists; `vite build` output (`dist/`) is never verified automatically, and `src/js/audio/track-loader.js` buffer-ahead/rebuffer/Range-resume transitions have no automated unit tests.
- **Next step**: Add `.github/workflows/ci.yml` running `npm ci`, `npm run build`, `./scripts/check.sh`, and deterministic unit tests for `track-loader.js` buffer-ahead/hold/resume math and `api/_music-shared.mjs`.

### #17 Adaptive Opus/AAC streaming renditions for multi-10 MB WAV tracks (P2 - Ambitious)
- **Evidence**: 10 WAV tracks in `src/data/yng-music.json` reach `28.4 MB` (`picked up.wav`) and currently require full download to blob before first note (~23s at 10 Mbps).
- **Vision**: Generate 160-192 kbps Opus/AAC streaming renditions on upload/sync with an optional "Lossless WAV" download/playback toggle and true Range seek-ahead during streaming.

### #18 Precomputed waveform peaks and LUFS loudness normalization (P2 - Ambitious)
- **Evidence**: Archive demos and masters vary widely in integrated loudness, and the timeline uses a plain `<input type="range">` without visual song structure.
- **Vision**: Compute compact 128-point peak envelopes and EBU R128 integrated LUFS metadata during sync/upload, render an interactive clickable waveform scrubber, and apply replay-gain normalization via a Web Audio `GainNode`.

### #19 Deep-linkable tracks/timestamps, Up Next queue, and A/B take comparison (P2 - Ambitious)
- **Evidence**: `/yng-music` has no URL state (`?track=<id>&t=<sec>`), no user queue, and 68 multi-track version groups (`2` to `12+` takes) that restart from `0:00` when switching takes.
- **Vision**: Support shareable `?track=<id>&t=<sec>` links, an Up Next queue drawer, and seamless timestamp-matched A/B switching between demos/mixes inside the same group.

### #20 Real SoundCloud artwork sync and zero-byte generative SVG/Canvas sleeves (P2 - Ambitious)
- **Evidence**: `0/342` tracks in `src/data/yng-music.json` currently have `artworkUrl`, so every card repeats 6 fallback textures.
- **Vision**: Complete SoundCloud artwork synchronization for published tracks and replace raster fallback textures for unreleased demos with deterministic, zero-byte generative SVG/Canvas artwork seeded from track metadata.

### #21 Unified `ImageData` spectrogram and audio-reactive fluid impulses (P2 - Ambitious)
- **Evidence**: `src/yng-music-page.js:610-638` runs ~136 `fillStyle`/`fillRect` calls per frame per spectrogram slice plus `shadowBlur` on scope/spectrum canvases.
- **Vision**: Render the spectrogram into a single preallocated `ImageData` ring buffer and optionally inject subtle, `prefers-reduced-motion`-gated low-frequency velocity impulses into the background WebGL fluid simulation when audio is playing.

### #22 Interactive pointer/touch fluid hero with vorticity confinement and better tonemapping (P2 - Ambitious)
- **Evidence**: `src/shaders/display.frag:13` clips density `> 0.67` flat to `#3380FF`, flattening high-energy curl detail, and the hero canvas (`#glcanvas`) is currently non-interactive.
- **Vision**: Add pointer/touch splat interaction over the hero spacer, vorticity confinement for sharper eddies, soft filmic tonemapping across deep cobalt/ivory highlights, and an unobtrusive first-viewport title/cue above the fold.

### #23 Real Web Audio visualization on homepage Productions and first-class `/yng-music` link (P2 - Ambitious)
- **Evidence**: `src/js/components/AudioPlayer.js:26-30` generates 50 `Math.random()` bar heights that regenerate on every pagination click, and `/yng-music` is hidden behind an unstyled `<h2>` link (`src/index.html:56`).
- **Vision**: Precompute static peak envelopes for the 5 featured Productions tracks (or hook a lightweight `AnalyserNode` on play) and surface the YNG Music archive cleanly from the Music section header/card.

### #24 Editorial Montana Photo Essay with natural aspect ratios and 1600 px WebP lightbox renditions (P2 - Ambitious)
- **Evidence**: 3 Montana photos are 16:9 and 2 are portrait 3:4 (`IMG_5399.jpg`, `IMG_5401.jpg`), all hard-cropped to 4:3 thumbnails, while S3 originals weigh `1.4-9.7 MB` each with zero trail context or URL deep links.
- **Vision**: Serve `1600-2048 px` WebP/AVIF lightbox renditions (with optional "View Original"), render a justified masonry grid honoring natural aspect ratios, add Bob Marshall Wilderness captions/dates, and support `#photo-N` deep links and pinch-zoom.

### #25 Interactive Books filters, Work architecture highlights, `404.html`, and `1200x630` social card (P2 - Ambitious)
- **Evidence**: `src/js/sections/BooksSection.js:23` reshuffles all 18 books on every load with no status filter (`read` vs `to-read`) or view-all toggle; `headshot2.jpeg` is `800x800` instead of `1200x630`; no custom `404.html` exists.
- **Vision**: Add `All / Read / To Read` filter pills and deterministic sorting with an optional Shuffle control, optional expandable technical notes on Work entries, a custom dark-fluid `404.html`, and a dedicated `1200x630` OpenGraph card.
