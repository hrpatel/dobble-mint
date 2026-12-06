#!/usr/bin/env node
// Desktop benchmark for Dobble Mint. See README.md for usage and limits.
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium, webkit } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SEED = 4242;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const SCENARIOS = {
  'designer-idle-7': { kind: 'idle', order: 7 },
  'designer-idle-11': { kind: 'idle', order: 11 },
  'designer-scroll-7': { kind: 'scroll', order: 7 },
  'designer-scroll-11': { kind: 'scroll', order: 11 },
  'game-7': { kind: 'game', order: 7 },
  'game-11': { kind: 'game', order: 11 },
};

// Each toggle disables one suspect from #34 without editing source.
const TOGGLES = {
  nofilter: 'filter:none !important;',
  nobackdrop: 'backdrop-filter:none !important;-webkit-backdrop-filter:none !important;',
  timer10hz: null, // handled by the rAF wrapper in INIT_SCRIPT
};

function parseArgs(argv) {
  const o = {
    label: 'run', engines: ['chromium', 'webkit'], scenarios: Object.keys(SCENARIOS), runs: 3,
    throttle: 4, toggles: [], gameSeconds: 60, idleSeconds: 10, scrollSeconds: 10, tapMs: 1000,
    dpr: 3, variants: null, frames: 0, trace: 1, screenshots: false, out: path.join(__dirname, 'results'),
  };
  for (let i = 2; i < argv.length; i++) {
    const [k, inline] = argv[i].replace(/^--/, '').split('=');
    const v = inline !== undefined ? inline : argv[i + 1];
    const takesValue = k !== 'screenshots';
    if (takesValue && inline === undefined) i++;
    if (k === 'label') o.label = v;
    else if (k === 'engines') o.engines = v.split(',');
    else if (k === 'scenarios') o.scenarios = v.split(',');
    else if (k === 'toggles') o.toggles = v ? v.split(',') : [];
    else if (k === 'screenshots') o.screenshots = true;
    else if (k === 'variants') o.variants = v.split(',').map(x => { const [head, t = ''] = x.split('='); const [label, root] = head.split('@'); return { label, root: root ? path.resolve(root) : ROOT, toggles: t ? t.split('+') : [] }; });
    else if (k === 'out') o.out = path.resolve(v);
    else if (k in o && typeof o[k] === 'number') o[k] = Number(v);
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  for (const s of o.scenarios) if (!SCENARIOS[s]) throw new Error(`Unknown scenario: ${s}`);
  const variants = o.variants || [{ label: o.label, root: ROOT, toggles: o.toggles }];
  for (const t of variants.flatMap(x => x.toggles)) if (!(t in TOGGLES)) throw new Error(`Unknown toggle: ${t}`);
  o.variants = variants;
  return o;
}

function serve(root) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split(/[?#]/)[0]);
    const file = path.join(root, rel.endsWith('/') ? `${rel}index.html` : rel);
    if (!file.startsWith(root) || file.startsWith(__dirname)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }).end(buf);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Runs before page scripts. Captures native rAF for our own counter, optionally slows the timer loop.
function initScript({ timer10hz, frames }) {
  return `(() => {
    window.__benchFrames = ${frames ? 'true' : 'false'};
    const nativeRaf = window.requestAnimationFrame.bind(window);
    window.__bench = { frames: 0, gaps: [], longtasks: 0, events: [] };
    let last = 0;
    const count = t => {
      if (last) window.__bench.gaps.push(t - last);
      last = t; window.__bench.frames++;
      nativeRaf(count);
    };
    window.__benchStart = () => { window.__bench = { frames: 0, gaps: [], longtasks: 0, events: [] }; last = 0; if (window.__benchFrames) nativeRaf(count); };
    try {
      new PerformanceObserver(l => { window.__bench.longtasks += l.getEntries().length; }).observe({ entryTypes: ['longtask'] });
    } catch (e) { /* longtask unsupported (WebKit) */ }
    try {
      new PerformanceObserver(l => {
        for (const e of l.getEntries()) window.__bench.events.push(e.duration);
      }).observe({ type: 'event', durationThreshold: 16, buffered: false });
    } catch (e) { /* event timing unsupported */ }
    ${timer10hz ? `window.requestAnimationFrame = cb => String(cb).includes("'timer'")
      ? setTimeout(() => nativeRaf(cb), 100) : nativeRaf(cb);` : ''}
  })();`;
}

function styleFor(toggles) {
  const css = toggles.map(t => TOGGLES[t]).filter(Boolean).map(rule => `*,*::before,*::after{${rule}}`).join('');
  return css;
}

/** Cumulative CPU seconds of every process under the Playwright browser cache. */
function cpuSeconds() {
  const out = execFileSync('ps', ['-axo', 'time=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 });
  let total = 0;
  for (const line of out.split('\n')) {
    if (!line.includes('ms-playwright')) continue;
    const m = line.trim().match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s/);
    if (!m) continue;
    total += (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]);
  }
  return total;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };

async function scenarioWork(page, sc, opts) {
  if (sc.kind === 'idle') {
    await sleep(opts.idleSeconds * 1000);
  } else if (sc.kind === 'scroll') {
    const steps = opts.scrollSeconds * 10;
    for (let i = 1; i <= steps; i++) {
      await page.evaluate(f => window.scrollTo(0, f * (document.documentElement.scrollHeight - innerHeight)), i / steps);
      await sleep(100);
    }
  } else {
    const end = Date.now() + opts.gameSeconds * 1000;
    let taps = 0;
    while (Date.now() < end) {
      const target = await page.evaluate(() => {
        const ids = slot => [...document.querySelectorAll(`[data-slot="${slot}"] .symbol`)];
        const center = ids('center');
        const mine = new Set(ids('p0').map(s => s.dataset.symbol));
        const hit = center.find(s => mine.has(s.dataset.symbol));
        if (!hit) return null;
        const r = hit.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
      if (!target) break; // results screen
      await page.touchscreen.tap(target.x, target.y);
      taps++;
      await sleep(opts.tapMs);
    }
    return { taps };
  }
  return {};
}

async function runOne(browserType, engine, name, runIndex, base, opts) {
  const sc = SCENARIOS[name];
  const browser = await browserType.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: opts.dpr, hasTouch: true, isMobile: engine === 'chromium',
  });
  await context.addInitScript(initScript({ timer10hz: opts.toggles.includes('timer10hz'), frames: opts.frames }));
  const page = await context.newPage();
  const css = styleFor(opts.toggles);
  if (css) await context.addInitScript(`document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.appendChild(s);});`);

  let cdp = null;
  if (engine === 'chromium') {
    cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    if (opts.throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.throttle });
  }

  // Pin every setting: without size and spin in the URL the app randomizes them on each load
  const hash = `order=${sc.order}&theme=animals&shape=circle&layout=ring&size=12&spin=90&seed=${SEED}`;
  const buildStart = Date.now();
  await page.goto(`${base}/index.html#${hash}`, { waitUntil: 'load' });
  await page.waitForSelector('#card-grid svg', { timeout: 60000 });
  const loadMs = Date.now() - buildStart;

  if (sc.kind === 'game') {
    await page.click('#play-btn');
    await page.waitForSelector('#start-btn', { state: 'visible' });
    await page.click('#start-btn');
    await page.waitForSelector('#board:not(.hidden) [data-slot="center"] svg');
  }
  await sleep(1000); // settle layout, fonts, deferred work

  if (opts.screenshots && runIndex === 0) {
    const dir = path.join(opts.out, opts.label, 'shots');
    fs.mkdirSync(dir, { recursive: true });
    await page.addStyleTag({ content: '#timer{visibility:hidden !important}' });
    await page.screenshot({ path: path.join(dir, `${engine}__${name}.png`) });
  }

  const m0 = cdp ? (await cdp.send('Performance.getMetrics')).metrics : null;
  if (engine === 'chromium' && opts.trace) await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc', 'gpu'] });
  await page.evaluate(() => window.__benchStart());
  const cpu0 = cpuSeconds();
  const t0 = Date.now();

  const extra = await scenarioWork(page, sc, opts);

  const wallS = (Date.now() - t0) / 1000;
  const cpuS = cpuSeconds() - cpu0;
  const bench = await page.evaluate(() => window.__bench);
  const metrics = {
    wallSeconds: +wallS.toFixed(2),
    // All browser processes, 100 = one core. CDP throttling inflates this (renderer spins), so skip it then.
    cpuPercent: engine === 'chromium' && opts.throttle > 1 ? null : +(100 * cpuS / wallS).toFixed(1),
    fps: +(bench.frames / wallS).toFixed(1),
    frameGapP95Ms: +pct(bench.gaps, 0.95).toFixed(1),
    framesOver50ms: bench.gaps.filter(g => g > 50).length,
    longTasks: bench.longtasks,
    slowEvents: bench.events.length,
    slowEventMaxMs: bench.events.length ? Math.max(...bench.events) : 0,
    loadMs,
    domNodes: await page.evaluate(() => document.getElementsByTagName('*').length),
    ...extra,
  };

  if (cdp) {
    const m1 = (await cdp.send('Performance.getMetrics')).metrics;
    const val = (list, n) => (list.find(x => x.name === n) || { value: 0 }).value;
    for (const n of ['LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration']) {
      metrics[n] = +((val(m1, n) - val(m0, n)) * 1000).toFixed(1); // ms
    }
    for (const n of ['LayoutCount', 'RecalcStyleCount']) metrics[n] = val(m1, n) - val(m0, n);
    const buf = opts.trace ? await browser.stopTracing() : null;
    const events = buf ? JSON.parse(buf.toString()).traceEvents || [] : [];
    const sumDur = names => +(events.filter(e => e.ph === 'X' && names.includes(e.name))
      .reduce((s, e) => s + e.dur, 0) / 1000).toFixed(1);
    metrics.traceMs = {
      Paint: sumDur(['Paint']),
      PrePaint: sumDur(['PrePaint']),
      Layerize: sumDur(['Layerize']),
      Raster: sumDur(['RasterTask']),
      Composite: sumDur(['CompositeLayers', 'Commit']),
    };
  }

  await browser.close();
  return { label: opts.label, engine, scenario: name, run: runIndex, throttle: engine === 'chromium' ? opts.throttle : 1,
    toggles: opts.toggles, dpr: opts.dpr, seed: SEED, metrics };
}

(async () => {
  const opts = parseArgs(process.argv);
  const servers = new Map();
  for (const v of opts.variants) if (!servers.has(v.root)) servers.set(v.root, await serve(v.root));
  const types = { chromium, webkit };
  // Variants alternate within each run so session-level drift hits all of them equally.
  try {
    for (const engine of opts.engines) {
      for (const name of opts.scenarios) {
        for (let r = 0; r < opts.runs; r++) {
          for (const v of opts.variants) {
            const vopts = { ...opts, label: v.label, toggles: v.toggles };
            const dir = path.join(opts.out, v.label);
            fs.mkdirSync(dir, { recursive: true });
            const result = await runOne(types[engine], engine, name, r, `http://127.0.0.1:${servers.get(v.root).address().port}`, vopts);
            fs.writeFileSync(path.join(dir, `${engine}__${name}__r${r}.json`), `${JSON.stringify(result, null, 2)}\n`);
            const m = result.metrics;
            console.log(`${v.label} ${engine} ${name} r${r}: cpu ${m.cpuPercent}% task ${m.TaskDuration ?? '-'}ms fps ${m.fps}`);
          }
        }
      }
    }
  } finally {
    for (const server of servers.values()) server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
