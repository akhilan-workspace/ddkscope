/* DDKScope v1.0 detector and metrics, copied from the v1.0 index.html (branch v1.0) and wrapped for Node,
 * so v1 and v2 can be compared on identical audio. Logic unchanged (sensitivity 0.22 = v1 default). */
'use strict';
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - 1)); };
function medianArr(a) { const b = [...a].filter(v => isFinite(v)).sort((x, y) => x - y), m = b.length >> 1; return b.length ? (b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : 0; }
function maxArr(a) { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }
function linreg(xs, ys) { const n = xs.length; if (n < 2) return { slope: 0, intercept: ys[0] || 0 }; const mx = mean(xs), my = mean(ys); let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; } const slope = den === 0 ? 0 : num / den; return { slope, intercept: my - slope * mx }; }
function envelope(x, fs) { const win = Math.max(8, Math.round(fs * 0.020)), hop = Math.max(2, Math.round(fs * 0.005));
  const n = Math.max(0, Math.floor((x.length - win) / hop) + 1); const env = new Float32Array(n), te = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; const st = i * hop; for (let j = 0; j < win; j++) { const v = x[st + j]; s += v * v; } env[i] = Math.sqrt(s / win); te[i] = (st + win / 2) / fs; }
  const sm = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < n) { s += env[j]; c++; } sm[i] = s / c; }
  return { env: sm, te, efs: fs / hop }; }
function pickPeaks(env, te, efs, sens) { const mx = maxArr(env), med = medianArr(env); const thr = Math.max(med * 2.2, mx * sens);
  const minDist = Math.max(1, Math.round(efs * 0.085)); const peaks = [];
  for (let i = 1; i < env.length - 1; i++) { if (env[i] > thr && env[i] >= env[i - 1] && env[i] >= env[i + 1]) { const last = peaks[peaks.length - 1];
      if (last && (i - last.i) < minDist) { if (env[i] > last.a) { peaks[peaks.length - 1] = { i, t: te[i], a: env[i] }; } } else peaks.push({ i, t: te[i], a: env[i] }); } }
  return { peaks, thr, mx, med }; }
function analyzeV1(data, fs, sens = 0.22) {
  const { env, te, efs } = envelope(data, fs); const { peaks, mx } = pickPeaks(env, te, efs, sens); const N = peaks.length;
  const times = peaks.map(p => p.t), amps = peaks.map(p => p.a), dur = data.length / fs;
  let rate = null, isis = [], meanIsi = null, cv = null, decrement = null;
  if (N >= 2) { rate = (N - 1) / (times[N - 1] - times[0]); for (let i = 1; i < N; i++) isis.push(times[i] - times[i - 1]);
    meanIsi = mean(isis); cv = meanIsi > 0 ? std(isis) / meanIsi * 100 : null;
    const idx = amps.map((_, i) => i); const la = linreg(idx, amps); const a0 = la.intercept, aEnd = la.intercept + la.slope * (N - 1);
    decrement = a0 > 1e-9 ? (a0 - aEnd) / a0 * 100 : 0; }
  const sorted = [...env].sort((a, b) => a - b); const floor = Math.max(sorted[Math.floor(sorted.length * 0.10)] || 0, 1e-9);
  const sig = N > 0 ? medianArr(amps) : mx; const snr = 20 * Math.log10(sig / floor);
  const valid = N >= 6 && snr >= 8 && dur >= 1.0 && rate > 0 && rate < 12;
  return { N, times, rate, cv, decrement, snr, valid };
}
module.exports = { analyzeV1 };
