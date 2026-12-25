# Performance Program

Baseline and verification date: 2026-07-18.

This document is the repeatable performance scorecard for the public homepage,
YNG Music, and Montana gallery. Lighthouse results are isolated local production
builds using Lighthouse 13.4.0. They are lab measurements, not field RUM.

## Audio Streaming Model (2026-08-17)

The music archive's playback engine (`src/js/audio/track-loader.js`) trades a
short upfront wait for stall-free playback:

- One fetch per track feeds MediaSource appends, progress UI, and the caches.
  There is never a second parallel download of the same file.
- A gate releases playback only when the element holds >= 5s of buffered audio
  AND estimated remaining download time x 1.4 <= remaining play time. Under
  steady throughput this guarantees the download frontier stays ahead of the
  playhead through the end of the song.
- If throughput collapses mid-song, the engine pauses once, shows
  "Buffering - N%", and auto-resumes with an 8s cushion when the math is safe
  again - one clean gap instead of stall/resume flapping. Clicking the track
  during a hold force-starts it immediately.
- Mid-stream network failures resume via HTTP Range requests (3 retries).
- WAV (no MSE byte-stream support) downloads fully with visible progress and
  plays from a local blob: slower to first note, impossible to stutter.
- iOS Safari uses ManagedMediaSource when available; otherwise it takes the
  download-then-play path.
- The list renders 48 groups plus an IntersectionObserver sentinel; scrolling
  appends the next 48. Warmup pre-fills the first 3 tracks (skipped on
  save-data/2g), hover prefetch waits for a 150ms dwell, and every background
  download aborts the moment a foreground play needs the bandwidth.

Verified 2026-08-17 against a local S3 throttle proxy: gate wait ~2.7s then
zero stalls at 1.3x bitrate; a single clean hold + auto-resume at 0.3x bitrate;
instant replay from the Cache API after reload.

## Route Results

Mobile Lighthouse, before -> after:

| Route | Score | FCP | LCP | TBT | CLS | Transfer | Main thread |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| YNG Music | 87 -> 100 | 1.20s -> 1.14s | 1.74s -> 1.65s | 495ms -> 0ms | 0.0059 -> 0 | 51KB -> 51KB | 1,474ms -> 551ms |
| Homepage | 82 -> 100 | 1.90s -> 0.91s | 3.86s -> 1.06s | 244ms -> 0ms | 0 -> 0 | 401KB -> 21KB | 2,489ms -> 598ms |
| Montana | 76 -> 100 | 0.90s -> 0.90s | 5.50s -> 1.73s | 0ms -> 0ms | 0.1255 -> 0 | 836KB -> 238KB | 115ms -> 82ms |

All three final mobile runs scored 100 for performance, accessibility, and best
practices. All three final desktop runs scored 100 for performance. The music
page's lower SEO score is intentional while it remains `noindex`.

## 64-Metric Scorecard

### User Experience

1. Performance score
2. First Contentful Paint (FCP)
3. Largest Contentful Paint (LCP)
4. Cumulative Layout Shift (CLS)
5. Total Blocking Time (TBT)
6. Speed Index
7. Time to Interactive (TTI)
8. Maximum Potential First Input Delay

### Delivery

9. Total transferred bytes
10. Network request count
11. HTML transferred bytes
12. Initial JavaScript raw bytes
13. Initial JavaScript compressed bytes
14. Initial CSS raw bytes
15. Initial CSS compressed bytes
16. Third-party request count and bytes

### Main Thread

17. Total main-thread work
18. JavaScript boot and evaluation time
19. Long-task count
20. Maximum long-task duration
21. Script evaluation time
22. Style and layout time
23. Paint and composite time
24. DOM element count

### Runtime Rendering

25. Active animation frame rate
26. Idle animation frame rate
27. Hidden-tab animation suspension
28. Offscreen animation suspension
29. Canvas backing-pixel count
30. Layout reads per animation frame
31. Shader compilation work per frame
32. Reduced-motion behavior

### Music Catalog

33. Full catalog payload bytes
34. Public catalog payload bytes
35. Private metadata fields exposed publicly
36. Catalog edge-cache lifetime
37. Catalog fetch and parse latency
38. Groups rendered in the first chunk
39. Groups rendered after idle completion
40. Search input-to-render latency

### Music Playback

41. Media requests per selected track
42. Duplicate media bandwidth
43. Playback startup latency
44. Byte-range request support
45. Audio object cacheability
46. Analyzer FFT size and buffer allocations
47. Frequency coverage and sampling distribution
48. Analyzer-to-playback drift

### Gallery Media

49. Initial image transfer bytes
50. Initial image request count
51. LCP image completion time
52. Responsive image candidate selected
53. Intrinsic image dimensions present
54. Eager versus deferred image count
55. Full-resolution lightbox deferral
56. Thumbnail format and encoder efficiency

### Accessibility And Resilience

