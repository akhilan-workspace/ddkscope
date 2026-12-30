# DDKScope — hard self-review

A reviewer-style critique of my own tool, written as harshly as I could, followed by what I changed
and the evidence. Every number here comes from `node validation/run.js` (see
`validation/RESULTS.md`), so it can be rerun.

## Round 1 critique of v1.0 (December 2026)

Severity: **[major]** would make a reviewer doubt the result; **[minor]** weakens it; **[code]** engineering.

1. **[major] "Verified against ground truth" compared against the wrong thing.** The README quotes
   "Normal 6.6/s, Slow 3.4/s, Irregular CV ≈ 29%, Decrementing ≈ 43%" as recovered values, but never
   states the true values. The simulator stores the true syllable times (`State._trueOnsets`) and
   the code never uses them. Checking properly: rates match (6.58 vs 6.59, 3.36 vs 3.36), but in the
   decrementing case the detector **misses 2 of 30 syllables** and the true loudness decrement is
   about **53%** (−6.6 dB), not 43%. "Recovers 43%" is an under-estimate presented as a success.
2. **[major] The test signal is far too easy.** Syllables are identical harmonic tones with a click,
   separated by silence, in white noise. Real "pa-ta-ka" has formant-shaped vowels, place-specific
   bursts and aspiration, vowels that shorten and run together at fast rates, room reverberation, and
   speech-like background noise. One clean seed per scenario says nothing about real recordings.
3. **[major] The detector breaks in predictable ways.** The threshold is `max(2.2·median, sens·max)`:
   - one loud transient (a cough, a mic bump, a door) raises `max` and suppresses every real syllable;
   - at fast rates, syllables fill most frames, the *median* rises, and `2.2·median` can exceed the
     peaks; and
   - there is no notion of *prominence*, so reverberant tails and noise bumps above threshold count.
4. **[major] Timing uses loudness peaks, not syllable onsets.** Intervals are measured peak-to-peak of
   the RMS envelope, so they inherit vowel-length variation. Clinical DDK timing is onset-based.
5. **[major] The SMR / AMR selector does nothing** except change a label. For "pa-ta-ka" it neither
   checks the three-syllable structure nor adjusts reference ranges. That is misleading UI.
6. **[minor] Decrement is a linear fit on linear amplitude.** Loudness is perceived and conventionally
   reported in dB; a least-squares fit is pulled by one loud or soft syllable. A robust slope in dB
   (Theil–Sen) is the right tool.
7. **[minor] No uncertainty.** A rate from 16 syllables is reported to two decimals with no interval.
8. **[minor] One reference band for everything.** "Typical 5–7/s" is applied to both tasks and all
   ages and languages; the colour-coded verdict implies a clinical threshold that doesn't exist here.
9. **[minor] No rejection of non-speech events.** Breaths before the run, a cough after it, or a click
   are all candidate "syllables". Vowel nuclei are voiced; nothing checks voicing.
10. **[code] Single inline script with dead code** (`toMonoNorm`, unused `sc.amp0`, unused true
    onsets), no tests, numbers in the README not reproducible by anyone else.
11. **[minor] README over-claims novelty.** Automated DDK analysis exists (commercial Motor Speech
    Profile, Praat scripts, published neural-network DDK detectors). The honest contribution is an
    open, transparent, browser-only pipeline with a published validation.

## Response to round 1 (v2.0)

Numbers below are from `validation/RESULTS.md` (288 synthetic recordings, fixed seeds) and the eSpeak check.

