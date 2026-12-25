# DDKScope — Quantitative Oral Diadochokinesis ("pa-ta-ka") Analyzer

> An educational / research prototype that turns the subjective bedside
> "say pa-ta-ka as fast as you can" speech test into objective,
> confidence-gated metrics from a microphone recording.
> **Not a medical device. Not for diagnosis or patient care.**

DDKScope is the third tool in a small "quantify-the-subjective-bedside-test" family with
**CapScope** (capillary refill time) and **PupilTrace** (pupillary light reflex). Same
philosophy — extract a physiological signal, detect the event of interest, report clinically
meaningful features with a confidence score — but a **new modality (audio)** and a **new kind of
analysis (discrete event detection + rhythm)**.

---

## 1. The problem (and why it's a good, under-explored project)

**Diadochokinesis (DDK)** — rapidly repeating **"pa-ta-ka"** (sequential motion rate, SMR) or a
single syllable like **"pa-pa-pa"** (alternating motion rate, AMR) — is a standard test of
**speech-motor control**. Speech-language pathologists and neurologists use it constantly because
different disorders leave different fingerprints:

| Pattern | Suggests |
|---|---|
| **Slow** overall rate | many dysarthrias, weakness |
| **Irregular** rhythm (uneven intervals) | **cerebellar ataxia** |
| Progressive **amplitude decrement** | **hypokinetic** (e.g. parkinsonian) speech |
| Steady fatigue / decline | neuromuscular (e.g. ALS) |

