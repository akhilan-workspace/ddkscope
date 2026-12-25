#!/usr/bin/env node
/* DDKScope validation: synthetic "pa-pa-pa" / "pa-ta-ka" with known syllable times, across noise,
 * reverberation and transients; v1.0 and v2 detectors run on identical audio.
 * Usage: node validation/run.js [--seeds 8] [--check]   Writes validation/results.json + RESULTS.md. */
'use strict';
const fs = require('fs'), path = require('path');
const C = require('../core.js'); const { analyzeV1 } = require('./legacy_v1.js');
const args = process.argv.slice(2), SEEDS = +(args[args.indexOf('--seeds') + 1] || 0) || 8, CHECK = args.includes('--check');
const CONDS = [
  { key: 'clean', label: 'Quiet room (white noise, 35 dB SNR)', p: { noise: 'white', snrDb: 35 } },
  { key: 'pink20', label: 'Fan/traffic noise (pink, 20 dB)', p: { noise: 'pink', snrDb: 20 } },
  { key: 'babble15', label: 'Talkers nearby (babble, 15 dB)', p: { noise: 'babble', snrDb: 15 } },
  { key: 'babble10rev', label: 'Babble 10 dB + reverberant room (T60 0.5 s)', p: { noise: 'babble', snrDb: 10, t60: 0.5 } },
  { key: 'cough', label: 'Quiet room + a cough after the run', p: { noise: 'white', snrDb: 30, transient: 'cough' } },
  { key: 'click', label: 'Quiet room + a mic click before the run', p: { noise: 'white', snrDb: 30, transient: 'click' } },
];
const f = (v, d = 1) => v == null || !isFinite(v) ? '—' : v.toFixed(d);
const rows = [];
// underlying (generating) rate: mean interval = isi0 · (1 + drift/2)
const nominal = sc => sc.rate / (1 + (sc.drift || 0) / 2);
for (const [sk, sc] of Object.entries(C.SCENARIOS)) for (const cd of CONDS) for (let s = 0; s < SEEDS; s++) {
  const syn = C.synthesize(Object.assign({}, sc, cd.p, { seed: 101 + s * 31 + sk.length * 977 }));
  const v2 = C.analyze(syn.x, syn.fs, { task: sc.task }), v1 = analyzeV1(syn.x, syn.fs);
  const m2 = C.matchToTruth(v2.peaks.map(p => p.onset), syn.truth.onsets), m1 = C.matchToTruth(v1.times, syn.truth.onsets);
  rows.push({ sk, cond: cd.key, truth: syn.truth,
    v1: { f1: m1.f1, valid: v1.valid, rateErr: v1.rate ? (v1.rate - syn.truth.rate) / syn.truth.rate * 100 : NaN, cvErr: v1.cv != null ? v1.cv - syn.truth.cv : NaN, decPct: v1.decrement },
    v2: { f1: m2.f1, valid: v2.valid, rateErr: v2.rate ? (v2.rate - syn.truth.rate) / syn.truth.rate * 100 : NaN, cvErr: v2.cv != null ? v2.cv - syn.truth.cv : NaN,
      decDb: v2.decrementDb, decPct: v2.decrementPct, rateCov: v2.rateCI ? (v2.rateCI[0] <= nominal(sc) && nominal(sc) <= v2.rateCI[1]) : false, tri: v2.tripletIndex } });
}
// noise-only / silence rejection
const rej = { v1: 0, v2: 0, n: 0 };
for (let s = 0; s < 20; s++) for (const type of ['white', 'babble']) {
  const syn = C.synthesize({ n: 3, rate: 1, seed: 900 + s, noise: type, snrDb: -60 }); // speech 60 dB below noise = noise only
  rej.n++; if (!C.analyze(syn.x, syn.fs).valid) rej.v2++; if (!analyzeV1(syn.x, syn.fs).valid) rej.v1++;
}
const agg = (sel, fn) => { const v = rows.filter(sel).map(fn).filter(Number.isFinite); return { mean: C.mean(v), median: C.median(v), mabs: C.median(v.map(Math.abs)), n: v.length }; };
const byCond = CONDS.map(cd => ({ cond: cd.label,
  v1f1: agg(r => r.cond === cd.key, r => r.v1.f1).mean, v2f1: agg(r => r.cond === cd.key, r => r.v2.f1).mean,
  v1rate: agg(r => r.cond === cd.key, r => r.v1.rateErr).mabs, v2rate: agg(r => r.cond === cd.key, r => r.v2.rateErr).mabs,
  v1cv: agg(r => r.cond === cd.key, r => r.v1.cvErr).mabs, v2cv: agg(r => r.cond === cd.key, r => r.v2.cvErr).mabs,
  v1valid: rows.filter(r => r.cond === cd.key && r.v1.valid).length / rows.filter(r => r.cond === cd.key).length,
  v2valid: rows.filter(r => r.cond === cd.key && r.v2.valid).length / rows.filter(r => r.cond === cd.key).length }));
const byScen = Object.entries(C.SCENARIOS).map(([k, sc]) => ({ scen: sc.label, trueRate: C.mean(rows.filter(r => r.sk === k).map(r => r.truth.rate)), trueCv: C.mean(rows.filter(r => r.sk === k).map(r => r.truth.cv)),
  v1f1: agg(r => r.sk === k, r => r.v1.f1).mean, v2f1: agg(r => r.sk === k, r => r.v2.f1).mean,
  v1rate: agg(r => r.sk === k, r => r.v1.rateErr).mabs, v2rate: agg(r => r.sk === k, r => r.v2.rateErr).mabs,
  v1cv: agg(r => r.sk === k, r => r.v1.cvErr).mabs, v2cv: agg(r => r.sk === k, r => r.v2.cvErr).mabs }));
