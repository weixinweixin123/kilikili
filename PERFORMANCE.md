# Performance Verification

## Startup and playback on 2026-11-28

The Windows packages use Electron 45.0.0 and the same unpacked build settings.
The reference is commit `b2c91ee`.

| Measurement | Before | After |
| --- | ---: | ---: |
| Startup appearance and playlist preference IPC requests | 16 | 1 |
| Reads of `ui-settings.json` through restoration of the paused view | 25 | 5 |
| Main React component commits during 40 position updates in a 500-track playlist | 40 | 0 |
| Windows `app.asar` size in MB | 61.10 | 29.56 |
| Unpacked Windows application size in MB | 436.25 | 404.71 |

The hidden Electron smoke test used an isolated profile with a local WAV and
verified restored preferences, zoom, playback controls, and taskbar renderer
startup. The renderer comparison used the built-in browser with deterministic
source snapshots. The progress slider and taskbar received all 40 position
updates in both builds.

The settings IPC module owns the renderer's preferences and sends a startup
snapshot. The playback clock updates the progress bar and taskbar directly, and
the lyrics page subscribes to the active line. Android uses the same clock for
its progress and lyrics. Settings, song recognition, lyrics, and inspiration
load when opened. The Windows runtime package carries the built renderer assets
and only the dependencies required by Electron's main process.

## Earlier profiling

Measured on Windows on 2026-11-07. Baseline: commit `d4e519e`, packaged as
`kilikili-netease-20261107-r2`. Optimized measurement candidates:
`kilikili-light-20261107-r3` and `r4`, with identical performance code.
Final release `r5` additionally defers virtual-row focus until scrolling settles.

## Method

`scripts/measure-performance.mjs` launches an isolated profile with 500 local
tracks, real 180-second PCM playback, a deterministic browsing fixture, and a
1250 x 820 content viewport. Each scenario settles for two seconds, then samples
all application processes once per second for five seconds. Each run reports
the median aggregate private memory and CPU usage; the table averages two run
medians per version. No forced garbage collection or working-set trimming is
used. The machine has 32 logical CPUs, approximately 15.7 GiB RAM, and a
high-refresh display.

Memory is aggregate private memory in MiB, not JavaScript heap or the sum of
working sets, which can double-count shared pages. CPU is the sum reported by
Electron's process metrics; it is not a cross-machine benchmark.

| Scenario | Before MiB | After MiB | Reduction | CPU Before / After |
| --- | ---: | ---: | ---: | ---: |
| Startup karaoke | 557.84 | 401.01 | 28.1% | 0.23 / 0.08 |
| 500 tracks, idle | 552.89 | 439.67 | 20.5% | 0.21 / 0.06 |
| 500 tracks, playing | 834.09 | 626.81 | 24.9% | 4.05 / 3.11 |
| Browser visible | 974.07 | 737.79 | 24.3% | 3.07 / 3.12 |
| Browser hidden | 1019.04 | 750.66 | 26.3% | 4.51 / 3.22 |
| Browser hidden for over 30 seconds | 956.68 | 634.03 | 33.7% | 4.62 / 3.47 |
| Minimized, playing | 988.86 | 651.13 | 34.2% | 1.60 / 0.46 |

For playing the 500-track list, main-renderer task time over approximately five
seconds fell from 3131.77 ms to 568.24 ms (81.9%); script time fell from 308.73 ms
to 21.62 ms (93.0%). Visible browsing CPU did not improve. Popup JS heap did not
decrease, although its independent entry no longer loads the main app graph.

## Changes

- Virtualize playlists over 80 visible tracks, preserving selection across the
  full dataset, keyboard navigation, current-song location, and drag ordering.
- Memoize list/queue surfaces and use stable callbacks; avoid recreating metadata
  and queue order on timeline-only updates.
- Mount the listening workspace only after first use.
- Release the non-playing Bilibili browsing renderer after 30 seconds hidden.
  Restore navigation history, active entry, and scroll position on return.
  Never reclaim the playback renderer.
- Load only the nine used NetEase API endpoints. Release its worker after
  30 idle seconds, and recreate it transparently on the next request.
- Retain 40 ms taskbar cursor sampling and prewarmed popup. Bound desktop-window
  enumeration while the pointer is away from the taskbar and preview.