| # | What changed | Evidence |
|---|---|---|
| 1 | Validation now compares against the true syllable times of every recording (syllable F1, rate, rhythm CV and decrement errors) instead of quoting recovered values without the truth. The README says plainly what v1.0's 43% meant. | Decrement: true −8 dB, v2 median 8.1 dB (error 0.4 dB). |
| 2 | New source-filter synthesiser: formant vowels with jitter, shimmer and f0 declination; /p/ /t/ /k/ bursts with different spectra; aspiration; vowels that shorten at fast rates; white, pink or babble noise; reverberation; cough and click transients. Plus an independent synthesiser (eSpeak). | 6 speaking patterns × 6 conditions × 8 seeds; eSpeak at 3 speeds × 2 noise levels. |
| 3 | The detector no longer uses `max` or `median` thresholds. Peaks need prominence above their neighbouring valleys, must be voiced, and must sit within 12 dB of the typical syllable; the longest regular run is kept. | Cough after the run: rate error 4.75% → 0.06%, rhythm CV error 21.1 → 0.4 points. Click: 3.40% → 0.06%. |
| 4 | Intervals are measured onset-to-onset (rise through peak − 6 dB), not peak-to-peak. | Rhythm CV error 1.4 → 0.4 points in a quiet room. |
| 5 | The SMR setting now changes the analysis: an experimental pa-ta-ka sequence index from burst spectra. | Index > 0.5 in 100% of synthetic pa-ta-ka recordings; 1.50 on eSpeak "pa ta ka". |
| 6 | Decrement is a Theil–Sen slope of syllable level in dB, reported in dB and %. | See 1. |
| 7 | Bootstrap 95% intervals for rate and rhythm CV. | The rate interval contains the speaker's underlying rate in 92% of recordings. |
| 8 | The verdict now only says whether the rate is below a rough adult guide, with the caveat that norms depend on age, language and dialect; the colour no longer implies a clinical threshold. | — |
| 9 | Voicing check and run segmentation ignore breaths, coughs and clicks; the notes say how many sounds were ignored. | 40/40 noise-only clips reported invalid. |
| 10 | Code split into `core.js` (no DOM) and the UI; dead code removed; every README number regenerated by a script. | — |
| 11 | README describes prior work and states the contribution honestly. | — |

## Round 2 critique of v2.0

1. **[major] Still no real speech.** Both test sets are synthetic. The eSpeak check is independent of my
   synthesiser but not of synthesis in general. A set of real recordings (healthy volunteers, AMR and
   SMR, several phones) with hand-marked syllable onsets is the decisive test.
2. **[major] Reduced syllables are undercounted.** On eSpeak's fluent "pataka", where the unstressed
   "ka" loses its energy dip, v2 finds 13–14 of 21 syllables. Slurring is exactly what DDK is meant to
   reveal, so this is the most important algorithmic weakness left.
3. **[minor] The pa-ta-ka index has no validated threshold** and was only checked on synthetic speech.
4. **[minor] Short runs** (fewer than ~12 syllables) give unstable CV and nPVI; the confidence notes say
   so, but the intervals from so few intervals are themselves rough.
5. **[code] No automated tests** ran on each change.

## Response to round 2

- (5) Added `test/core.test.js` (Node's test runner: Theil–Sen and nPVI on known data, detection on a
  clean synthetic run, cough rejection, noise-only rejection) and a GitHub Actions workflow that runs
  the unit tests and the full validation on every push.
- (2) I tried a gap-filling pass (look for a consonant burst in high-frequency energy inside unusually
  long gaps). It found only one extra syllable across the six fluent "pataka" cases, so I removed it
  rather than ship complexity that doesn't work. The README now lists this limitation prominently and
  advises speakers to articulate each syllable; the proper fix is a detector trained on annotated
  real recordings.
- (1), (3), (4) need real data. They are written into the README as the next step.

## Round 3 critique (harsher)

1. **The loudness decrement trusts the microphone.** Phones, voice-memo apps, WhatsApp and iOS Safari often apply automatic gain control (AGC). AGC is designed to undo loudness changes, which is exactly the measure that separates hypokinetic speech. The app asked the browser to switch AGC off but never checked whether it did, and nothing looked for AGC in uploaded files.
2. **Clipping was invisible.** A speaker close to the mic or a high input gain flattens the loud early syllables, which shrinks the decrement.
3. **8 kHz audio was untested.** Phone calls and many messaging apps record at 8 kHz. The /t/ burst filter was designed up to 7 kHz, which is above the 4 kHz limit of such audio, so the synthesiser's filters were unstable there and the pa-ta-ka check had never been run.
4. **Decrement validation only ever used a clean, honest recording chain.**