const hypo = rows.filter(r => r.sk === 'hypo'), smr = rows.filter(r => r.sk === 'smr'), amr = rows.filter(r => r.sk !== 'smr');
const summary = {
  f1: { v1: C.mean(rows.map(r => r.v1.f1)), v2: C.mean(rows.map(r => r.v2.f1)) },
  rateCoverage: rows.filter(r => r.v2.rateCov).length / rows.length,
  hypo: { trueDb: 8, truePct: hypo[0].truth.decrementPct, v2DbMedian: C.median(hypo.map(r => r.v2.decDb)), v2DbMabs: C.median(hypo.map(r => Math.abs(r.v2.decDb - 8))), v1PctMedian: C.median(hypo.map(r => r.v1.decPct)), v2PctMedian: C.median(hypo.map(r => r.v2.decPct)) },
  triplet: { smrMedian: C.median(smr.map(r => r.v2.tri)), smrAbove05: smr.filter(r => r.v2.tri > 0.5).length / smr.length },
  rejection: { v1: rej.v1 / rej.n, v2: rej.v2 / rej.n, n: rej.n },
  runs: rows.length, seeds: SEEDS,
};
fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify({ generated: new Date().toISOString(), coreVersion: C.VERSION, summary, byCond, byScen }, null, 1));
let md = `# DDKScope validation results\n\nGenerated by \`node validation/run.js --seeds ${SEEDS}\` (core v${C.VERSION}): ${rows.length} synthetic recordings ` +
  `(${Object.keys(C.SCENARIOS).length} speaking patterns × ${CONDS.length} recording conditions × ${SEEDS} seeds), each with known syllable times. v1.0 and v2 analyse identical audio. ` +
  `Syllable F1: a detection is correct if it falls inside a true syllable's span (each syllable counted once). Errors are medians of absolute error.\n\n` +
  `## By recording condition\n\n| Condition | Syllable F1 v1 → v2 | Rate error v1 → v2 | Interval CV error (points) v1 → v2 | Valid result v1 → v2 |\n|---|---|---|---|---|\n`;
for (const c of byCond) md += `| ${c.cond} | ${f(c.v1f1, 3)} → ${f(c.v2f1, 3)} | ${f(c.v1rate, 2)}% → ${f(c.v2rate, 2)}% | ${f(c.v1cv)} → ${f(c.v2cv)} | ${f(c.v1valid * 100, 0)}% → ${f(c.v2valid * 100, 0)}% |\n`;
md += `\n## By speaking pattern\n\n| Pattern | True rate (/s) | True CV | F1 v1 → v2 | Rate error v1 → v2 | CV error v1 → v2 |\n|---|---|---|---|---|---|\n`;
for (const s of byScen) md += `| ${s.scen} | ${f(s.trueRate, 2)} | ${f(s.trueCv)}% | ${f(s.v1f1, 3)} → ${f(s.v2f1, 3)} | ${f(s.v1rate, 2)}% → ${f(s.v2rate, 2)}% | ${f(s.v1cv)} → ${f(s.v2cv)} |\n`;
md += `\n## Other checks\n\n- **Overall syllable F1:** v1 ${f(summary.f1.v1, 3)}, v2 ${f(summary.f1.v2, 3)}.\n` +
  `- **Rate 95% interval (v2) contains the speaker's underlying (generating) rate:** ${f(summary.rateCoverage * 100, 0)}% of recordings.\n` +
  `- **Loudness decrement** (true −8 dB = ${f(summary.hypo.truePct, 1)}% amplitude drop): v2 median ${f(summary.hypo.v2DbMedian, 1)} dB (${f(summary.hypo.v2PctMedian, 1)}%), median absolute error ${f(summary.hypo.v2DbMabs, 1)} dB; v1 median ${f(summary.hypo.v1PctMedian, 1)}%.\n` +
  `- **pa-ta-ka sequence index** (v2, experimental): median ${f(summary.triplet.smrMedian, 2)} on "pa-ta-ka"; above 0.5 in ${f(summary.triplet.smrAbove05 * 100, 0)}% of recordings.\n` +
  `- **Noise-only clips reported as invalid** (no fabricated rate): v1 ${f(summary.rejection.v1 * 100, 0)}%, v2 ${f(summary.rejection.v2 * 100, 0)}% of ${summary.rejection.n}.\n` +
  `\nThe synthesiser is a source-filter model, not recorded speech, so these numbers bound what the algorithm can do; they are not a clinical validation.\n`;
// keep sections appended by espeak_check.js and round3.js
{ const p = path.join(__dirname, 'RESULTS.md'), old = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '', i = old.indexOf('\n## Independent synthesiser check');
  fs.writeFileSync(p, md + (i >= 0 ? old.slice(i) : '')); } console.log(md);
if (CHECK) { const fails = [];
  if (summary.f1.v2 < 0.97) fails.push('overall F1 ' + summary.f1.v2);
  for (const c of byCond) if (c.v2rate > 2) fails.push(c.cond + ' rate error ' + c.v2rate);
  if (summary.rejection.v2 < 1) fails.push('noise rejection ' + summary.rejection.v2);
  if (summary.hypo.v2DbMabs > 1.5) fails.push('decrement error ' + summary.hypo.v2DbMabs);
  if (fails.length) { console.error('CHECK FAILED\n' + fails.join('\n')); process.exit(1); } else console.log('CHECK PASSED'); }
