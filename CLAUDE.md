# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Dobble Mint is a static single page (`index.html`) that designs Spot It (Dobble) cards, exports them to PDF, and plays games with them. The site has no build step, package manager, or linter. Runtime dependencies are jsPDF, loaded from a CDN `<script>` tag (with SRI) in `index.html`, and Google Fonts, imported in `css/style.css`. Published via GitHub Pages at https://hrpatel.github.io/dobble-mint/.

`bench/` is a dev-only npm + Playwright benchmark harness; see `bench/README.md`. Nothing there ships with the site.

## Commands

- Run: open `index.html` directly, or serve the folder (e.g. `python3 -m http.server`).
- Unit tests (Node's built-in runner, no install): `node --test "tests/*.test.js"`
- Single test: `node --test --test-name-pattern="locks only" "tests/*.test.js"`

`tests/load.js` runs the browser scripts in a shared `vm` context; wrap values from it in `plain()` before `deepStrictEqual`, since VM-realm arrays fail cross-realm prototype checks. DOM modules are checked by hand in a browser.

## Architecture

Each file in `js/` is a classic script exposing one global IIFE module. No ES modules; script order in `index.html` is the dependency order, with `app.js` last (it initializes `SpotItPlay` and routes).

Non-obvious constraints:

- `SpotItMath` supports prime orders only; prime powers (4, 8, 9) would need GF(p^k) arithmetic. The raw projective-plane construction groups cards sharing symbol 0 first, which is why `shuffleDeck` exists.
- `openmoji.js` is generated — do not edit. Regenerate with `node scripts/build-openmoji.js` (pinned to openmoji@17.0.0). The artwork is CC BY-SA 4.0: keep the credit in the panel and under the last PDF card.
- `SpotItPDF` rasterizes through canvas deliberately: vector SVG-to-PDF breaks emoji. Match highlights must stay in CSS (not SVG attributes), because PDF serializes the SVG without page CSS.
- `SpotItDeck` owns URL parsing/serialization. The URL stores the user's preferred theme, not the fallback. A new setting needs `DEFAULTS`, `parse()`, `serialize()`, a `syncControls()` line, and its control binding. Reset deliberately clears the hash until the next change. `margin` in app state is internal and not serialized.
- `SpotItApp` passes the game a host (`getDeck`, `setOrder`, `exit`). `view=play` pushes a `{ fromDesigner: true }` history entry, so Back, the game logo, and "Edit this deck" return with `history.back()` when that entry exists (else `replaceState`). Leaving the game keeps the current deck; designer scroll positions are saved and restored around the game.
- `SpotItGame` ("Tower"), `SpotItBluff` ("Mint Bluff"), `SpotItSolitaire` ("Pyramid"), and `SpotItChain` ("Chain") contain rules with no DOM access. The Bluff UI log must not reveal `truth` for accepted claims. `summary().stats` is lazy because the HUD polls it. Chain rejects a next card whose shared symbol was already used and loses when no legal move remains.
- `SpotItStats` renders time-per-card stats for Tower and Pyramid, and summary facts/charts for Mint Bluff; it skips entries without data.
- `SpotItPlay` renames cloned clip-path ids (`clip-N` → `play-clip-N`), since duplicate ids resolve to the hidden designer copy.

### Reproducibility

One PRNG seeded from `state.seed` drives symbol shuffling and all per-card layout randomness in a fixed sequence inside `SpotItDeck.build()`. The game deals from a separate PRNG with the same seed, so the first deal is reproducible from a link. `renderCard()` consumes `prng()` for size and angle even when those options are off, so toggling them does not reshuffle other cards. Preserve that call order when changing the renderer.

## Work tracking

All work (features, bugs, ideas, docs) is tracked as GitHub issues at https://github.com/hrpatel/dobble-mint/issues, labeled by type. Check there before starting new work, and file an issue instead of leaving notes or TODO files in the repo.

## GitHub access

Use the `gh` CLI for every GitHub operation (issues, PRs, labels, releases, repo views, API calls) instead of raw `git` plumbing or the web UI. `gh` is authenticated over HTTPS, so do not rely on SSH keys. Local-only work (`git add`, `git commit`, `git diff`, `git log`) stays in `git`.