57. Lighthouse accessibility score
58. Lighthouse best-practices score
59. Browser console error count
60. Keyboard operability
61. Form and media-control labels
62. Main and dialog landmarks
63. Horizontal overflow at narrow widths
64. Resize, visibility, and resume correctness

## Implemented Changes

### YNG Music

- Split the 143KB raw catalog into an on-demand fallback chunk. Initial music
  JavaScript fell from 166.5KB to 26.7KB raw and from 38.5KB to 9.8KB gzip.
- Fetch the live catalog first, cache the public response at the edge, and strip
  `sha256` and `s3Key`. The representative public JSON is 104,640 bytes instead
  of 150,850 bytes, a 30.6% reduction.
- Precompute searchable metadata, coalesce search renders, render groups in idle
  chunks, and apply `content-visibility` to offscreen catalog sections.
- Use one CORS-enabled `Audio` element for playback and Web Audio analysis. This
  removes the duplicate fallback media request and eliminates analyzer drift.
- Cache canvas contexts and dimensions, avoid per-frame layout reads, run at
  30fps while live and 12.5fps while idle, and suspend when hidden or offscreen.
- Track startup rework (2026-08-13, superseded by the 2026-08-17 Audio
  Streaming Model above): an earlier pass streamed WAV tracks via native range
  requests with background Cache API fill and stall rescue (measuring
  1174ms -> 56ms cold start for a 14MB WAV at 78Mbps). The 2026-08-17 model
  replaced range-streamed WAV playback with full download-to-blob playback so
  WAV tracks cannot stutter.
- Rebuilt the rightmost spectrum with logarithmic 28Hz-18kHz sampling, fast
  attack/slow release, an 84-cell damped physical envelope, and the warm Vangelis
  palette. One reusable gradient replaces per-bar gradients.

### Homepage

- Changed both audio players to `preload="none"`, removing about 380KB of MP3
  traffic from the initial page load.
- Stage WebGL shader creation across animation frames and cache shared shaders.
- Fluid simulation rework (2026-08-09): the field now runs behind the entire
  page scroll instead of stopping past the first viewport, at 60fps with
  frame-rate-independent physics (dt-scaled dissipation, injection, and forces).
  R16F/RG16F render targets halve texture bandwidth, resizes re-project the
  field instead of clearing it and dispose old GPU targets, and WebGL context
  loss recovers in place. A one-way adaptive ladder (pressure iterations, grid
  scale, then a 30fps floor) degrades under sustained overload only. Measured
  full-frame cost (sim + display + finish) at 1280x800 on an M-series iGPU:
  0.01-0.42ms. Work suspends when the tab is hidden; reduced-motion users get a
  single pre-seeded stable frame; unsupported WebGL falls back to a static CSS
  gradient in the same palette. The same fluid layer now also runs behind the
  YNG Music page (2026-08-13), measured there at ~7ms rAF cadence with zero
  missed frames on a 144Hz M-series display.
- Corrected content contrast, control labels, link affordances, and analytics
  protocol handling.

### Montana Gallery

- Added local 320px, 400px, and 640px responsive WebP thumbnails with intrinsic
  dimensions; full S3 originals load only when the lightbox opens.
- Re-encoded thumbnails with WebP method 6 and a visually checked quality level.
- Reserve grid geometry, lazy-load below-fold images, and preload only the LCP
  candidate. The initial mobile payload fell by 71.5% and CLS reached zero.
- Replaced clickable divs with buttons and added dialog, keyboard, and landmark
  semantics.

### Recent changes (2026-12-25)

- Converted the six YNG Music fallback artwork placeholders in
  `public/assets/img/music/` from 1254x1254 PNGs (~14.9 MB total) to 400x400
  WebP files (~150-220 KB total) with explicit image dimensions.
- Fixed the homepage staged WebGL shader compile call in `src/main.js` so
  `requestAnimationFrame` no longer passes a timestamp as `syncCompile=true`.
- Switched homepage audio player waveform bars from layout-triggering `height`
  keyframes to GPU-composited `transform: scaleY(...)` animation and disabled
  the pulse under `prefers-reduced-motion: reduce`.
- Upgraded `./scripts/verify.sh` into a styled offline verification harness that
  mocks `@aws-sdk/client-s3` without `node_modules/`, loads real stylesheets in
  headless Chrome, and checks desktop and 390x844 mobile layouts for zero
  horizontal overflow.

## Next-Stage Work

The largest remaining music-system project is a measured adaptive streaming
pipeline: segmented Opus/AAC renditions, loudness normalization metadata,
bandwidth/ buffer-aware bitrate selection, gapless transitions, resumable range
caching, and field telemetry for startup time, rebuffer ratio, bitrate switches,
listen-through rate, and playback failures. That requires an encoding and manifest
backend; it should be justified with field data rather than added to this static
archive speculatively.

Before the next optimization pass, collect field p75 LCP, CLS, INP, audio startup,
rebuffer ratio, search latency, and visualizer frame-time data by route and device.
Use those measurements to decide between catalog virtualization, API pagination,
and the adaptive streaming pipeline.
