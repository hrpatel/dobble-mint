#!/usr/bin/env node
// Usage: node compare.js <baselineLabel> <candidateLabel> [resultsDir]
// Prints median per metric for each engine and scenario, the change, and the run-to-run noise (CV%).
'use strict';

const fs = require('fs');
const path = require('path');

const [base, cand, dirArg] = process.argv.slice(2);
if (!base || !cand) { console.error('Usage: node compare.js <baseline> <candidate> [resultsDir]'); process.exit(1); }
const dir = path.resolve(dirArg || path.join(__dirname, 'results'));

// Lower is better for all of these. Shown only when the run recorded them.
const METRICS = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'cpuPercent', 'framesOver50ms'];
const TRACE = ['Paint', 'PrePaint', 'Layerize', 'Raster', 'Composite'];

function load(label) {
  const groups = {};
  const d = path.join(dir, label);
  for (const f of fs.readdirSync(d).filter(x => x.endsWith('.json'))) {
    const r = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
    const key = `${r.engine} ${r.scenario}`;
    (groups[key] ||= []).push(r.metrics);
  }
  return groups;
}

const values = (runs, name) => runs.map(m => (TRACE.includes(name) ? m.traceMs && m.traceMs[name] : m[name]))
  .filter(v => typeof v === 'number');
const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const cv = a => {
  if (a.length < 2) return NaN;
  const mean = a.reduce((x, y) => x + y, 0) / a.length;
  if (!mean) return 0;
  return 100 * Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / (a.length - 1)) / mean;
};

const A = load(base), B = load(cand);
const rows = [['engine scenario', 'metric', 'baseline', 'candidate', 'change', 'noise CV%', 'verdict']];
for (const key of Object.keys(A).sort()) {
  if (!B[key]) continue;
  for (const name of [...METRICS, ...TRACE]) {
    const a = values(A[key], name), b = values(B[key], name);
    if (!a.length || !b.length) continue;
    const ma = median(a), mb = median(b);
    const change = ma ? 100 * (mb - ma) / ma : 0;
    const noise = Math.max(cv(a) || 0, cv(b) || 0);
    const verdict = Math.min(a.length, b.length) < 2 ? 'n<2' : Math.abs(ma) < 1 && Math.abs(mb) < 1 ? '-' : Math.abs(change) > 2 * noise && Math.abs(change) >= 5 ? (change < 0 ? 'better' : 'WORSE') : 'noise';
    rows.push([key, name, ma.toFixed(1), mb.toFixed(1), `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`, noise.toFixed(1), verdict]);
  }
}
const widths = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i]).length)));
for (const r of rows) console.log(r.map((c, i) => String(c).padEnd(widths[i])).join('  '));
