# Luke R. Young personal site

Source repository for [yng.sh](https://yng.sh), built with Vite and Vercel serverless functions.

## Routes

- `/` serves the homepage with the index, bio, projects, work history, piano recordings, music productions, books, and the WebGL fluid background.
- `/montana_gallery` serves the Bob Marshall Wilderness photo gallery and lightbox.
- `/yng-music` serves the unlisted YNG Music archive, audio player, visualizer, favorites sync, and upload flow.

## Architecture

- `src/` holds the Vite source entrypoints (`index.html`, `montana_gallery.html`, `yng-music.html`), JavaScript modules, WebGL shaders, CSS partials, and JSON data.
- `public/` holds static assets copied verbatim into `dist/`, including icons, manifest files, thumbnails, and fallback artwork.
- `api/` holds Vercel serverless endpoints for the YNG Music catalog (`music-catalog.mjs`), favorites (`music-favorites.mjs`), and S3 uploads (`music-upload.mjs`).
- `tools/` holds local Node CLI scripts for scanning, syncing, and verifying the YNG Music archive.

## Local commands

Use Node 22 or newer.

- Run `npm run dev` to start the Vite development server on port 3000.
- Run `npm run build` to compile the production bundle into `dist/`.
- Run `./scripts/check.sh` (or `npm run check`) to run offline SDLC, syntax, asset, and end-to-end verification checks.
- Run `./scripts/verify.sh` (or `npm run verify`) to run the offline API contract suite and headless Chrome smoke checks.

## Deployment

Read [AGENTS.md](AGENTS.md) before running any Vercel deployment command. Verify the target Vercel account, team, and project ID with Luke first.
