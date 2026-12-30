/* DDKScope core v2 — speech synthesiser (ground truth) + syllable detector + metrics. No DOM.
 * Browser: window.DDKCore.  Node: require('./core.js').
 * Every number in README.md / CRITIQUE.md is produced by validation/run.js using this file.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DDKCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const VERSION = '2.0.0';

  /* ---------------- utilities ---------------- */
  function mulberry32(seed) { let t = seed >>> 0; return function () { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
  function gauss(rng) { let u = 0, v = 0; while (u === 0) u = rng(); while (v === 0) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN;
  function sd(a) { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); }
  function quantile(a, q) { const b = Array.from(a).filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return NaN;
    const h = (b.length - 1) * q, lo = Math.floor(h), hi = Math.ceil(h); return b[lo] + (h - lo) * (b[hi] - b[lo]); }
  const median = a => quantile(a, 0.5);
  /** Theil–Sen robust slope of y on x. */
  function theilSen(x, y) { const s = []; for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) if (x[j] !== x[i]) s.push((y[j] - y[i]) / (x[j] - x[i]));
    return s.length ? median(s) : 0; }
  function npvi(d) { if (d.length < 2) return NaN; let s = 0; for (let k = 0; k < d.length - 1; k++) s += Math.abs(d[k] - d[k + 1]) / ((d[k] + d[k + 1]) / 2); return 100 * s / (d.length - 1); }

  /* RBJ biquad */
  function biquad(type, f0, Q, fs) {
    f0 = Math.min(f0, 0.45 * fs); // keeps filters stable for 8 kHz phone audio
    const w = 2 * Math.PI * f0 / fs, c = Math.cos(w), al = Math.sin(w) / (2 * Q); let b0, b1, b2;
    if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
    else { b0 = al; b1 = 0; b2 = -al; } // band-pass, 0 dB peak
    const a0 = 1 + al; return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: -2 * c / a0, a2: (1 - al) / a0 };
  }
  function filt(x, k) { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i], o = k.b0 * v + k.b1 * x1 + k.b2 * x2 - k.a1 * y1 - k.a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; } return y; }
  const chain = (x, fs, specs) => specs.reduce((s, [t, f, q]) => filt(s, biquad(t, f, q, fs)), x);
  function resonator(x, f, bw, fs) { const r = Math.exp(-Math.PI * bw / fs), th = 2 * Math.PI * f / fs, a1 = 2 * r * Math.cos(th), a2 = -r * r, g = 1 - r;
    const y = new Float32Array(x.length); let y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const o = g * x[i] + a1 * y1 + a2 * y2; y2 = y1; y1 = o; y[i] = o; } return y; }
  const rms = x => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length)); };

  /* ---------------- speech synthesiser ----------------
   * Each syllable: place-specific release burst (/p/ low, /t/ high, /k/ mid) + short aspiration
   * + a formant-filtered glottal vowel /a/ (F1 730, F2 1090, F3 2440 Hz) with jitter, shimmer and
   * f0 declination. Vowels shorten at fast rates. Optional Schroeder reverb, white/pink/babble noise
   * at a set SNR, and a cough or mic-click transient. Returns the true syllable onsets (burst times).
   */
  const SCENARIOS = {
    normal: { label: 'Normal', rate: 6.5, n: 28, jitter: 0.05, decayDb: 0, drift: 0, task: 'amr' },
    slow:   { label: 'Slow', rate: 3.4, n: 16, jitter: 0.08, decayDb: 1, drift: 0, task: 'amr' },
    ataxic: { label: 'Irregular (ataxic-like)', rate: 5.2, n: 24, jitter: 0.30, decayDb: 1, drift: 0, task: 'amr' },
    hypo:   { label: 'Decrementing (hypokinetic-like)', rate: 6.2, n: 30, jitter: 0.06, decayDb: 8, drift: 0.15, task: 'amr' },
    fast:   { label: 'Fast', rate: 8.0, n: 36, jitter: 0.05, decayDb: 0, drift: 0, task: 'amr' },
    smr:    { label: 'pa-ta-ka (SMR)', rate: 5.8, n: 27, jitter: 0.06, decayDb: 0, drift: 0, task: 'smr' },
  };
  function noiseOf(type, len, fs, rng) {
    const out = new Float32Array(len);
    if (type === 'pink') { let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) { const w = gauss(rng); b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856; b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980; out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926; } }
    else if (type === 'babble') { // 6 background talkers: random vowels, pitches and pauses
      const V = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [570, 840, 2410], [440, 1020, 2240]];
      for (let s = 0; s < 6; s++) { const src = new Float32Array(len); let i = Math.floor(rng() * fs * 0.3);
        while (i < len) { const segN = Math.floor(fs * (0.08 + rng() * 0.22)), f0 = 95 + rng() * 140, on = rng() < 0.75, v = V[(rng() * V.length) | 0];
          if (on) { const seg = new Float32Array(segN); let ph = 0; for (let j = 0; j < segN; j++) { ph += f0 / fs; if (ph >= 1) { ph -= 1; seg[j] = 1; } }
            let y = new Float32Array(segN); for (let f = 0; f < 3; f++) { const r = resonator(seg, v[f], 80 + 40 * f, fs); for (let j = 0; j < segN; j++) y[j] += r[j] / (f + 1); }
            for (let j = 0; j < segN && i + j < len; j++) src[i + j] += y[j] * Math.sin(Math.PI * j / segN); }
          i += segN + Math.floor(fs * rng() * 0.05); }
        const g = 1 / (rms(src) + 1e-9); for (let k = 0; k < len; k++) out[k] += src[k] * g; } }
    else for (let i = 0; i < len; i++) out[i] = gauss(rng);
    return out;
  }
  function reverb(x, fs, t60) { if (!(t60 > 0)) return x;
    const combs = [0.0297, 0.0371, 0.0411, 0.0437].map(d => Math.round(d * fs)), wet = new Float32Array(x.length);
    for (const D of combs) { const g = Math.pow(10, -3 * (D / fs) / t60), buf = new Float32Array(D); let p = 0;
      for (let i = 0; i < x.length; i++) { const o = buf[p]; buf[p] = x[i] + g * o; p = (p + 1) % D; wet[i] += o / 4; } }
    let y = wet; for (const [d, g] of [[0.005, 0.7], [0.0017, 0.7]]) { const D = Math.round(d * fs), buf = new Float32Array(D), z = new Float32Array(y.length); let p = 0;
      for (let i = 0; i < y.length; i++) { const b = buf[p], o = -g * y[i] + b; buf[p] = y[i] + g * o; p = (p + 1) % D; z[i] = o; } y = z; }
    const out = new Float32Array(x.length); for (let i = 0; i < x.length; i++) out[i] = x[i] + 0.6 * y[i]; return out; }

  /** AGC: RMS follower (attack 0.3 s, release tauS) with gain = target/level, limited to ±maxDb. strength 0–1 scales the correction. */
  function applyAgc(x, fs, strength, tauS = 1.5, maxDb = 20) {
    const y = new Float32Array(x.length), aA = Math.exp(-1 / (0.3 * fs)), aR = Math.exp(-1 / (tauS * fs)); let env = 0, ref = 0;
    for (let i = 0; i < x.length; i++) ref = Math.max(ref, Math.abs(x[i])); const target = 0.1 * ref;
    let lvl = target * target;
    for (let i = 0; i < x.length; i++) { const p = x[i] * x[i], a = p > lvl ? aA : aR; lvl = a * lvl + (1 - a) * p;
      const gDb = Math.max(-maxDb, Math.min(maxDb, 10 * Math.log10(target * target / (lvl + 1e-12)))) * strength; y[i] = x[i] * Math.pow(10, gDb / 20); }
    return y;
  }
  function synthesize(p) {
    const o = Object.assign({ rate: 6.5, n: 28, jitter: 0.05, decayDb: 0, drift: 0, task: 'amr', f0: 125, fs: 16000,
      noise: 'white', snrDb: 30, t60: 0, transient: 'none', agc: 0, clipDb: 0, reduceEvery: 0, reduceDb: 22, humDb: null, humHz: 50, formantScale: 1, seed: 1 }, p);
    const rng = mulberry32(o.seed), fs = o.fs, isi0 = 1 / o.rate;
    const onsets = []; let t = 0.5;
    for (let k = 0; k < o.n; k++) { onsets.push(t); const isi = isi0 * (1 + o.drift * k / Math.max(1, o.n - 1)) * (1 + o.jitter * gauss(rng)); t += Math.max(0.07, isi); }
    const tailPad = 0.9, len = Math.round((t + tailPad) * fs), sp = new Float32Array(len);
    const places = [];
    // vowel formants; children's shorter vocal tracts put them about 1.2–1.35× higher (formantScale)
    const FMT = [[730, 90], [1090, 110], [2440, 170]].map(([f, b]) => [f * o.formantScale, b * o.formantScale]);
    for (let k = 0; k < o.n; k++) {
      const place = o.task === 'smr' ? ['p', 't', 'k'][k % 3] : 'p'; places.push(place);
      const lvl = Math.pow(10, (-o.decayDb * k / Math.max(1, o.n - 1) + 0.8 * gauss(rng)) / 20);
      const on = Math.round(onsets[k] * fs), isi = (k < o.n - 1 ? onsets[k + 1] - onsets[k] : isi0);
      // burst (8 ms) + aspiration (VOT 18–28 ms)
      const bN = Math.round(0.008 * fs), vot = 0.018 + 0.01 * rng(), aN = Math.round(vot * fs);
      const bn = new Float32Array(bN + aN); for (let j = 0; j < bn.length; j++) bn[j] = gauss(rng);
      const bspec = place === 'p' ? [['lp', 1200, 0.7]] : place === 't' ? [['hp', 3800, 0.7], ['lp', 7000, 0.7]] : [['bp', 2300, 2.2]];
      const bf = chain(bn, fs, bspec);
      for (let j = 0; j < bf.length && on + j < len; j++) { const e = j < bN ? Math.exp(-j / (0.0025 * fs)) * 0.55 : 0.07 * Math.sin(Math.PI * (j - bN) / aN); sp[on + j] += lvl * e * bf[j] / (rms(bf) + 1e-9) * 0.25; }
      // vowel
      // fluent speech: every n-th syllable keeps its stop burst but its vowel is cut short and much quieter
      const red = o.reduceEvery > 0 && k % o.reduceEvery === o.reduceEvery - 1, vScale = red ? Math.pow(10, -o.reduceDb / 20) : 1;
      const vStart = on + aN + bN, vDur = red ? 0.03 : Math.min(0.62 * isi - vot, 0.2), vN = Math.max(Math.round(0.03 * fs), Math.round(vDur * fs));
      const src = new Float32Array(vN); let ph = 0; const f0 = o.f0 * (1 - 0.12 * k / o.n);
      for (let j = 0; j < vN; j++) { ph += f0 * (1 + 0.01 * gauss(rng)) / fs; if (ph >= 1) { ph -= 1; src[j] = 1; } }
      const tilt = filt(src, biquad('lp', 900, 0.6, fs)); let v = new Float32Array(vN);
      for (let f = 0; f < 3; f++) { const r = resonator(tilt, FMT[f][0], FMT[f][1], fs); for (let j = 0; j < vN; j++) v[j] += r[j] * [1, 0.6, 0.25][f]; }
      const vr = rms(v) + 1e-9, att = Math.round(0.012 * fs), rel = Math.round(0.03 * fs);
      for (let j = 0; j < vN && vStart + j < len; j++) { const e = j < att ? j / att : j > vN - rel ? Math.max(0, (vN - j) / rel) : 1; sp[vStart + j] += vScale * lvl * e * v[j] / vr * 0.3; }
    }
    let x = reverb(sp, fs, o.t60);
    // SNR against speech power over the active run
    const a = Math.round(onsets[0] * fs), b = Math.min(len, Math.round((onsets[o.n - 1] + isi0) * fs));
    const ps = rms(x.subarray(a, b)), nz = noiseOf(o.noise, len, fs, rng), pn = rms(nz) + 1e-12, g = ps / pn * Math.pow(10, -o.snrDb / 20);
    for (let i = 0; i < len; i++) x[i] += g * nz[i];
    // mains hum (50 Hz in India and Europe, 60 Hz in the Americas) with buzzy harmonics, humDb relative to the speech
    if (o.humDb != null) { const gh = ps * Math.pow(10, o.humDb / 20), ph = rng() * 6.283; let hr = 0; const H = [1, 0.7, 0.5, 0.35, 0.25, 0.18, 0.12, 0.08];
      for (const v of H) hr += v * v; hr = Math.sqrt(hr / 2);
      for (let i = 0; i < len; i++) { let v = 0; for (let k = 0; k < H.length; k++) v += H[k] * Math.sin(2 * Math.PI * o.humHz * (k + 1) * i / fs + ph * (k + 1)); x[i] += gh * v / hr; } }
    let peakSp = 0; for (let i = a; i < b; i++) peakSp = Math.max(peakSp, Math.abs(x[i]));
    if (o.transient === 'cough') { const c0 = Math.round((t + 0.25) * fs), cN = Math.round(0.25 * fs), c = new Float32Array(cN); for (let j = 0; j < cN; j++) c[j] = gauss(rng);
      const cf = chain(c, fs, [['hp', 300, 0.7], ['lp', 3500, 0.7]]), cr = rms(cf) + 1e-9;
      for (let j = 0; j < cN && c0 + j < len; j++) x[c0 + j] += 2.0 * peakSp * Math.exp(-j / (0.06 * fs)) * Math.min(1, j / (0.004 * fs)) * cf[j] / cr * 0.5; }
    if (o.transient === 'click') { const c0 = Math.round((onsets[0] - 0.25) * fs); for (let j = 0; j < 40; j++) x[c0 + j] += 4 * peakSp * Math.exp(-j / 6) * (j % 2 ? -1 : 1); }
    // phone-style automatic gain control: slow loudness follower that pulls the level toward a target
    if (o.agc > 0) x = applyAgc(x, fs, o.agc);
    let mx = 0; for (let i = 0; i < len; i++) mx = Math.max(mx, Math.abs(x[i])); if (mx > 0) for (let i = 0; i < len; i++) x[i] /= mx * 1.05;
    // hard clipping: drive the peaks clipDb above full scale, then cut at ±1
    if (o.clipDb > 0) { const g = Math.pow(10, o.clipDb / 20) * 1.05; for (let i = 0; i < len; i++) x[i] = Math.max(-1, Math.min(1, x[i] * g)); }
    const isis = onsets.slice(1).map((v, i) => v - onsets[i]);
    return { x, fs, truth: { onsets, places, n: o.n, rate: (o.n - 1) / (onsets[o.n - 1] - onsets[0]), cv: sd(isis) / mean(isis) * 100,
      decrementDb: o.decayDb, decrementPct: (1 - Math.pow(10, -o.decayDb / 20)) * 100, npvi: npvi(isis) }, params: o };
  }

  /* ---------------- detector ---------------- */
  function frameEnergy(x, fs) {
    const y = chain(x, fs, [['hp', 300, 0.707], ['lp', 3400, 0.707]]);
    const win = Math.round(0.02 * fs), hop = Math.round(0.005 * fs), n = Math.max(0, Math.floor((y.length - win) / hop) + 1);
    const pw = new Float64Array(n), te = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = 0; const st = i * hop; for (let j = 0; j < win; j++) s += y[st + j] * y[st + j]; pw[i] = s / win; te[i] = (st + win / 2) / fs; }
    const E = new Float64Array(n); // 25 ms power smoothing, then dB
    for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < n) { s += pw[j]; c++; } E[i] = 10 * Math.log10(s / c + 1e-12); }
    return { E, te, hop: hop / fs, y };
  }
  /** Normalised autocorrelation peak for 50–450 Hz in a 40 ms window: vowels are voiced. */
  function voicing(xl, fs, tc) { const N = Math.round(0.04 * fs), s = Math.max(0, Math.round(tc * fs) - (N >> 1)); if (s + N + Math.round(fs / 50) >= xl.length) return 0;
    let e0 = 0; for (let j = 0; j < N; j++) e0 += xl[s + j] * xl[s + j]; let best = 0;
    for (let L = Math.round(fs / 450); L <= Math.round(fs / 50); L++) { let c = 0, e1 = 0; for (let j = 0; j < N; j++) { c += xl[s + j] * xl[s + j + L]; e1 += xl[s + j + L] ** 2; }
      const r = c / Math.sqrt(e0 * e1 + 1e-18); if (r > best) best = r; } return best; }
  /** Spectral centroid (1–7 kHz) of the release burst just before a syllable onset. */
  function burstCentroid(x, fs, tOn) { const N = Math.round(0.032 * fs), s = Math.round((tOn - 0.042) * fs); if (s < 0 || s + N > x.length) return NaN;
    let num = 0, den = 0; const df = fs / N, kLo = Math.ceil(1000 / df), kHi = Math.floor(Math.min(7000, fs / 2 - 1) / df);
    for (let k = kLo; k <= kHi; k++) { let re = 0, im = 0; for (let j = 0; j < N; j++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * j / (N - 1)), v = x[s + j] * w, ph = 2 * Math.PI * k * j / N; re += v * Math.cos(ph); im -= v * Math.sin(ph); }
      const pw = re * re + im * im; num += pw * k * df; den += pw; } return den > 0 ? num / den : NaN; }
  function corrLag(a, L) { const x = a.slice(0, a.length - L), y = a.slice(L); if (x.length < 3) return NaN; const mx = mean(x), my = mean(y);
    let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { n += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; } return dx && dy ? n / Math.sqrt(dx * dy) : 0; }

  function detect(x, fs, opts) {
    const o = Object.assign({ promDb: 6, minSepS: 0.07, voicedMin: 0.3 }, opts);
    const { E, te, hop } = frameEnergy(x, fs), n = E.length;
    const floor = quantile(E, 0.10), top = quantile(E, 0.99);
    const out = { E, te, floor, top, cands: [], peaks: [], rejected: { unvoiced: 0, isolated: 0, quiet: 0 } };
    if (n < 10 || top - floor < 10) return out;
    const W = Math.round(0.3 / hop);
    for (let i = 2; i < n - 2; i++) {
      if (!(E[i] >= E[i - 1] && E[i] >= E[i + 1] && E[i] >= E[i - 2] && E[i] >= E[i + 2])) continue;
      if (E[i] < floor + Math.max(6, o.promDb)) continue;
      let lm = E[i], rm = E[i];
      for (let j = i - 1; j >= Math.max(0, i - W); j--) { if (E[j] > E[i]) break; lm = Math.min(lm, E[j]); }
      for (let j = i + 1; j <= Math.min(n - 1, i + W); j++) { if (E[j] > E[i]) break; rm = Math.min(rm, E[j]); }
      const prom = E[i] - Math.max(lm, rm); if (prom >= o.promDb) out.cands.push({ i, prom, E: E[i] });
    }
    // non-maximum suppression (keep the louder peak within minSep)
    const sep = Math.round(o.minSepS / hop), keep = [];
    for (const c of [...out.cands].sort((a, b) => b.E - a.E)) if (!keep.some(k => Math.abs(k.i - c.i) < sep)) keep.push(c);
    keep.sort((a, b) => a.i - b.i);
    // voicing check on a low-passed copy
    const xl = chain(x, fs, [['hp', 60, 0.707], ['lp', 1000, 0.707]]);
    let pk = [];
    for (const c of keep) { const v = voicing(xl, fs, te[c.i]); if (v >= o.voicedMin) pk.push(Object.assign(c, { voiced: v })); else out.rejected.unvoiced++; }
    // sub-frame peak time, onset (rise through peak − 6 dB, or half-way from the valley if shallower), level
    pk = pk.map((c, k) => { const i = c.i, a = E[i - 1], b = E[i], d = E[i + 1], den = a - 2 * b + d, off = den < 0 ? 0.5 * (a - d) / den : 0;
      const lo = k ? pk[k - 1].i : Math.max(0, i - W); let v = i; for (let j = lo; j < i; j++) if (E[j] < E[v]) v = j;
      const half = Math.max(E[v] + 0.5 * (E[i] - E[v]), E[i] - 6); let on = te[i];
      for (let j = v + 1; j <= i; j++) if (E[j] >= half) { const f = (half - E[j - 1]) / (E[j] - E[j - 1] || 1); on = te[j - 1] + f * (te[j] - te[j - 1]); break; }
      return { t: te[i] + off * hop, onset: on, level: b, prom: c.prom, voiced: c.voiced }; });
    // drop events far quieter than the typical syllable (background talkers, room noise)
    if (pk.length >= 3) { const ml = median(pk.map(p => p.level)); const before = pk.length; pk = pk.filter(p => p.level >= ml - 12); out.rejected.quiet = before - pk.length; }
    // keep the longest run of regularly spaced syllables (drops a stray breath, cough or word)
    if (pk.length >= 3) { const gaps = pk.slice(1).map((p, i) => p.onset - pk[i].onset), mg = median(gaps); let best = [0, 0], s = 0;
      for (let k = 1; k <= pk.length; k++) { if (k === pk.length || gaps[k - 1] > Math.max(2.0 * mg, 0.5)) { if (k - s > best[1] - best[0]) best = [s, k]; s = k; } }
      out.rejected.isolated = pk.length - (best[1] - best[0]); pk = pk.slice(best[0], best[1]); }
    // reduced syllables: a stop release with no energy peak of its own, inside the run, away from every found syllable
    out.added = 0;
    if (pk.length >= 3 && o.bursts !== false) {
      const B = stopBursts(x, fs), offs = [];
      // typical gap from a syllable's own release (its first burst) to its measured onset
      for (const q of pk) { const b = B.find(b => q.onset - b.t >= -0.04 && q.onset - b.t <= 0.06); if (b) offs.push(q.onset - b.t); }
      const off = offs.length >= 3 ? median(offs) : 0.015, gaps = pk.slice(1).map((p, i) => p.onset - pk[i].onset), mg = median(gaps);
      const lo = pk[0].onset, last = pk[pk.length - 1].onset, add = [];
      // between two found syllables; or one regular step after the last, if the speech-band energy rises there too
      // (a reduced final syllable still has its release and a breath of vowel; a stray click after the run does not)
      const { E: Eb, te: tb } = frameEnergy(x, fs), floorB = quantile(Eb, 0.1);
      const tailOK = t => { if (t - last < 0.75 * mg || t - last > 1.35 * mg) return false; let mx = -Infinity, mn = Infinity; for (let i = 0; i < tb.length; i++) { if (tb[i] >= t && tb[i] <= t + 0.06) mx = Math.max(mx, Eb[i]); if (tb[i] >= t - 0.05 && tb[i] < t) mn = Math.min(mn, Eb[i]); }
        return mx >= floorB + 12 && mx >= mn + 8; }; // a real closure dip before it, then a rise: not the fading tail of the last vowel
      const hi = last;
      for (const b of B) { if (b.t < lo || (b.t > hi && !tailOK(b.t + off))) continue; if (pk.some(q => q.onset - b.t >= -0.04 && q.onset - b.t <= 0.06)) continue;
        if (add.some(a => Math.abs(a.onset - (b.t + off)) < 0.05)) continue;
        add.push({ t: b.t + off, onset: b.t + off, level: NaN, prom: NaN, voiced: NaN, reduced: true }); }
      if (add.length) { pk = pk.concat(add).sort((a, b) => a.onset - b.onset); out.added = add.length; }
    }
    out.peaks = pk; return out;
  }

  /**
   * Stop-consonant releases: every DDK syllable starts with /p/, /t/ or /k/, whose release is a sharp rise of
   * high-frequency energy out of a quiet closure. Used to recover syllables whose vowel is too reduced to form an
   * energy peak (fluent "pataka" often shrinks "ka" to a burst and a breath).
   */
  function stopBursts(x, fs) {
    const y = chain(x, fs, [['hp', 2000, 0.707]]), win = Math.round(0.006 * fs), hop = Math.round(0.002 * fs), n = Math.max(0, Math.floor((y.length - win) / hop) + 1);
    const H = new Float64Array(n), te = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = 0; const st = i * hop; for (let j = 0; j < win; j++) s += y[st + j] * y[st + j]; H[i] = 10 * Math.log10(s / win + 1e-12); te[i] = (st + win / 2) / fs; }
    const floorH = quantile(H, 0.1), back = Math.round(0.016 / 0.002), gapF = Math.round(0.004 / 0.002), out = [];
    for (let i = back; i < n - 2; i++) {
      let mn = Infinity; for (let j = i - back; j <= i - gapF; j++) mn = Math.min(mn, H[j]);
      const jump = H[i] - mn;
      if (jump >= 15 && mn <= floorH + 8 && H[i] >= H[i - 1] && H[i] >= H[i + 1] && H[i] > floorH + 12) {
        if (out.length && te[i] - out[out.length - 1].t < 0.03) { if (jump > out[out.length - 1].jump) out[out.length - 1] = { t: te[i], jump }; }
        else out.push({ t: te[i], jump });
      }
    }
    return out;
  }

  /* ---------------- metrics ---------------- */
  function analyze(x, fs, opts) {
    const o = Object.assign({ task: 'amr', promDb: 6, seed: 7, boot: 1000 }, opts);
    const d = detect(x, fs, o), P = d.peaks, N = P.length, dur = x.length / fs;
    const r = { version: VERSION, dur, N, peaks: P, E: d.E, te: d.te, floor: d.floor, rejected: d.rejected, task: o.task };
    const full = P.filter(p => !p.reduced); r.reducedN = P.length - full.length;
    r.snr = full.length ? median(full.map(p => p.level)) - d.floor : 0;
    if (N >= 3) {
      const on = P.map(p => p.onset), isis = on.slice(1).map((v, i) => v - on[i]); r.isis = isis;
      r.rate = (N - 1) / (on[N - 1] - on[0]); r.meanIsi = mean(isis); r.cv = sd(isis) / r.meanIsi * 100; r.npvi = npvi(isis);
      const idx = [], lv = []; P.forEach((p, i) => { if (!p.reduced) { idx.push(i); lv.push(p.level); } }); const slope = theilSen(idx, lv);
      r.decrementDb = -slope * (N - 1); r.decrementPct = (1 - Math.pow(10, -r.decrementDb / 20)) * 100;
      r.driftPct = isis.length >= 3 ? theilSen(isis.map((_, i) => i), isis) * (isis.length - 1) / r.meanIsi * 100 : 0;
      const h = Math.floor(N / 2); r.rateFirstHalf = h >= 2 ? (h - 1) / (on[h - 1] - on[0]) : NaN; r.rateSecondHalf = N - h >= 2 ? (N - h - 1) / (on[N - 1] - on[h]) : NaN;
      const rng = mulberry32(o.seed), rates = [], cvs = [];
      for (let b = 0; b < o.boot; b++) { const s = isis.map(() => isis[(rng() * isis.length) | 0]); const m = mean(s); rates.push(1 / m); cvs.push(sd(s) / m * 100); }
      r.rateCI = [quantile(rates, 0.025), quantile(rates, 0.975)]; r.cvCI = [quantile(cvs, 0.025), quantile(cvs, 0.975)];
      if (o.task === 'smr' && N >= 9) { const cen = P.map(p => burstCentroid(x, fs, p.onset)).filter(Number.isFinite);
        r.centroids = cen; r.tripletIndex = cen.length >= 9 ? corrLag(cen, 3) - (corrLag(cen, 1) + corrLag(cen, 2)) / 2 : NaN; }
    }
    // recording checks: clipping flattens loud syllables; auto-gain lifts the background as the voice fades
    r.clipPct = clipFraction(x) * 100;
    if (N >= 6) { const vl = [], vt = []; for (let k = 0; k < N - 1; k++) { const a = Math.round((P[k].t - d.te[0]) / (d.te[1] - d.te[0])), b = Math.round((P[k + 1].t - d.te[0]) / (d.te[1] - d.te[0]));
        let m = Infinity; for (let i = a; i <= b && i < d.E.length; i++) m = Math.min(m, d.E[i]); if (Number.isFinite(m)) { vl.push(m); vt.push(k); } }
      r.valleyRiseDb = vl.length >= 4 ? theilSen(vt, vl) * (N - 1) : 0;
      // how far the trend stands out from the gap-to-gap scatter (busy background noise wanders on its own)
      if (vl.length >= 4) { const sl = r.valleyRiseDb / (N - 1), mt = mean(vt), mv = median(vl.map((v, i) => v - sl * vt[i])), res = vl.map((v, i) => Math.abs(v - mv - sl * vt[i]));
        const sxx = vt.reduce((a, t) => a + (t - mt) ** 2, 0), seRise = 1.4826 * median(res) / Math.sqrt(sxx) * (N - 1); r.valleyTrendZ = seRise > 0 ? r.valleyRiseDb / seRise : 0; } else r.valleyTrendZ = 0;
      // The gaps between syllables hold background noise only if they sit near the quiet floor; otherwise they hold
      // echo tails, which follow the voice. Stationary noise that changes level means the recorder's gain changed.
      r.valleyAboveFloorDb = vl.length ? median(vl) - d.floor : NaN;
      r.gapsAreNoise = r.valleyAboveFloorDb < 3;
      r.agcSuspected = r.gapsAreNoise && Math.abs(r.valleyRiseDb) > 1.5 && Math.abs(r.valleyTrendZ) >= 3;
      r.decrementNoiseRefDb = r.gapsAreNoise ? r.decrementDb + r.valleyRiseDb : NaN; // syllable fall measured against the background
    }
    r.valid = N >= 6 && r.snr >= 12 && r.rate > 1 && r.rate < 12;
    r.quality = score(r); return r;
  }
  /** Fraction of samples in flat runs (≥3 in a row) at the file's own peak level: the signature of a clipped recording. */
  function clipFraction(x) { let mx = 0; for (let i = 0; i < x.length; i++) mx = Math.max(mx, Math.abs(x[i])); if (!mx) return 0;
    const th = 0.995 * mx; let c = 0, run = 0; for (let i = 0; i <= x.length; i++) { if (i < x.length && Math.abs(x[i]) >= th) run++; else { if (run >= 3) c += run; run = 0; } } return c / x.length; }
  const RANK = { Good: 0, Fair: 1, Poor: 2 }, worse = (a, b) => RANK[b] > RANK[a] ? b : a;
  function score(r) {
    if (!r.valid) { const why = [];
      if (r.N < 6) why.push('fewer than 6 clear syllables were found');
      if (!(r.snr >= 12)) why.push('the speech is only ' + (Number.isFinite(r.snr) ? r.snr.toFixed(0) : '0') + ' dB above the background (12 dB needed)');
      if (r.rate >= 12) why.push('the peaks come ' + r.rate.toFixed(1) + ' times a second, faster than anyone can repeat a syllable (about 10 at most), so they are probably not syllables: a buzz, a rattle or a vibration');
      if (!why.length) why.push('too few clear syllables, or the speech is too close to the background level');
      return { level: 'Poor', reasons: why }; }
    let lvl = 'Good'; const reasons = [];
    if (r.N < 12) { reasons.push('few syllables: record 5–6 s of continuous repetitions for a stable rate'); lvl = worse(lvl, 'Fair'); }
    if (r.snr < 15) { reasons.push('speech only ' + r.snr.toFixed(0) + ' dB above the background: move closer to the mic or find a quieter room'); lvl = worse(lvl, 'Fair'); }
    if (r.cv > 40) { reasons.push('very irregular intervals: check that the dots land on every syllable'); lvl = worse(lvl, 'Fair'); }
    if (r.rateCI && r.rateCI[1] - r.rateCI[0] > 1.0) { reasons.push('wide interval on the rate'); lvl = worse(lvl, 'Fair'); }
    if (r.clipPct > 0.05) { reasons.push('the recording is clipped (' + r.clipPct.toFixed(2) + '% of samples flat at full scale): loud syllables are flattened, so the loudness decrement is unreliable; lower the input level'); lvl = worse(lvl, 'Fair'); }
    if (r.agcSuspected) { reasons.push('the background noise got ' + Math.abs(r.valleyRiseDb).toFixed(1) + ' dB ' + (r.valleyRiseDb > 0 ? 'louder' : 'quieter') + ' during the run, the sign of automatic gain control in the recorder; the loudness decrement cannot be trusted, so re-record with auto-gain off (rate and rhythm are unaffected)'); lvl = worse(lvl, 'Fair'); }
    if (r.reducedN > 0) reasons.push(r.reducedN + ' reduced syllable(s) counted from the consonant burst alone (vowel too weak to form a peak; hollow dots), and left out of the loudness trend');
    if (r.rejected.isolated > 0) reasons.push(r.rejected.isolated + ' isolated sound(s) outside the repetition run were ignored');
    if (r.rejected.quiet > 0) reasons.push(r.rejected.quiet + ' much quieter sound(s) (background) were ignored');
    if (r.rejected.unvoiced > 0) reasons.push(r.rejected.unvoiced + ' unvoiced burst(s) (clicks, coughs, breaths) were ignored');
    return { level: lvl, reasons };
  }

  /** Match detections to true syllables: a detection counts if it falls inside a syllable's span. */
  function matchToTruth(times, onsets, lead = 0.03) {
    const gaps = onsets.slice(1).map((v, i) => v - onsets[i]), mg = gaps.length ? median(gaps) : 0.15;
    const spans = onsets.map((t, k) => [t - lead, (k < onsets.length - 1 ? onsets[k + 1] : t + mg) - lead]);
    const used = new Uint8Array(onsets.length); let tp = 0, fp = 0;
    for (const t of times) { const k = spans.findIndex(s => t >= s[0] && t < s[1]); if (k >= 0 && !used[k]) { used[k] = 1; tp++; } else fp++; }
    const fn = onsets.length - tp, prec = tp / Math.max(1, tp + fp), rec = tp / onsets.length;
    return { tp, fp, fn, f1: prec + rec ? 2 * prec * rec / (prec + rec) : 0 };
  }

  /**
   * Compare two recordings of the same person (e.g. two days, or before and after a treatment): change in
   * syllable rate and in rhythm CV (B − A), each with a percentile bootstrap 95% interval from resampled intervals.
   */
  function compareRecordings(isisA, isisB, opts) {
    const o = Object.assign({ iters: 2000, seed: 23 }, opts); if (!(isisA && isisB && isisA.length >= 5 && isisB.length >= 5)) return null;
    const rng = mulberry32(o.seed), rate = v => 1 / mean(v), cv = v => sd(v) / mean(v) * 100, dr = [], dc = [];
    const rs = v => v.map(() => v[(rng() * v.length) | 0]);
    for (let b = 0; b < o.iters; b++) { const a = rs(isisA), c = rs(isisB); dr.push(rate(c) - rate(a)); dc.push(cv(c) - cv(a)); }
    const ci = x => [quantile(x, 0.025), quantile(x, 0.975)], rCI = ci(dr), cCI = ci(dc);
    return { rateA: rate(isisA), rateB: rate(isisB), rateChange: rate(isisB) - rate(isisA), rateCI: rCI, rateChanged: rCI[0] > 0 || rCI[1] < 0,
      cvChange: cv(isisB) - cv(isisA), cvCI: cCI, cvChanged: cCI[0] > 0 || cCI[1] < 0, minRateChange: 2.8 * (rCI[1] - rCI[0]) / 3.92 };
  }

  return { VERSION, SCENARIOS, compareRecordings, mulberry32, mean, sd, median, quantile, theilSen, npvi, synthesize, detect, analyze, matchToTruth, frameEnergy, applyAgc, clipFraction, stopBursts };
});
