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

test('round 3: auto-gain, clipping and 8 kHz', () => {
  const agc = C.synthesize(Object.assign({}, C.SCENARIOS.normal, { agc: 1, seed: 501 }));
  const ra = C.analyze(agc.x, agc.fs, { boot: 100 });
  assert.ok(ra.agcSuspected && Math.abs(ra.decrementNoiseRefDb) < 2, 'agc ' + ra.decrementNoiseRefDb);
  const cl = C.synthesize(Object.assign({}, C.SCENARIOS.hypo, { clipDb: 6, seed: 2 }));
  assert.ok(C.analyze(cl.x, cl.fs, { boot: 100 }).clipPct > 0.05);
  const lo = C.synthesize(Object.assign({}, C.SCENARIOS.smr, { fs: 8000, seed: 3 }));
  const rl = C.analyze(lo.x, 8000, { task: 'smr', boot: 100 });
  assert.ok(rl.valid && rl.tripletIndex > 0.5);
});

test('round 4: reduced syllables are recovered from their stop bursts, none added to ordinary speech', () => {
  const sy = C.synthesize(Object.assign({}, C.SCENARIOS.smr, { reduceEvery: 3, reduceDb: 25, seed: 4 }));
  const r = C.analyze(sy.x, sy.fs, { task: 'smr', boot: 100 });
  assert.ok(r.N >= 25 && r.reducedN >= 7, 'N=' + r.N + ' reduced=' + r.reducedN);
  const ok = C.synthesize(Object.assign({}, C.SCENARIOS.normal, { noise: 'babble', snrDb: 15, seed: 5 }));
  assert.strictEqual(C.analyze(ok.x, ok.fs, { boot: 100 }).reducedN, 0);
});

test('round 6: comparing two recordings finds a 1/s slowdown and not a null change', () => {
  const A = C.analyze(C.synthesize(Object.assign({}, C.SCENARIOS.normal, { seed: 41 })).x, 16000, { boot: 50 });
  const B = C.analyze(C.synthesize(Object.assign({}, C.SCENARIOS.normal, { seed: 42 })).x, 16000, { boot: 50 });
  const S = C.analyze(C.synthesize(Object.assign({}, C.SCENARIOS.normal, { rate: 5.5, seed: 43 })).x, 16000, { boot: 50 });
  assert.ok(!C.compareRecordings(A.isis, B.isis, { iters: 500 }).rateChanged);
  const c = C.compareRecordings(A.isis, S.isis, { iters: 500 }); assert.ok(c.rateChanged && c.rateChange < -0.6, JSON.stringify(c));
});