## Round 3 responses

| # | Change | Evidence (validation/round3.js) |
|---|---|---|
| 1 | Synthesiser gained a phone-style AGC (0.3 s attack, 1.5 s release, ±20 dB). Detector measures the noise level in the gaps between syllables; if those gaps hold noise (within 3 dB of the quiet floor) and their level trends by >1.5 dB, standing out ≥3× from gap-to-gap scatter, the result says the decrement can't be trusted. The live recorder now reads back the browser's actual settings and warns if AGC or noise suppression stayed on. | AGC cut a true 8 dB decrement to 6.1 dB and invented 4.6 dB in steady speech; flagged 90–100% with steady noise, 50% with talkers nearby; 1 false alarm in 144 ordinary recordings |
| 2 | Clipping detector: share of samples in flat runs at full scale; above 0.05% the result is marked Fair with a note, and the decrement is called untrustworthy. | Flagged 100% at 6 and 12 dB overdrive; 0 false alarms in 144; 12 dB overdrive cuts 8 dB to 5.1 dB |
| 3 | Filters are clamped below Nyquist; the burst check already adapts to the sample rate. A note explains the narrower band at low sample rates. | 8 kHz: F1 1.000, rate error 0.08%, triplet index 1.47 (same as 44.1 kHz) |
| 4 | Both phone problems are now part of the validation, with simulator checkboxes in the UI so anyone can see the effect. | `npm test` round-3 test; UI smoke test |

Still open: the AGC check is blind in echoey rooms (the gaps hold echo, not noise) and weak with background talkers. A real fix needs recordings from actual phones with and without AGC.

## Round 4 critique

1. **The known failure was left as a limitation.** Fluent "pataka" lost a third of its syllables (eSpeak: 13–14 of 21), so rate came out about a third too low. That is exactly the speech style a clinician hears in fast, slurred DDK.
2. **Detection used only loudness peaks.** Every DDK syllable starts with a stop consonant (/p/, /t/, /k/), whose release is a sharp burst of high-frequency energy out of silence. That cue was unused.
3. **The eSpeak check had no quiet-room condition**, so it could not separate "the detector misses this" from "noise hides this".

## Round 4 responses

| # | Change | Evidence |
|---|---|---|
| 1, 2 | Added stop-burst detection (≥ 15 dB rise above 2 kHz out of a quiet closure). A burst with no syllable within −40 to +60 ms, lying between two found syllables, is counted as a reduced syllable. Reduced syllables count for rate and rhythm but are left out of the loudness trend, drawn as hollow dots, and marked in the CSV. The synthesiser gained `reduceEvery`/`reduceDb` to test this. | validation/round4.js: 144/216 → 208/216 syllables (rate error 32% → 0.2%) in quiet, fan and talker noise; 173/216 with noise plus echo; 0 wrong additions in 144 ordinary recordings; main validation and round 3 unchanged |
| 3 | eSpeak check now includes 45 dB SNR. | Fluent "pataka": 14 → 19–20 of 21 in quiet at the two slower speeds; still 13–14 in noise and at the fastest speed |

Still open: a reduced syllable at the very end of the run is not added, and a burst that is itself faint (as in eSpeak) is lost once noise fills the pauses.

## Round 6 critique

1. **No way to compare two recordings.** Tracking a person over days, or before and after therapy, is the main research use, and the app showed single recordings only.
2. **Charts had no text alternative** for screen readers.

## Round 6 responses