- Bypass inactive loudness processing at unity gain; remove recording-meter
  temporary arrays; deduplicate overlapping saves of the same library snapshot.

## Startup and API Worker

First runs of the newly packaged candidates reached enabled controls in
2771.9 / 2820.8 ms, versus 1073.6 / 1340.2 ms in the baseline benchmark.
A subsequent isolated launch of the same optimized executable took 912.0 ms,
versus 999.4 ms for the baseline worker benchmark. These runs are not enough to
separate cold file scanning, caching, and app startup. No faster-startup claim
is made.

The final `r5` verification run reached enabled controls in 856.7 ms and measured
626.46 MiB during 500-track playback, 643.82 MiB after browser idle release, and
657.05 MiB while minimized. It is a separate confirmation, not included in the
two-run comparison table.

`scripts/measure-netease-worker.mjs` calls the real offline QR-image endpoint in a
fresh temporary directory, checks token bootstrap, waits for idle release, then
calls again. Main-process private memory after API use was 166.83 MiB before
versus 134.75 MiB after; after idle, 144.41 versus 113.79 MiB. First request took
1652.3 versus 254.0 ms. Reopening a released optimized worker took 202.3 ms,
versus 28.9 ms for the still-live baseline worker. This is an explicit
memory/latency tradeoff; active requests prevent idle release.

## Reproduce

Set `KILIKILI_PLAYWRIGHT_PATH` to an installed Playwright module and
`KILIKILI_ELECTRON_PATH` to the packaged executable. Run:

```powershell
node scripts/measure-performance.mjs baseline-1
$env:KILIKILI_VERIFY_OPTIMIZATIONS = '1'
node scripts/measure-performance.mjs optimized-1
node scripts/measure-netease-worker.mjs worker-optimized
```

Run baseline and optimized builds separately with fresh profiles. Keep trace
and CSS probe flags unset for measurements. JSON results and optional traces
are written under ignored `output/playwright/performance/`.

These fixture measurements do not promise a fixed memory footprint for live
Bilibili pages, different GPUs/displays, or long recording mixes. Chromium,
decoding, audio capture, and retained recording tracks remain substantial
consumers. User data and running older releases are not modified by the tests.

## Regression Coverage

- 237 unit tests pass, including recording lifecycle, mixing, audio processing,
  worker races, browser reclamation, persistence, and taskbar behavior.
- Packaged UI verification passes for playlist management, drag/drop and trash
  (`r4`); current-song location, frozen toolbar, release-only seek, pause on
  leaving video, real captured loudness/volume/mute/pitch, NetEase, and taskbar
  popup (`r5`).
- `r5` verifies bounded 500-track DOM, full-data selection and keyboard
  navigation, long-distance drag, actual renderer disposal, history/scroll
  restoration, and uninterrupted real local playback.
- Real NetEase search, playlist metadata and QR-image requests pass without
  logging into or changing the user's account.
- Build and production dependency audit pass (zero reported vulnerabilities).
  Packaged runtime files and notices match the source files.
- Taskbar tests exercise the native DWM hook with simulated cursor-sensor
  results, button dwell, seek, volume, minimized controls, and layout. Physical
  pointer hover over the Windows taskbar was not reverified in this final run.
  A long real-microphone recording/mix was not repeated; its lifecycle and
  export tests pass.

## Follow-Up: Current Feature Set (2026-11-07)

This comparison is separate from the older measurements above. The baseline
is `kilikili-popup-toggle-20261107-r1`, with all current account, lyric, playlist
and popup features. The runtime candidate is `kilikili-performance-20261107-r1`.
The delivery build, `kilikili-performance-20261107-r2`, has identical active
renderer assets and the five changed Electron modules, verified byte for byte.
It additionally excludes accumulated obsolete build assets.

### Runtime Changes

- Cache popup state while hidden, but do not send it to the renderer. Publish
  the latest snapshot on the native window show event. Retain prewarming,
  appearance delays, native hover detection frequency and topmost behavior.
- Deduplicate complete, identical source snapshots. Keep the 350 ms media
  polling interval and all-frame source selection. Every metadata, playback,
  buffering, navigation and error field participates in comparison. Reset on
  source reset, renderer lifecycle and a new renderer subscription, including
  subscriptions made while paused.
- Memoize playlist navigation, the NetEase page's stable callback props, trash
  and comments. Event callbacks retain the latest library and selection state.
