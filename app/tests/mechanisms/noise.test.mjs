// Noise math (plan item 11 S50, T41a; MECHANISM-TOOLS-SPEC §4.6.5): the radix-2 FFT against a direct DFT and Parseval,
// the Hann-windowed spectrum of synthetic held-still signals (a pure sine's peak frequency and amplitude, two sines
// resolved, white noise's flat spectrum, zero padding, and the coherent-gain correction), loop jitter on synthetic loop
// times with outliers, missing, repeated, and out-of-order times, and the noise floor shared with the fitter
// (tuning/characterize/preprocess.ts). Synthetic data only (no team's data). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeNoise,
  fft,
  hann,
  isPow2,
  loopJitter,
  msText,
  nextPow2,
  noiseSpectrum,
  percentileSorted,
  sig3,
  spectralRms,
  MIN_SPECTRUM_SAMPLES,
} from '../../src/tuning/noise.ts';
import { noiseFloor } from '../../src/tuning/characterize/preprocess.ts';

/** A seeded uniform generator in (0, 1) (Park-Miller), so every run sees the same noise. */
function rng(seed = 12345) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Seeded standard normal samples (Box-Muller). */
function gaussian(seed = 12345) {
  const u = rng(seed);
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

/** n samples at fs Hz of offset + Σ amp·sin(2πft + phase). */
function sines(n, fs, offset, comps) {
  return Array.from({ length: n }, (_, i) => {
    let v = offset;
    for (const c of comps) v += c.amp * Math.sin(2 * Math.PI * c.f * (i / fs) + (c.phase ?? 0));
    return v;
  });
}

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (tolerance ${tol})`);

// ------------------------------------------------------------------------------------------------------------ FFT

test('nextPow2 and isPow2', () => {
  assert.deepEqual([0, 1, 2, 3, 5, 8, 1000, 1024, 1025].map(nextPow2), [1, 1, 2, 4, 8, 8, 1024, 1024, 2048]);
  assert.deepEqual([1, 2, 64, 3, 0, 6, 1.5].map(isPow2), [true, true, true, false, false, false, false]);
});

test('fft matches a direct DFT and refuses a length that is not a power of two', () => {
  const u = rng(7);
  for (const n of [1, 2, 4, 8, 64]) {
    const xr = Array.from({ length: n }, () => u() - 0.5);
    const xi = Array.from({ length: n }, () => u() - 0.5);
    const re = Float64Array.from(xr);
    const im = Float64Array.from(xi);
    fft(re, im);
    for (let k = 0; k < n; k++) {
      let sr = 0;
      let si = 0;
      for (let j = 0; j < n; j++) {
        const a = (-2 * Math.PI * j * k) / n;
        sr += xr[j] * Math.cos(a) - xi[j] * Math.sin(a);
        si += xr[j] * Math.sin(a) + xi[j] * Math.cos(a);
      }
      near(re[k], sr, 1e-12, `re[${k}] of ${n}`);
      near(im[k], si, 1e-12, `im[${k}] of ${n}`);
    }
  }
  assert.throws(() => fft(new Float64Array(6), new Float64Array(6)), RangeError);
  assert.throws(() => fft(new Float64Array(8), new Float64Array(4)), RangeError);
});

test('Parseval: Σ|X|² = N·Σx² for the raw FFT', () => {
  const g = gaussian(3);
  const n = 4096;
  const x = Float64Array.from({ length: n }, () => g());
  let time = 0;
  for (const v of x) time += v * v;
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  fft(re, im);
  let freq = 0;
  for (let k = 0; k < n; k++) freq += re[k] * re[k] + im[k] * im[k];
  near(freq / (n * time), 1, 1e-12, 'Parseval ratio');
});

// ------------------------------------------------------------------------------------------------------- spectrum

test('the Hann correction: a bin-centered sine reads its own amplitude, and the gains are the periodic Hann window', () => {
  const fs = 100;
  const n = 1024;
  const f = (100 * fs) / n; // exactly bin 100
  const x = sines(n, fs, 12.5, [{ f, amp: 0.3, phase: 0.7 }]);
  const s = noiseSpectrum(x, fs, { units: 'in' });
  assert.equal(s.ok, true);
  assert.equal(s.fftSize, 1024);
  assert.equal(s.zeroPadded, false);
  near(s.coherentGain, 0.5, 1e-12, 'coherent gain');
  near(s.powerGain, 0.375, 1e-12, 'power gain');
  near(s.enbwHz, 1.5 * (fs / n), 1e-12, 'ENBW is 1.5 bins');
  // the raw bin amplitude, before any peak refinement, is the sine's amplitude (half of it without the correction)
  near(s.amplitude[100], 0.3, 1e-9, 'bin 100 amplitude');
  assert.equal(s.peaks[0].bin, 100);
  near(s.peaks[0].frequencyHz, f, 1e-9, 'peak frequency');
  near(s.peaks[0].amplitude, 0.3, 1e-9, 'peak amplitude');
  near(s.mean, 12.5, 1e-9, 'mean is the held position');
  near(s.rms, 0.3 / Math.SQRT2, 1e-9, 'RMS of a sine');
  near(hann(0, 8), 0, 1e-15);
  near(hann(4, 8), 1, 1e-15);
});

test('a pure sine off a bin: peak frequency within one bin and amplitude within 5%', () => {
  const fs = 80;
  for (const f of [3.3, 7.77, 12.5, 19.06, 31.4]) {
    const x = sines(700, fs, -4, [{ f, amp: 2.5, phase: 1.1 }]);
    const s = noiseSpectrum(x, fs);
    near(s.peaks[0].frequencyHz, f, s.binHz, `peak at ${f} Hz`);
    near(s.peaks[0].amplitude, 2.5, 0.05 * 2.5, `amplitude at ${f} Hz`);
    // the bin closest to the sine is within a bin of the refined peak
    assert.ok(Math.abs(s.peaks[0].bin * s.binHz - f) <= s.binHz, `bin of ${f} Hz`);
  }
});

test('two sines are resolved as the two largest peaks', () => {
  const fs = 100;
  const x = sines(2000, fs, 0, [
    { f: 8, amp: 1 },
    { f: 11, amp: 0.4, phase: 0.5 },
  ]);
  const s = noiseSpectrum(x, fs);
  const [a, b] = s.peaks;
  near(a.frequencyHz, 8, s.binHz, 'first peak');
  near(a.amplitude, 1, 0.05, 'first amplitude');
  near(b.frequencyHz, 11, s.binHz, 'second peak');
  near(b.amplitude, 0.4, 0.02, 'second amplitude');
  // the rest are window sidelobes, far below both
  for (const p of s.peaks.slice(2)) assert.ok(p.amplitude < 0.05 * 0.4, `sidelobe at ${p.frequencyHz} Hz`);
  assert.ok(s.peaks.length <= 5);
  assert.equal(noiseSpectrum(x, fs, { maxPeaks: 2 }).peaks.length, 2);
});

test('white noise has a flat spectrum, and the spectral RMS (Parseval) matches the RMS', () => {
  const g = gaussian(99);
  const n = 16384;
  const sigma = 0.02;
  const x = Array.from({ length: n }, () => 3 + sigma * g());
  const s = noiseSpectrum(x, 200);
  near(s.rms, sigma, 0.03 * sigma, 'RMS of white noise');
  near(spectralRms(s), s.rms, 0.03 * s.rms, 'spectral RMS');
  // mean power in each quarter of the band (DC and Nyquist left out) agrees within 15%
  const half = s.fftSize / 2;
  const q = Math.floor(half / 4);
  const powers = [0, 1, 2, 3].map((k) => {
    let p = 0;
    for (let b = Math.max(1, k * q); b < (k + 1) * q; b++) p += s.amplitude[b] ** 2;
    return p / q;
  });
  const avg = powers.reduce((a, b) => a + b, 0) / 4;
  for (const p of powers) near(p / avg, 1, 0.15, 'quarter-band power');
  // and that level is the white-noise level: E[A²] = 4σ²·Σw² / (Σw)² per bin
  const expected = (4 * sigma * sigma * s.powerGain) / (s.coherentGain * s.coherentGain * s.samples);
  near(avg / expected, 1, 0.1, 'per-bin power');
});

test('zero padding: a length that is not a power of two is padded, the result says so, and the axis follows', () => {
  const fs = 50;
  const x = sines(300, fs, 0, [{ f: 6.25, amp: 1 }]);
  const s = noiseSpectrum(x, fs, { units: 'deg' });
  assert.equal(s.samples, 300);
  assert.equal(s.fftSize, 512);
  assert.equal(s.zeroPadded, true);
  near(s.binHz, fs / 512, 1e-15, 'bin width');
  assert.equal(s.amplitude.length, 257);
  assert.equal(s.frequencyHz.length, 257);
  near(s.frequencyHz[256], fs / 2, 1e-12, 'Nyquist');
  near(s.frequencyHz[1], fs / 512, 1e-15, 'first bin');
  near(s.peaks[0].frequencyHz, 6.25, s.binHz, 'padded peak');
  near(s.peaks[0].amplitude, 1, 0.05, 'padded amplitude (the correction uses the real samples)');
  near(spectralRms(s), s.rms, 0.02 * s.rms, 'Parseval holds with padding');
  assert.match(s.summary, /300 samples at 50 Hz, padded to 512\./);
  assert.match(s.summary, /Largest peak: 6\.2\d? Hz at /);
  assert.ok(!noiseSpectrum(sines(256, fs, 0, [{ f: 5, amp: 1 }]), fs).summary.includes('padded'));
});

test('missing samples are skipped and counted; the detrend options', () => {
  const fs = 100;
  const clean = sines(512, fs, 1, [{ f: 10, amp: 0.1 }]);
  const x = clean.slice();
  x.splice(100, 0, NaN, Infinity);
  const s = noiseSpectrum(x, fs);
  assert.equal(s.samples, 512);
  assert.equal(s.skipped, 2);
  assert.equal(s.fftSize, 512);
  assert.match(s.summary, /2 missing samples skipped\./);
  // a slow drift: 'linear' removes it, 'mean' leaves it in the RMS
  const drift = clean.map((v, i) => v + 0.001 * i);
  const lin = noiseSpectrum(drift, fs, { detrend: 'linear' });
  const mean = noiseSpectrum(drift, fs);
  near(lin.rms, 0.1 / Math.SQRT2, 0.005, 'linear detrend RMS');
  assert.ok(mean.rms > 0.1, `mean detrend keeps the drift (${mean.rms})`);
  // 'none' keeps the offset in the FFT but the RMS is still about the mean
  const none = noiseSpectrum(clean, fs, { detrend: 'none' });
  near(none.rms, 0.1 / Math.SQRT2, 1e-3, "detrend 'none' RMS");
  near(none.amplitude[0], 1, 0.01, 'DC reads the offset');
});

test('a constant reading (an encoder holding still) reads exactly 0, with no peaks from float rounding', () => {
  for (const v of [1234.5678, 0.3, -17.25]) {
    for (const detrend of ['mean', 'linear', 'none']) {
      const s = noiseSpectrum(new Array(100).fill(v), 100, { units: 'in', detrend });
      assert.equal(s.rms, 0, `RMS of ${v} (${detrend})`);
      assert.equal(s.peakToPeak, 0, `peak to peak of ${v} (${detrend})`);
      // with 'none' the offset stays in, and the window's DC sidelobes (sampled off their nulls by the zero padding)
      // are real peaks, so only the detrended modes are checked for none
      if (detrend === 'none') continue;
      assert.equal(s.peaks.length, 0, `peaks of ${v} (${detrend})`);
      assert.equal(s.summary, 'RMS noise 0 in, noise floor 0 in. 100 samples at 100 Hz, padded to 128.');
    }
  }
});

test('too few samples or no sample rate: not ok, with a plain summary', () => {
  const few = noiseSpectrum([1, 2, 3, NaN], 50);
  assert.equal(few.ok, false);
  assert.equal(few.samples, 3);
  assert.equal(few.fftSize, 0);
  assert.equal(few.amplitude.length, 0);
  assert.equal(few.summary, `Not enough samples for a spectrum: 3 of the ${MIN_SPECTRUM_SAMPLES} it needs. Hold still a little longer.`);
  const noRate = noiseSpectrum(new Array(64).fill(0), NaN);
  assert.equal(noRate.ok, false);
  assert.match(noRate.summary, /^No sample rate/);
});

test('the noise floor is the fitter\'s (preprocess.ts noiseFloor), not a copy', () => {
  const g = gaussian(5);
  const x = Array.from({ length: 300 }, (_, i) => 0.5 * Math.sin(i / 20) + 0.01 * g());
  x[17] = NaN;
  const s = noiseSpectrum(x, 100);
  assert.equal(s.noiseFloor, noiseFloor(x));
  assert.equal(noiseSpectrum(x, 100, { noiseWindow: 15 }).noiseFloor, noiseFloor(x, 15));
  assert.match(s.summary, new RegExp(`noise floor ${sig3(noiseFloor(x)).replace('.', '\\.')}`));
  // too short for the floor's window: NaN, and the summary leaves it out
  const short = noiseSpectrum([0, 1, 0, 1, 0, 1, 0, 1], 10, { noiseWindow: 9 });
  assert.ok(Number.isNaN(short.noiseFloor));
  assert.ok(!short.summary.includes('noise floor'));
});

// --------------------------------------------------------------------------------------------------- loop jitter

/** Times from a dt list, starting at t0. */
function timesFrom(dts, t0 = 100) {
  const t = [t0];
  for (const d of dts) t.push(t[t.length - 1] + d);
  return t;
}

test('jitter: median, nearest-rank 95th percentile, longest gap, and long gaps, with the summary', () => {
  // 20 loops: 11 at 12 ms, 7 at 14 ms, one at 19 ms, and one 48 ms outlier
  const dts = [...new Array(11).fill(0.012), ...new Array(7).fill(0.014), 0.019, 0.048];
  const shuffled = [0.014, 0.012, 0.048, 0.012, 0.014, 0.012, 0.019, 0.012, 0.014, 0.012, 0.012, 0.014, 0.012, 0.014, 0.012, 0.012, 0.014, 0.012, 0.014, 0.012];
  assert.deepEqual([...shuffled].sort(), [...dts].sort());
  const j = loopJitter(timesFrom(shuffled));
  assert.equal(j.ok, true);
  assert.equal(j.samples, 21);
  assert.equal(j.sortedDtS.length, 20);
  near(j.medianDtS, 0.012, 1e-9, 'median');
  near(j.p95DtS, 0.019, 1e-9, 'p95');
  near(j.maxDtS, 0.048, 1e-9, 'max');
  near(j.meanDtS, dts.reduce((a, b) => a + b, 0) / 20, 1e-9, 'mean');
  near(j.rateHz, 1 / 0.012, 1e-6, 'rate');
  assert.equal(j.longGaps, 1);
  for (let i = 1; i < j.sortedDtS.length; i++) assert.ok(j.sortedDtS[i] >= j.sortedDtS[i - 1]);
  assert.equal(j.summary, 'Loop time: median 12 ms, 95% under 19 ms, longest 48 ms. 1 gap over twice the median.');
});

test('jitter skips missing, repeated, and out-of-order times and counts each', () => {
  const t = [0, 0.01, 0.02, NaN, 0.03, 0.03, 0.025, 0.04, undefined, 0.05, 0.0499, 0.07, Infinity];
  const j = loopJitter(t);
  assert.equal(j.missing, 3);
  assert.equal(j.repeated, 1);
  assert.equal(j.outOfOrder, 2);
  assert.equal(j.samples, 7);
  assert.deepEqual(
    [...j.sortedDtS].map((d) => Math.round(d * 1e6) / 1e6),
    [0.01, 0.01, 0.01, 0.01, 0.01, 0.02],
  );
  near(j.medianDtS, 0.01, 1e-12, 'median');
  assert.equal(j.longGaps, 0, 'a gap of exactly twice the median is not over it');
  assert.equal(
    j.summary,
    'Loop time: median 10 ms, 95% under 20 ms, longest 20 ms. 3 missing times skipped. 3 repeated or out-of-order times skipped.',
  );
});

test('jitter percentiles on a long synthetic list with outliers', () => {
  // 1000 loops: a 20 ms loop with ±2 ms jitter, plus 30 garbage-collection pauses of 60 to 90 ms
  const u = rng(42);
  const dts = Array.from({ length: 1000 }, (_, i) => (i % 33 === 5 ? 0.06 + 0.03 * u() : 0.018 + 0.004 * u()));
  const j = loopJitter(timesFrom(dts, 0));
  const sorted = [...dts].sort((a, b) => a - b);
  near(j.medianDtS, (sorted[499] + sorted[500]) / 2, 1e-9, 'median');
  near(j.p95DtS, sorted[949], 1e-9, 'p95 by nearest rank');
  near(j.maxDtS, sorted[999], 1e-9, 'max');
  assert.equal(j.longGaps, dts.filter((d) => d > 2 * j.medianDtS).length);
  assert.ok(j.longGaps >= 25 && j.longGaps <= 31, `long gaps ${j.longGaps}`);
  assert.ok(j.medianDtS > 0.018 && j.medianDtS < 0.022);
});

test('jitter with fewer than two usable times: not ok', () => {
  for (const t of [[], [1], [NaN, NaN], [2, 2, 1]]) {
    const j = loopJitter(t);
    assert.equal(j.ok, false);
    assert.ok(Number.isNaN(j.medianDtS));
    assert.ok(j.summary.startsWith('Not enough sample times to measure the loop time.'));
  }
  assert.equal(loopJitter([2, 2, 1]).summary, 'Not enough sample times to measure the loop time. 2 repeated or out-of-order times skipped.');
});

test('percentileSorted, msText, and sig3', () => {
  assert.equal(percentileSorted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  assert.equal(percentileSorted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
  assert.equal(percentileSorted([4], 0.95), 4);
  assert.ok(Number.isNaN(percentileSorted([], 0.5)));
  assert.equal(msText(0.012), '12 ms');
  assert.equal(msText(0.0187), '19 ms');
  assert.equal(msText(0.0048), '4.8 ms');
  assert.equal(msText(0.005), '5 ms');
  assert.equal(msText(NaN), '—');
  assert.deepEqual([0.012345, 12.46, 1234.5, 0, -0.5, 100].map(sig3), ['0.0123', '12.5', '1235', '0', '-0.5', '100']);
});

// -------------------------------------------------------------------------------------------------------- together

test('analyzeNoise: the spectrum uses the measured rate (one over the median loop time)', () => {
  // a held-still lift read every 12 ms with jitter, a 7 Hz vibration, and sensor noise
  const u = rng(8);
  const g = gaussian(9);
  const t = [0];
  for (let i = 1; i < 800; i++) t.push(t[i - 1] + 0.011 + 0.002 * u());
  const x = t.map((ti) => 10 + 0.05 * Math.sin(2 * Math.PI * 7 * ti) + 0.002 * g());
  const { jitter, spectrum } = analyzeNoise(t, x, { units: 'in' });
  near(spectrum.sampleRateHz, 1 / jitter.medianDtS, 1e-9, 'rate');
  near(spectrum.peaks[0].frequencyHz, 7, 2 * spectrum.binHz, 'vibration');
  near(spectrum.peaks[0].amplitude, 0.05, 0.01, 'vibration amplitude');
  assert.match(spectrum.summary, /^RMS noise 0\.0\d+ in, noise floor [\d.]+ in\. Largest peak: [\d.]+ Hz at 0\.0\d+ in\. 800 samples at 83\.\d Hz, padded to 1024\.$/);
  assert.match(jitter.summary, /^Loop time: median 12 ms, 95% under 13 ms, longest 13 ms\.$/);
  // an explicit rate wins
  assert.equal(analyzeNoise(t, x, { sampleRateHz: 50 }).spectrum.sampleRateHz, 50);
});

test('analyzeNoise leaves out samples whose times were repeated or out of order, so the FFT keeps their real order', () => {
  const fs = 100;
  const n = 256;
  const t = Array.from({ length: n }, (_, i) => i / fs);
  const x = sines(n, fs, 2, [{ f: 9, amp: 0.2 }]);
  const clean = analyzeNoise(t, x);
  // a repeated sample and a late packet that arrived out of order, each carrying a wrong reading
  const t2 = [...t.slice(0, 50), t[49], ...t.slice(50, 120), t[60], ...t.slice(120)];
  const x2 = [...x.slice(0, 50), 99, ...x.slice(50, 120), -99, ...x.slice(120)];
  const { jitter, spectrum } = analyzeNoise(t2, x2);
  assert.equal(jitter.repeated, 1);
  assert.equal(jitter.outOfOrder, 1);
  assert.equal(spectrum.timeSkipped, 2);
  assert.equal(spectrum.skipped, 0);
  assert.equal(spectrum.samples, n);
  assert.deepEqual([...spectrum.amplitude], [...clean.spectrum.amplitude]);
  assert.equal(spectrum.rms, clean.spectrum.rms);
  assert.equal(spectrum.noiseFloor, noiseFloor(x));
  // without the times the two wrong readings are in the FFT
  const blind = noiseSpectrum(x2, fs);
  assert.equal(blind.timeSkipped, 0);
  assert.equal(blind.samples, n + 2);
  assert.ok(blind.rms > 5 * clean.spectrum.rms);
});
