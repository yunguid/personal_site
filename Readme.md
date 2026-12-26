# Luke R. Young personal site

Source repository for [yng.sh](https://yng.sh), built with Vite and Vercel serverless functions.

## Routes

- `/` serves the homepage with the index, bio, projects, work history, piano recordings, music productions, books, and the WebGL fluid background.
- `/montana_gallery` serves the Bob Marshall Wilderness photo gallery and lightbox.
- `/music` (`/yng-music` until December 2026, which forwards) serves the songs Luke starred, and his own view of every song with stars and upload.

## Architecture

- `src/` holds the Vite source entrypoints (`index.html`, `montana_gallery.html`, `music.html`), JavaScript modules, WebGL shaders, CSS partials, and JSON data.
- `public/` holds static assets copied verbatim into `dist/`, including icons, manifest files, thumbnails, and fallback artwork.
- `api/` holds Vercel serverless endpoints for the music: the starred songs for everyone (`music-catalog.mjs`), every song (`music-library.mjs`) and the stars and their order (`music-favorites.mjs`) with the number in `YNG_MUSIC_VIEW_KEY`, and uploads to S3 (`music-upload.mjs`) with the key in `YNG_MUSIC_UPLOAD_KEY`. `pulse.mjs` keeps the visits.
- `public/pulse.js` counts visits on yng.sh, vangelis.yng.sh, art.yng.sh and bubba.yng.sh. `api/pulse.mjs` checks every report and says what is kept. A page adds what happened on it with `window.pulse?.(name, what, number)`, and the name must stand in `EVENTS` in `api/pulse.mjs`. On localhost the counter does nothing unless `localStorage.pulseLocal` is `1`.
- `tools/` holds local Node CLI scripts for scanning, syncing, and verifying the YNG Music archive.

## Local commands

Use Node 22 or newer.

- Run `npm run dev` to start the Vite development server on port 3000.
- Run `npm run build` to compile the production bundle into `dist/`.
- Run `./scripts/check.sh` (or `npm run check`) to run offline SDLC, syntax, asset, and end-to-end verification checks.
- Run `./scripts/verify.sh` (or `npm run verify`) to run the offline API contract suite and headless Chrome smoke checks.

## Deployment

Read [AGENTS.md](AGENTS.md) before running any Vercel deployment command. Verify the target Vercel account, team, and project ID with Luke first.
