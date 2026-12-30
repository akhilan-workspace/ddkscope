# DDKScope — quantitative oral diadochokinesis ("pa-ta-ka") from a microphone

> An educational / research prototype that turns the bedside "say pa-ta-ka as fast as you can" test
> into syllable rate, rhythm regularity and loudness decrement, each with an uncertainty.
> **Not a medical device. Not for diagnosis or patient care.**

[![validation](https://github.com/akhilan-workspace/ddkscope/actions/workflows/validate.yml/badge.svg)](https://github.com/akhilan-workspace/ddkscope/actions/workflows/validate.yml)

<img src="docs/screenshot.png" width="360" alt="DDKScope result on a simulated pa-ta-ka recording">

*DDKScope's result panel on a simulated pa-ta-ka recording, with the simulation truth shown underneath.*

Part of a small set of tools that turn subjective bedside tests into measured numbers, with
[PupilTrace](https://github.com/akhilan-workspace/pupiltrace) and
[NerveSpeed](https://github.com/akhilan-workspace/nervespeed).

**v2 (December 2026)** is a rewrite after a hard self-review: see [CRITIQUE.md](CRITIQUE.md) for every
weakness found in v1.0 and how it was answered, and [validation/RESULTS.md](validation/RESULTS.md) for
the evidence. Headline changes:

- **New syllable detector:** speech-band (300–3400 Hz) energy in dB, prominence-based peak picking,
  a voicing check that ignores clicks, coughs and breaths, a level gate against background talkers,
  and onset timing. A single cough no longer wrecks the result.
- **Realistic test signals:** a source-filter speech synthesiser (formant vowels, place-specific
  /p/ /t/ /k/ bursts, aspiration, vowels that shorten at fast rates) in white, pink or babble noise,
  with optional room reverberation, a cough or a mic click, and known syllable times.
- **Independent check** on speech from eSpeak, a different synthesiser.
- **New measures:** 95% intervals for rate and rhythm CV, nPVI, loudness decrement in dB (robust
  Theil–Sen slope), first- versus second-half rate, and an experimental pa-ta-ka sequence index.
- All signal processing moved into `core.js`, shared by the app and the validation scripts.

---

## 1. What DDK measures

Repeating **"pa-pa-pa"** (alternating motion rate, AMR) or **"pa-ta-ka"** (sequential motion rate, SMR)
as fast and evenly as possible is a standard test of speech-motor control. A slow rate, an irregular
rhythm, or loudness that fades across the run each point in a different direction (for example, an
irregular rhythm in ataxic dysarthria, a fading loudness in hypokinetic dysarthria). Clinically it is
usually scored by ear with a stopwatch. Automated DDK analysis exists (commercial software, Praat
scripts, published neural-network detectors); this project's contribution is an open, browser-only
pipeline with a published, adversarial validation.

## 2. Method

```
audio (mic / file / simulation)
  │ band-pass 300–3400 Hz → 20 ms RMS every 5 ms → 25 ms smoothing → dB
  ▼
candidate peaks: local maxima ≥ 6 dB above the noise floor (10th percentile)
  │ prominence ≥ 6 dB (adjustable), non-maximum suppression within 70 ms
  │ voicing: normalised autocorrelation 50–450 Hz ≥ 0.3 on a 40 ms window (vowels are voiced)
  │ level: within 12 dB of the typical syllable (drops background talkers)
  │ run: keep the longest regularly spaced run (drops a stray breath, cough or word)
  ▼
onset = where the energy rises through (peak − 6 dB) after the preceding valley
  ▼
rate = (N − 1)/(last onset − first onset) ;  interval CV ; nPVI ; tempo drift (Theil–Sen)
loudness decrement = −(Theil–Sen slope of syllable level in dB) × (N − 1)
95% intervals: bootstrap of the inter-onset intervals
pa-ta-ka sequence index: burst spectral centroid (1–7 kHz) autocorrelation at lag 3 minus lags 1–2
```

The sequence index exploits the fact that /p/, /t/ and /k/ bursts have different spectra (on eSpeak
speech the centroids were about 2.0, 3.9 and 2.7 kHz); a repeating three-syllable pattern gives a
high lag-3 correlation. It is experimental and not validated on real speech.

## 3. Validation (summary)

`node validation/run.js` synthesises 288 recordings (6 speaking patterns × 6 recording conditions ×
8 seeds) with known syllable times and runs the v1.0 detector (`validation/legacy_v1.js`, copied from
the `v1.0` branch) and v2 on identical audio.

| Condition | Syllable F1 v1 → v2 | Rate error v1 → v2 | Rhythm CV error v1 → v2 |
|---|---|---|---|
| Quiet room | 0.984 → 1.000 | 0.21% → 0.06% | 1.4 → 0.4 points |
| People talking nearby (babble, 15 dB) | 0.984 → 1.000 | 0.17% → 0.05% | 1.6 → 0.4 |
| Babble 10 dB + echoey room | 0.949 → 0.994 | 0.49% → 0.11% | 3.0 → 0.6 |
| A cough after the run | 0.911 → 1.000 | 4.75% → 0.06% | 21.1 → 0.4 |
| A mic click before the run | 0.964 → 1.000 | 3.40% → 0.06% | 12.7 → 0.4 |

Also: an 8 dB loudness decrement is recovered as 8.1 dB (median absolute error 0.4 dB); 40/40
noise-only clips are reported invalid; the pa-ta-ka index is above 0.5 in 100% of pa-ta-ka recordings.

`node validation/espeak_check.js` (after `npm install`) uses eSpeak speech instead, now at 45, 30 and
15 dB SNR: exact syllable counts are 17/45 for v1 and 35/45 for the current version. The remaining misses
are fluent "pataka" said as one word, where eSpeak shrinks the unstressed "ka" to a near-whisper. Since
round 4 the app counts a syllable from its consonant burst alone when the vowel is too weak (19–20 of 21
in quiet audio at the two slower speeds), but once noise fills the pauses it still finds only 13–14 of 21.

`node validation/round4.js`: with every third syllable reduced to a burst and a faint 30 ms vowel, the
syllables found rise from 144/216 to 208–212/216 (rate error 32% → 0.1–0.2%) in quiet, fan and talker noise, with
no wrong additions in 144 ordinary recordings; in a noisy echoey room 173/216.

`node validation/round7.js`: 50 Hz mains hum (from fans, tube lights and chargers), even as loud as the
speech, leaves syllable F1 at 1.000 and the decrement within 0.2 dB, and hum without speech never passed as a
valid recording (0 of 48).

`node validation/round8.js`: children's voices (pitch 250–350 Hz, formants 1.2–1.35× higher) and adult rates up to
11/s give syllable F1 1.000 and rate error below 0.1%. For a child the app gives no adult verdict.

`node validation/compare.js`: comparing two saved recordings (e.g. two days) gives the change in rate and
rhythm with 95% intervals; with no real change it flags one 4–7% of the time, and it found a 0.5/s slowdown in
every one of 150 simulated pairs.

`node validation/round3.js` covers phone recordings. Automatic gain control shrinks a real 8 dB
decrement to about 6 dB and invents a 4–5 dB one in steady speech; the app flags it in 90–100% of
recordings with steady background noise (about half with talkers nearby), with 1 false alarm in 144
ordinary recordings. Clipping is flagged every time. 8 kHz phone audio gives the same rate, rhythm
and pa-ta-ka index as 44.1 kHz. Full tables:
[validation/RESULTS.md](validation/RESULTS.md).

## 4. Running it

Pure client-side HTML/JS + the Web Audio API, no build. Open `index.html` (upload and simulation work
from `file://`); the microphone needs `https://` or localhost: `python3 -m http.server 4180`.

1. **Record** about 5–7 s of repetitions, **upload** a clip, or **simulate** a speaker (choose the room,
   SNR, echo and a cough to see how the detector copes).
2. Pick the task (AMR or SMR). The default prominence suits most recordings.
3. Read the rate with its interval, the rhythm strip, the loudness trend and the confidence notes.
   Export a per-syllable CSV, a JSON report or the chart.

Tests: `npm test` (unit tests) and `npm run validate` (the 288-recording check, about 15 s).

## 5. Using it as a student research project

- **Agreement:** compare v2's rate with hand counting from a spectrogram (Bland–Altman) on recordings of
  healthy volunteers, AMR and SMR, comfortable and maximum rate, 3 repeats each.
- **Known manipulations:** volunteers produce deliberately regular vs irregular trains and steady vs
  fading loudness; test whether CV, nPVI and the decrement separate them.
- **Robustness:** repeat with phone vs laptop microphones, distances and background noise, and record
  where the confidence drops.

## 6. Limitations

- **Validated only on synthetic speech** (our synthesiser and eSpeak). Real recordings with
  hand-annotated syllable times are the necessary next step.
- **Mains hum is handled** (round 7), but other steady tonal noise above 300 Hz, such as a whining motor, is untested.
- **Reduced syllables can merge.** Fluent or slurred speech, where a syllable loses its energy dip,
  is undercounted unless its consonant burst is clear; in noise eSpeak "pataka" still gives 13–14 of 21. This matters because slurring is part of what DDK
  assesses. Asking speakers to articulate each syllable helps; a detector trained on annotated
  recordings would be the proper fix.
- **Loudness needs an honest microphone.** Phone voice recorders, messaging apps and iOS Safari
  often keep automatic gain control on. The app asks the browser to switch it off, says when the
  browser refuses, and flags the pattern in the audio, but it misses about half the cases when other
  people are talking nearby. Treat the decrement from such recordings as unknown.
- **It detects syllable nuclei, not phonemes;** the sequence index is a rough check of the p-t-k
  pattern, not a test of articulation accuracy.
- **Reference ranges** depend on age, language and dialect; the "rough adult guide ≈ 5–7/s" is not a
  threshold.

## 7. Files

- `index.html` — the app. `core.js` — synthesiser, detector and metrics (browser and Node).
- `validation/run.js`, `validation/legacy_v1.js`, `validation/espeak_check.js`, `validation/RESULTS.md`.
- `test/core.test.js` — unit tests. `CRITIQUE.md` — the self-review and responses.

**About the v1.0 numbers.** Earlier descriptions quoted v1.0's simulator results (6.6/s and 3.4/s
rates, rhythm CV 29%, amplitude decrement 43%). They are reproducible from the `v1.0` branch. The rates and
CV matched that simulator's truth; the 43% decrement was below its true ~53% and the detector missed
2 of 30 syllables in that run (CRITIQUE.md, point 1).

## 8. Reading (verify before citing)

- Fletcher SG (1972). Time-by-count measurement of diadochokinetic syllable rate. J Speech Hear Res 15:763–770.
- Kent RD, Kent JF, Rosenbek JC (1987). Maximum performance tests of speech production. J Speech Hear Disord 52:367–387.
- Low EL, Grabe E, Nolan F (2000). Quantitative characterisations of speech rhythm. Language and Speech 43:377–401.
- Sen PK (1968). Estimates of the regression coefficient based on Kendall's tau. J Am Stat Assoc 63:1379–1389.

**Disclaimer:** DDKScope is for education and methods research only. It is not a medical device, has
not been clinically validated, and must never be used to make decisions about a real person's health.

---

Built by Akhilan S K (B.S. Medical Sciences and Engineering, IIT Madras).
