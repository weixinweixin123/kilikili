# Performance Verification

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