But it's almost always scored **by ear with a stopwatch** — "about five per second, sounds a bit
irregular." The *objective* measures that actually separate these patterns — **syllable rate,
inter-syllable interval regularity, and amplitude decrement** — are well defined in the speech
literature but are practically never available as a clean, self-contained tool. (Praat can do it,
but it's academic desktop software.) That makes a browser-based DDK analyzer a genuinely
**under-explored, tractable** project.

---

## 2. The science behind it

Each syllable is a burst of acoustic energy (a plosive release + a vowel). A DDK recording is
therefore a train of energy bursts, and the clinically meaningful quantities are all properties of
that train:

```
loudness
   │      ╱╲    ╱╲    ╱╲    ╱╲    ╱╲      ← one bump per syllable
   │     ╱  ╲  ╱  ╲  ╱  ╲  ╱  ╲  ╱  ╲
   └─────●────●────●────●────●────●──────► time
         └─ISI─┘                          ← inter-syllable interval
```

- **DDK rate** = syllables per second = `(N−1) / (t_last − t_first)`.
- **Rhythm regularity** = coefficient of variation of the intervals, `CV = std(ISI)/mean(ISI)`.
  Low CV = metronomic; high CV = ataxic.
- **Amplitude decrement** = the downward trend in syllable loudness across the run (linear fit of
  peak amplitude vs. syllable index) — the parkinsonian signature.
- **Tempo drift** = the trend in the intervals themselves (speeding up / slowing down).

### The signal pipeline
```
audio (mic / file / simulation)
        │  short-time RMS  → loudness envelope (20 ms window, 5 ms hop)
        ▼
adaptive peak picking  →  one peak per syllable
   (threshold = max(2.2·median, sensitivity·peak),  85 ms refractory)
        ▼
rate · interval CV · amplitude-decrement fit · tempo-drift fit
        ▼
confidence (syllable count, voiced SNR) + classification
```

The **voiced signal-to-noise ratio** uses a *low-percentile* envelope value as the noise floor
(not the median — at fast rates there is little silence between syllables, so the median sits well
above the true floor).

---

## 3. Running it

Pure client-side HTML/JS + the Web Audio API — **no build, no server, no dependencies.**

- **Easiest:** double-click `index.html` (runs from `file://`; upload + simulate work there).
- **Or serve it** (needed for the microphone, which browsers block on `file://`):
  ```bash
  cd DDKScope
  python3 -m http.server 4180
  # open http://localhost:4180
  ```

### Three ways to feed it data
1. **Simulate** — `Normal / Slow / Irregular (ataxic) / Decrementing` buttons synthesize a syllable
   train (voiced bursts at a chosen rate, regularity, and decrement, plus noise) and run the *real*
   envelope/peak pipeline on it. Best for understanding the metrics.
2. **Record (mic)** — a ~6 s capture; say the syllables as fast and evenly as you can.
3. **Upload** a `.wav` / `.mp3` / `.m4a` / `.webm` clip.

Pick the **task** (SMR "pa-ta-ka" vs AMR "pa-pa-pa"), nudge the **syllable-sensitivity** slider so
the dots land on each beat, and read the rate, the rhythm strip, and the confidence. Export the
**syllable CSV**, **report JSON**, or **chart PNG**.

---

## 4. Using it *as a student research project*

**Research question.** *Can objective DDK metrics (rate, CV, decrement) separate speech-motor
patterns more reliably than ear-and-stopwatch scoring?*

**Hypotheses**
- H1: Software rate agrees with manual syllable counting (the classic "count 20 syllables, time
  them" method) — test agreement with **Bland–Altman**.
- H2: Interval **CV** discriminates deliberately *regular* vs *irregular* productions better than
  listener judgement.
- H3: **Amplitude decrement** increases when a speaker is asked to "trail off," modelling
  hypokinetic decline.

**Ethical self-experiment protocol** (healthy volunteers; nothing invasive)
- Record AMR and SMR at **comfortable** vs **maximum** rate; repeat 3× (built-in mean ± SD).
- Deliberately produce **regular** vs **irregular** trains and **steady** vs **decrementing**
  loudness to create a known range, then see whether the metrics recover it.
- Vary mic distance / background noise to map out where confidence drops to Fair/Poor.

**Analysis from the exported CSV/JSON**
- **Bland–Altman** vs. manual counting; **test–retest** reproducibility.
- ROC / threshold analysis: what CV best flags "irregular"?
- Sensitivity to the sensitivity slider, task type, and recording conditions.

**What to write up**: the speech-motor background, the envelope/peak-picking DSP, your agreement
and reproducibility results, and the honest failure modes (§6).

---

## 5. Engineering notes (the non-obvious bits)

- **Peak picking with a refractory period.** A simple "above threshold" detector double-counts the
  plosive burst and the vowel of one syllable. An 85 ms minimum-distance (refractory) rule, keeping
  the louder peak within that window, gives one detection per syllable and caps the rate at a
  physiologically sane ~11/s.
- **Adaptive threshold.** `max(2.2·median, sensitivity·peak)` adapts to both quiet and loud
  recordings; the slider exposes the `sensitivity·peak` term for tricky clips.
- **Percentile noise floor for SNR.** Using the median as the floor underestimates SNR for fast
  speech (little inter-syllable silence); a 10th-percentile floor reflects the true background.
- **Confidence, not just a number.** Syllable count, voiced SNR, and interval sanity combine into
  Good / Fair / Poor; a clip that's too short, too quiet, or has too few syllables is reported
  *indeterminate* rather than given a fabricated rate.
- **Verified against ground truth.** The simulator's known parameters are recovered by the analyzer
  (Normal 6.6/s, Slow 3.4/s, Irregular CV ≈ 29%, Decrementing ≈ 43%), and pure noise is rejected.

---

## 6. Limitations (be upfront about these)

- **Microphone, distance, and room noise** change the envelope; loud rooms drop confidence.
- **Reference ranges vary** with age, language, and dialect — the "typical 5–7/s" band is a rough
  adult guide, not a diagnostic threshold.
- **It detects syllable *nuclei*, not phonemes** — it does not verify the speaker actually said
  "pa-ta-ka" correctly (place-of-articulation accuracy needs more than the energy envelope).
- **Very fast or slurred speech** can merge syllables; the sensitivity slider helps but can't fully
  resolve overlaps.
- **Not validated** against clinical DDK norms or instrumented references. Results are illustrative.

## 7. Possible extensions

- **Per-consonant analysis** of "pa-ta-ka" (separate the labial/alveolar/velar bursts using spectral
  centroid) to check sequencing accuracy, not just rate.
- **Vowel-formant / voice-quality** add-ons (jitter, shimmer, HNR) for a fuller speech-motor panel.
- **Spectral fatigue** tracking across a long sustained run for neuromuscular screening.
- **Auto-calibrated** noise gating and onset (not peak) timing for finer interval precision.
- Combine with **CapScope** and **PupilTrace** into one "objective bedside-signs" toolkit.

---

## 8. Selected reading (verify before citing)

- Fletcher SG. *Time-by-count measurement of diadochokinetic syllable rate.* J Speech Hear Res, 1972.
- Kent RD, Kent JF, Rosenbek JC. *Maximum performance tests of speech production.* JSHD, 1987.
- Speech-motor literature on AMR/SMR in ataxic vs hypokinetic dysarthria.

---

### Files
- `index.html` — the entire app (UI + envelope + syllable detection + charts + export).

**Disclaimer:** DDKScope is for education and methods research only. It is not a medical device, has
not been clinically validated, and must never be used to make decisions about a real person's health.

---

Built by Akhilan S K (B.S. Medical Sciences and Engineering, IIT Madras). Part of a small set of tools that turn subjective bedside tests into measured numbers, alongside [PupilTrace](https://github.com/akhilan-workspace/pupiltrace), [DDKScope](https://github.com/akhilan-workspace/ddkscope) and [NerveSpeed](https://github.com/akhilan-workspace/nervespeed).
