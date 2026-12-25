'use strict';
const test = require('node:test'), assert = require('node:assert');
const C = require('../core.js');

test('Theil–Sen slope ignores one outlier', () => {
  const x = [0, 1, 2, 3, 4, 5, 6, 7], y = x.map(v => 2 * v + 1); y[3] = 100;
  assert.strictEqual(C.theilSen(x, y), 2);
});
test('nPVI of a perfectly even sequence is 0', () => { assert.strictEqual(C.npvi([0.15, 0.15, 0.15, 0.15]), 0); });
test('clean synthetic run: every syllable found and rate within 1%', () => {
  const s = C.synthesize(Object.assign({}, C.SCENARIOS.normal, { seed: 11, noise: 'white', snrDb: 30 }));
  const r = C.analyze(s.x, s.fs);
  const m = C.matchToTruth(r.peaks.map(p => p.onset), s.truth.onsets);
  assert.strictEqual(m.f1, 1); assert.ok(Math.abs(r.rate - s.truth.rate) / s.truth.rate < 0.01);
});
test('a cough after the run is ignored', () => {
  const s = C.synthesize(Object.assign({}, C.SCENARIOS.slow, { seed: 12, transient: 'cough' }));
  const r = C.analyze(s.x, s.fs);
  assert.strictEqual(r.N, s.truth.n);
});
test('noise only is reported invalid', () => {
  const s = C.synthesize({ n: 3, rate: 1, seed: 13, noise: 'babble', snrDb: -60 });
  assert.strictEqual(C.analyze(s.x, s.fs).valid, false);
});
test('pa-ta-ka sequence index is high for pa-ta-ka and absent for AMR', () => {
  const s = C.synthesize(Object.assign({}, C.SCENARIOS.smr, { seed: 14 }));
  assert.ok(C.analyze(s.x, s.fs, { task: 'smr' }).tripletIndex > 0.5);
  const a = C.synthesize(Object.assign({}, C.SCENARIOS.normal, { seed: 14 }));
  assert.strictEqual(C.analyze(a.x, a.fs, { task: 'amr' }).tripletIndex, undefined);
});