- Memoize timed lyric content independently from the live playback clock;
  preserve timed highlights, smooth following, search and click-to-seek.
- Avoid unchanged cache-index writes on release, sweep and absent invalidation.
  Keep LRU use timestamps, pinned-file discard persistence, startup repair and
  external-file validation. Trimming uses a running byte total rather than
  repeatedly reducing the entire index.

### Measurements

Fresh-profile runs were ordered baseline 1, candidate 1, baseline 2, candidate 2.
General fixtures use `scripts/measure-performance.mjs` with
`KILIKILI_VERIFY_OPTIMIZATIONS=1` for both versions. Content fixtures use
`scripts/measure-content-performance.mjs`: 40 sidebar playlists, 1,500 timed
lyric lines, 50 long comments and 500 trash entries, with real PCM playback.
The table averages two approximately five-second content samples per version.
These are main-renderer script execution times, not frame times or total CPU.

| Playing Surface | Before Script ms | After Script ms | Reduction |
| --- | ---: | ---: | ---: |
| 40 sidebar playlists | 40.74 | 23.98 | 41.1% |
| 1,500 lyric lines | 100.40 | 34.39 | 65.7% |
| Lyrics plus 50 comments | 103.05 | 33.83 | 67.2% |
| 500 trash entries | 192.79 | 22.33 | 88.4% |

Both general runs recorded 14 hidden-popup state messages per roughly five
seconds of playback before optimization and zero afterwards. Paused source
messages likewise fell from 14 to zero. Playing source messages remained 14;
polling and playback timeline resolution were not reduced. The harness also
checks that a newly subscribed listener receives the unchanged paused state.
Unit tests separately cover live popup updates and immediate fresh state on
showing, source changes, hide/reset and reopening.

Ordinary 500-track playback did not show a meaningful aggregate memory or CPU
improvement: mean private memory was 671.55 versus 675.67 MiB, and CPU was
3.35 versus 3.35 in the existing Electron metric. Minimized-playback CPU
averaged 0.415 versus 0.344, while private memory was 647.79 versus 640.71 MiB.
Rendering/painting and GPU work still dominate visible playback. No broad
memory-reduction or startup-speed claim is made. Candidate first launch took
2812.6 ms and its warmed launch 844.2 ms; baseline launches took 934.8/890.3 ms.

Raw results are under `output/playwright/performance/`:
`before-current-{1,2}.json`, `after-current-{1,2}.json`,
`before-content-{1,2}.json` and `after-content-{1,2}.json`.
To reproduce content measurements, select the executable as above and run
`node scripts/measure-content-performance.mjs <result-name>`.

### Package Size

Historical hashed JS/CSS bundles had accumulated in generated `dist/assets`
and were included in releases. The `prebuild` step now cleans only the
project's generated `dist` directory, refusing symlinked or redirected output.
It does not touch source files, profiles, downloads or earlier release folders.
The fresh build contains 11 current assets totaling 592,467 bytes. All current
assets and the Electron changes match the measured runtime candidate. The
intermediate r1 installation can be discarded; its raw measurements remain,
and the final r2 executable is used for packaged regression checks.

| Unpacked Installation | Bytes | MiB |
| --- | ---: | ---: |
| Previous delivered build | 488,102,835 | 465.49 |
| Clean performance build r2 | 433,623,417 | 413.54 |
| Saved | 54,479,418 | 51.96 |

The complete installation is 11.16% smaller. No Chromium runtime, codecs,
locales, current artwork, fonts or current audio processing code was removed.

### Verification Scope

312 unit tests and the production build pass. Measurements also verify
long-list bounded rendering, full-list selection, keyboard navigation,
long-distance drag, current-song location, browser disposal/history/scroll
restoration, continuous playback and paused-state resubscription.
Source popup integration passes release-only seek without snapback, output
volume/mute, minimized controls, collection, timing and the enable switch.
All eight final-package UI regressions pass: taskbar popup, NetEase content,
settings, playlist drag, playlist trash, NetEase integration, track location
and Bilibili comments. Results and screenshots stay in
`output/playwright/`. No real user account or profile is modified. Long
microphone recording/export and physical pointer hover on the taskbar were
not repeated in this pass; unit coverage and simulated native hover checks
remain in place.