| # | Change | Evidence (`validation/compare.js`, 150 pairs per row, fan noise at 25 dB) |
|---|---|---|
| 1 | `compareRecordings`: change in syllable rate and in rhythm CV between two saved recordings, each with a bootstrap 95% interval over the intervals between syllables, and the smallest rate change those recordings could detect. The app refuses to compare pa-pa-pa with pa-ta-ka. | No real change: rate false alarms 4–7%, rhythm 4–5%, also for decrementing and irregular speech. A 0.5/s slowdown and a 1/s slowdown were found in 100% of pairs; a CV change from 5% to 15% in 100%. Rate interval coverage 93–96% |
| 2 | Charts have `role="img"` with a description. | Scorecard accessibility check passes |

## Round 7 critique

1. **Mains hum was never tested.** Rooms with ceiling fans, tube lights and cheap phone chargers add a steady 50 Hz buzz with harmonics up to about 400 Hz. Voiced speech is also periodic, so hum could look like a vowel, fake a syllable rhythm, or make a noise-only recording pass the validity check.
2. **A reduced last syllable was always dropped** (round 4 left it open), so a fluent "pa-ta-ka" ending on a whispered "ka" lost one syllable.
3. **A quiet bug in burst recovery.** The typical gap from a consonant burst to the syllable's measured onset was taken from every burst near a syllable, including a second, later burst inside the same syllable, so the estimate was biased and recovered syllables were sometimes placed in the wrong spot.

## Round 7 responses

| # | Change | Evidence |
|---|---|---|
| 1 | Synthesiser gained `humDb`/`humHz` (50 Hz with 8 harmonics), and the simulator has a "50 Hz mains hum" checkbox. No detector change was needed. | validation/round7.js: with hum as loud as the speech, syllable F1 stays 1.000, rate error below 0.1% and the 8 dB decrement reads 7.9 dB. Hum alone, or under desk taps at 6/s, gave a valid result in 0 of 48 recordings. The analysis band starts at 300 Hz and hum is steady, so it forms no syllable-like peaks. |
| 2 | A burst one regular step after the last syllable (0.75–1.35 intervals) is now added when a real closure dip comes before it and the speech-band energy rises at least 8 dB after it. | Reduced syllables found rise from 208 to 212 of 216 in quiet and fan noise. A first version that checked energy alone added a false 21st syllable to four eSpeak recordings (the fading tail of the last vowel); requiring the closure dip removed all four, and eSpeak counts are back to 35/45. |
| 3 | The burst-to-onset gap now uses each syllable's own first burst. | validation/round4.js; 0 wrong additions in 144 ordinary recordings |

All earlier checks are unchanged (main validation, round 3, round 4, comparison, `npm test`). `validation/_results.js` now replaces a round's section in RESULTS.md instead of appending a duplicate.

## Round 8 critique

1. **Children were never tested.** DDK is widely used with children, whose voices have a higher pitch (about 250–350 Hz) and formants about 1.2–1.35 times higher. A pitch harmonic close to a formant, or a formant pushed above the analysis band, could change the syllable envelope.
2. **The app judged children against the adult guide.** A healthy 6-year-old repeats syllables more slowly than an adult, so "below the rough adult guide" would mislabel a typical child.
3. **Very fast speech was untested, and its rejection message was wrong.** Rates above 8/s were not checked, and a recording rejected for an impossible rate (12/s or more) was told "too few clear syllables, or the speech is too close to the background", which points the person at the wrong problem.

## Round 8 responses

| # | Change | Evidence |
|---|---|---|
| 1 | Synthesiser gained `formantScale`; children at three ages tested in fan noise and in a noisy echoey room. No detector change was needed. | validation/round8.js: syllable F1 1.000 in all 12 child rows, rate error below 0.1%, all valid; the 8 dB decrement reads 7.4–8.7 dB; the pa-ta-ka index is unchanged (1.45–1.49) |
| 2 | A "Speaker: adult / child" choice. For a child the app gives no adult verdict and says to compare with published norms for the child's age and language. | UI; scorecard |
| 3 | Rates of 8–11/s tested; a failed recording now gets each specific reason (fewer than 6 syllables; speech too close to the background, with its level; peaks too fast to be syllables). | validation/round8.js: F1 1.000 at 8–11/s; peaks at 13/s rejected with the "too fast" reason in 8 of 8 |
