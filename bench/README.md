# Benchmark harness

Dev-only. Measures relative render and CPU cost of Dobble Mint on desktop, so each fix for
[#34](https://github.com/hrpatel/dobble-mint/issues/34) is justified by data. Nothing here ships
with the site, and the site stays dependency-free.

**Limits.** Desktop numbers show relative cost only. They do not measure phone heat; take a manual
iPhone recording (Safari Web Inspector Timelines) at the start and end of the work.

## Setup

```sh
cd bench
npm install
npx playwright install chromium webkit
```

## Run

```sh
# Compare variants in one session. Runs alternate between variants, so drift hits both equally.
node run.js --variants baseline=,nofilter=nofilter --runs 3
node compare.js baseline nofilter       # median table with noise and a verdict

node run.js --label baseline            # a single label (about 20 min for everything)
```

Variants are `label=toggle+toggle` and comma separated; an empty toggle list is the unmodified site.
To compare two commits, run each with its own label, but expect the session drift described below.

Results land in `bench/results/<label>/<engine>__<scenario>__r<N>.json` (git-ignored). Run one
label at a time: CPU is read from `ps`, so parallel runs contaminate each other.

Options: `--engines chromium,webkit`, `--scenarios game-7,designer-scroll-11`, `--runs 3`,
`--throttle 4` (Chromium CPU slowdown), `--toggles nofilter,nobackdrop,timer10hz`,
`--variants a=,b=nofilter`, `--out DIR`,
`--gameSeconds 60`, `--idleSeconds 10`, `--scrollSeconds 10`, `--tapMs 1000`, `--dpr 3`,
`--frames 1`, `--trace 0`, `--screenshots`.

## Scenarios

Fixed seed (4242), animals theme, circle cards, ring layout, size variance 12, spin 90 (all pinned in
the URL, since the app randomizes size and spin on load otherwise), 390x844 viewport at dpr 3 with touch, URL hash driven.

| Name | What it does |
|---|---|
| `designer-idle-7`, `designer-idle-11` | Load the designer, wait 10 s |
| `designer-scroll-7`, `designer-scroll-11` | Scroll the full card grid over 10 s |
| `game-7`, `game-11` | Solo game, taps the one matching symbol every second for 60 s |

## Metrics

- **Chromium:** CDP `Performance.getMetrics` deltas (`TaskDuration`, `ScriptDuration`,
  `LayoutDuration`, `RecalcStyleDuration`, counts) and a trace summary (`Paint`, `PrePaint`,
  `Layerize`, `Raster`, `Composite`, in ms). CPU is throttled 4x so differences are measurable.
- **WebKit** (same engine family as iOS Brave): process CPU from `ps`. WebKit cannot be throttled,
  and does not support `longtask` timing.
- **Both:** `cpuPercent` (all browser processes, 100 = one core), `domNodes`, `loadMs`.
  With `--frames 1`: `fps`, `frameGapP95Ms`, `framesOver50ms`.

## Known quirks

- `cpuPercent` is `null` for Chromium when throttled. Measured: the same idle designer reads
  about 80% CPU at 4x throttle and 0.4% unthrottled, so the throttle inflates it. Use `TaskDuration`
  there, or run `--throttle 1` for CPU.
- `--frames 1` runs a `requestAnimationFrame` counter that forces a frame every 16 ms. It cost
  about 4% CPU on an idle Chromium page and hides the effect of the `timer10hz` toggle. Keep it
  off for CPU runs and use it in a separate pass for frame stats.
- Tracing adds overhead. It is the same in baseline and candidate, so comparisons hold.

## Toggles

Applied by the script with no source edits, one suspect each:

| Toggle | Effect |
|---|---|
| `nofilter` | `filter: none` everywhere (card drop shadows) |
| `nobackdrop` | `backdrop-filter: none` everywhere (sticky header, results overlay) |
| `timer10hz` | Slows the game timer's `requestAnimationFrame` loop to 10 Hz |

## Noise floor

`compare.js` prints the run-to-run coefficient of variation (CV%) and calls a change `better` or
`WORSE` only when it exceeds twice the noise and 5%. Otherwise it says `noise`. To check the floor,
run two identical variants (`--variants a=,b=`) and compare them.

Measured on one Mac by running the identical unmodified site as two variants,
interleaved, 3 runs each (`--variants a=,b=`). No false positives in the four metrics below (scroll-7 and game-7 only).

| Metric | Run-to-run CV |
|---|---|
| Chromium `TaskDuration`, scroll | about 2% |
| Chromium `TaskDuration`, game | about 15% |
| WebKit `cpuPercent`, scroll | about 14% |
| WebKit `cpuPercent`, game | about 50% |

Use more runs (`--runs 5` or more) to detect small changes, mainly for WebKit game scenarios.
Idle scenarios are near zero and too small to compare.

**Do not compare labels from separate sessions.** Two sequential runs of the same code differed
by up to 39% in Chromium (`TaskDuration`, game-7: 3142 ms vs 1919 ms), with low spread inside
each run. The cause is unconfirmed (machine state or load is the likely one). Interleaved variants of the same
code agreed, so use them.
