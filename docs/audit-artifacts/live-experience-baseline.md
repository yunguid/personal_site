# Live experience baseline (2026-12-25)

Baseline capture against `origin/main` (`708f289`) served locally on `http://127.0.0.1:18302` with real headless Google Chrome (WebGL enabled, CSS injected to mirror Vite production output, `/api/music-catalog` and `/api/music-favorites` backed by `src/data/yng-music.json`).

## Route metrics summary

| Route | Viewport | Transfer (KB) | Requests | Horizontal overflow | Console errors / exceptions | Key failures observed |
| --- | --- | ---: | ---: | ---: | --- | --- |
| `/` (top hero) | 1440x900 | 74.6 | 38 | 0 px | 0 errors / 0 exceptions | `requestAnimationFrame(initFluidSimulation)` passes timestamp as `syncCompile`, compiling all 6 shaders synchronously. |
| `/` (scrolled) | 1440x900 | 74.5 | 38 | 0 px | 0 errors / 0 exceptions | Pagination works (`1 / 3` -> `2 / 3`, `1 / 6` -> `2 / 6`), but mute button is dead, seek bar is 2 px div, `:focus-visible` outlines are missing or stripped, and header links/footer/dates dip below WCAG AA contrast over fluid glow. |
| `/` | 390x844 | 74.5 | 38 | 0 px | 0 errors / 0 exceptions | Mobile `.player-button` is 36x36 px (below 44 px target); `768px` breakpoint overlaps. |
| `/yng-music` | 1440x900 | **7,336.6** | 29 | 0 px | 0 errors / 0 exceptions | 3 fallback PNGs (`1254x1254` rendered at `160x160`) transfer **7.1 MB** on first paint. Idle warmup fires 3 S3 fetches returning HTTP `403`. |
| `/yng-music` | 390x844 | **13,176.9** | 31 | 0 px | 0 errors / 0 exceptions | 5 fallback PNGs transfer **12.9 MB** on mobile first paint. Player header wraps `"342 tracks · 9h 14m"` across 3 lines beside 5 buttons. Filter toolbar is sticky while player scrolls away. |
| `/montana_gallery.html` | 1440x900 | 240.3 | 16 | 0 px | 0 errors / 0 exceptions | Clicking any thumbnail opens `<dialog id="lightbox">` and fails with `net::ERR_BLOCKED_BY_ORB` (`lukeyoung-montana-gallery.s3.amazonaws.com` returns HTTP `403` XML), leaving a broken image icon plus 2 failed adjacent preloads. |
| `/montana_gallery.html` | 390x844 | 240.3 | 16 | 0 px | 0 errors / 0 exceptions | Thumbnails render cleanly (`18` buttons, WebP 320/400/640), but lightbox has no thumbnail fallback, no counter, and no swipe gesture. |

## Network and backend probes

- `HEAD https://lukeyoung-montana-gallery.s3.amazonaws.com/FullSizeRender%20(1).jpg`: `403 Forbidden` (`Content-Type: application/xml`) -> causes `net::ERR_BLOCKED_BY_ORB` in Chrome `<img>`.
- `HEAD https://lukemusicbucket.s3.us-east-2.amazonaws.com/SUNRISE.mp3`: `403 Forbidden`.
- `HEAD https://yng-music-archive.s3.us-east-1.amazonaws.com/tracks/render-project/franku-030a3e4c8832.wav`: `403 Forbidden`.
- `HEAD https://yng.sh/api/music-catalog`: `405 Method Not Allowed` (`allow: GET`).
- Local `./scripts/check.sh` on `708f289`: exits `1` offline with `ERR_MODULE_NOT_FOUND: Cannot find package '@aws-sdk/client-s3'` because `node_modules/` is absent on disk and `scripts/verify.sh` only mocks `@aws-sdk/s3-request-presigner`.

## Static asset weight findings

- `public/assets/img/music/*.png`: 6 files, `1254x1254`, `2.2 MB` to `3.0 MB` each (**14.9 MB total**), displayed at `160x160` (desktop) and `159x159` (mobile) discs.
- `public/assets/img/montana_pics/`: 18 full-res camera JPEGs (**77 MB**), tracked in git and copied into `dist/` despite unused at runtime.
- `public/analytics.html`: 60 KB legacy prototype deployed publicly at `/analytics` pointing to `https://your-vercel-app.vercel.app/api` with hardcoded mock metrics.
- `.vercel/project.json` (`team_T0jbOZn2SkfEsSDj44ILJ57y` / `prj_xXAi2HHlnspps5WNwgnXw2stakw8`) mismatches the allowed personal Vercel scope documented in `AGENTS.md` (`team_I1JJp4YfhZ3GwPk3JBcT7S4q` / `prj_IJns9I4dMOJAnNrmK002tshYypRO`). Reconcile before any deploy.

## Post-sprint verification (2026-12-25)

Re-captured against the updated workspace on `http://127.0.0.1:18302` after shipping roadmap items #1 through #9:

| Route | Viewport | Before transfer (KB) | After transfer (KB) | Horizontal overflow | Console errors / exceptions | Verified outcomes |
| --- | --- | ---: | ---: | ---: | --- | --- |
| `/` (top + scrolled) | 1440x900 | 74.6 | 92.5 | 0 px | 0 / 0 | Staged WebGL compile restored, `<main>` + skip link + smooth-scroll button, working mute & range seek slider, WCAG AA contrast, 2026 footer. |
| `/` | 390x844 | 74.5 | 92.5 | 0 px | 0 / 0 | 44x44 px `.player-button` touch target, clean non-overlapping 767/768 px breakpoints. |
| `/yng-music` | 1440x900 | 7,336.6 | **495.8** | 0 px | 0 / 0 | **-93.2%** transfer (`400x400` WebP discs, 0 oversized images), 205 cleanly grouped tracks, zero nested buttons, `#music-list` live-region spam removed, warmup capped to 1 MP3. |
| `/yng-music` | 390x844 | 13,176.9 | **577.7** | 0 px | 0 / 0 | **-95.6%** transfer, centered 2-row mobile player, un-sticky filter toolbar, 6 cards (clean 2x3 grid, zero orphan), readable 11 px contrast-passing metadata. |
| `/montana_gallery` | 1440x900 | 240.3 | 266.7 | 0 px | 0 / 0 | Lightbox opens immediately with local `640px` WebP (`brokenImgCount: 0`, `naturalWidth: 640`), `#lightbox-counter` shows `1 / 18`, dark pill controls, no adjacent ORB preload storm. |
| `/montana_gallery` | 390x844 | 240.3 | 248.6 | 0 px | 0 / 0 | Clean 2-col thumbnail grid with swipeable lightbox and clean URL `/montana_gallery`. |

Offline verification: `./scripts/check.sh` passed 100% offline without `node_modules/` (SDLC strict check across 67 files with 0 suppressions, shell/JS/JSON/CSS/shader/manifest checks, expanded API contract tests including ETag/304/OPTIONS/413/503 fail-closed, and styled headless Chrome desktop+mobile checks).

