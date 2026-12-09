// Noise math for a held-still mechanism (plan item 11 S50, T41a; MECHANISM-TOOLS-SPEC §4.6.5): the spectrum of a
// held-still signal (a radix-2 FFT with a Hann window) and the robot's loop jitter from its sample times. The noise view
// (S51, NoisePanel.tsx) draws these results and shows their plain-language summaries.
//
// Spectrum: the finite samples are detrended (the mean by default), multiplied by a periodic Hann window, zero-padded to
// the next power of two (the result says so), and transformed in place by an iterative radix-2 FFT on Float64Arrays.
// Amplitudes are single-sided and divided by the window's coherent gain, so a sine of amplitude A reads A in the
// signal's own units, and a constant reading reads exactly 0 (float rounding is cleared). With the sample times
// (analyzeNoise), a sample whose time the jitter skips is left out too. The frequency axis comes from the measured
// sample rate (one over the median loop time). The noise floor is SysId's, from tuning/characterize/preprocess.ts
// (`noiseFloor`): one floor shared with the fitter (§4.4.2), never a copy.
//
// Loop jitter: the median and 95th-percentile time between samples, the longest gap, and how many gaps are over twice
// the median. Missing times are skipped, and so are repeated or out-of-order times (a time no later than the last one
// kept); each skip is counted.
//
// Allocation: only the result arrays (the FFT works in place in the arrays the spectrum returns). Pure module (no DOM,
// no React, no store), node-importable, tested in node (tests/mechanisms/noise.test.mjs).
import { noiseFloor } from './characterize/preprocess.ts';
import { plural } from '../lib/text.ts';

// ------------------------------------------------------------------------------------------------------------- FFT

/** The smallest power of two at or above n (1 for n <= 1). */
export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** True when n is a power of two (1, 2, 4, ...). */
export function isPow2(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && (n & (n - 1)) === 0;
}

/** In-place iterative radix-2 FFT (forward, no scaling): X[k] = Σ x[j]·e^(−2πi·jk/N). `re` and `im` must have the
 *  same power-of-two length. Allocates nothing: each stage computes its twiddle factors directly (N − 1 sine and
 *  cosine pairs in all), which keeps them exact for any N. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (im.length !== n) throw new RangeError('fft: re and im must have the same length');
  if (!isPow2(n)) throw new RangeError('fft: the length must be a power of two');
  // bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
      tmp = im[i];
      im[i] = im[j];
      im[j] = tmp;
    }
  }
  // butterflies
  for (let len = 2; len <= n; len *= 2) {
    const half = len / 2;
    const step = (-2 * Math.PI) / len;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(step * k);
      const wi = Math.sin(step * k);
      for (let i = k; i < n; i += len) {
        const j = i + half;
        const xr = re[j] * wr - im[j] * wi;
        const xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr;
        im[j] = im[i] - xi;
        re[i] += xr;
        im[i] += xi;
      }
    }
  }
}

/** Sample i of a periodic Hann window of length n: 0.5 − 0.5·cos(2πi/n) (its coherent gain is exactly 0.5). */
export function hann(i: number, n: number): number {
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
}

// --------------------------------------------------------------------------------------------------------- spectrum

/** Fewest finite samples the spectrum needs. */
export const MIN_SPECTRUM_SAMPLES = 8;

export interface SpectrumPeak {
  /** Hz, refined between bins by a Gaussian (log-parabola) fit over the bin and its two neighbors. */
  frequencyHz: number;
  /** Single-sided amplitude in the signal's units, with the same refinement. */
  amplitude: number;
  /** The FFT bin of the local maximum. */
  bin: number;
}

export interface SpectrumOptions {
  /** What is removed before the window: 'mean' (default), 'linear' (a least-squares line over the sample index, for a
   *  slow drift), or 'none'. */
  detrend?: 'mean' | 'linear' | 'none';
  /** How many peaks to return, largest first (default 5). */
  maxPeaks?: number;
  /** Samples in the noise floor's moving average (default 9, as the fitter). */
  noiseWindow?: number;
  /** Units of the signal for the summary ("in", "deg", "rpm"); default none. */
  units?: string;
  /** The samples' times in seconds, index by index. When given, a sample whose time `loopJitter` skips as repeated or
   *  out of order is left out too (counted in `timeSkipped`), so the FFT never sees samples out of their real order. */
  t?: ArrayLike<number>;
}

export interface NoiseSpectrum {
  /** False when there are too few finite samples or no sample rate; `summary` says which. */
  ok: boolean;
  /** Finite samples used. */
  samples: number;
  /** Samples skipped because they were not finite. */
  skipped: number;
  /** Finite samples left out because their time was repeated or out of order (only with `opts.t`). */
  timeSkipped: number;
  /** FFT length (a power of two; 0 when not ok). */
  fftSize: number;
  /** True when the samples were zero-padded to reach `fftSize`. */
  zeroPadded: boolean;
  /** Hz, the rate the frequency axis uses. */
  sampleRateHz: number;
  /** Hz between bins: sampleRateHz / fftSize. */
  binHz: number;
  /** Bin frequencies in Hz, 0 to Nyquist (fftSize / 2 + 1 entries). */
  frequencyHz: Float64Array;
  /** Single-sided amplitude per bin, in the signal's units (corrected for the window's coherent gain). */
  amplitude: Float64Array;
  /** Largest local maxima of `amplitude` (DC and Nyquist excluded), largest first. */
  peaks: SpectrumPeak[];
  /** Mean of the finite samples (the held position). */
  mean: number;
  /** RMS of the detrended samples (about the mean with detrend 'none'): the RMS noise, in the signal's units. A
   *  constant signal reads exactly 0 (float rounding below 1e-10 of the signal's size is cleared). */
  rms: number;
  /** Largest minus smallest detrended sample. */
  peakToPeak: number;
  /** SysId's automatic noise floor (preprocess.ts `noiseFloor`, the same function the fitter uses); NaN with too few
   *  samples for its window. */
  noiseFloor: number;
  /** Σw / n: the window's coherent gain (0.5 for the periodic Hann window). */
  coherentGain: number;
  /** Σw² / n: the window's power gain (0.375 for the periodic Hann window). */
  powerGain: number;
  /** Equivalent noise bandwidth of one bin in Hz: sampleRateHz · Σw² / (Σw)². */
  enbwHz: number;
  /** One or two plain sentences for the noise view. */
  summary: string;
}

const EMPTY = new Float64Array(0);

/**
 * The amplitude spectrum of a held-still signal sampled at `sampleRateHz`. Non-finite samples are skipped (counted in
 * `skipped`); the rest are taken as evenly spaced at the given rate.
 */
export function noiseSpectrum(x: ArrayLike<number>, sampleRateHz: number, opts: SpectrumOptions = {}): NoiseSpectrum {
  const t = opts.t;
  const window = opts.noiseWindow ?? 9;
  // count the samples the FFT uses (the copy below walks the same way)
  let n = 0;
  let skipped = 0;
  let timeSkipped = 0;
  let last = NaN;
  for (let i = 0; i < x.length; i++) {
    const why = t ? timeSkip(t[i], last) : '';
    if (t && why === '') last = t[i];
    if (!Number.isFinite(x[i])) skipped++;
    else if (why === 'repeated' || why === 'outOfOrder') timeSkipped++;
    else n++;
  }
  const units = opts.units ? ` ${opts.units}` : '';
  const rateOk = Number.isFinite(sampleRateHz) && sampleRateHz > 0;
  if (n < MIN_SPECTRUM_SAMPLES || !rateOk) {
    return {
      ok: false,
      samples: n,
      skipped,
      timeSkipped,
      fftSize: 0,
      zeroPadded: false,
      sampleRateHz: rateOk ? sampleRateHz : NaN,
      binHz: NaN,
      frequencyHz: EMPTY,
      amplitude: EMPTY,
      peaks: [],
      mean: NaN,
      rms: NaN,
      peakToPeak: NaN,
      noiseFloor: noiseFloor(x, window),
      coherentGain: NaN,
      powerGain: NaN,
      enbwHz: NaN,
      summary: !rateOk
        ? 'No sample rate: the sample times are missing, so the spectrum has no frequency axis.'
        : `Not enough samples for a spectrum: ${n} of the ${MIN_SPECTRUM_SAMPLES} it needs. Hold still a little longer.`,
    };
  }

  const size = nextPow2(n);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let k = 0;
  let sum = 0;
  let maxAbs = 0;
  last = NaN;
  for (let i = 0; i < x.length; i++) {
    const why = t ? timeSkip(t[i], last) : '';
    if (t && why === '') last = t[i];
    if (!Number.isFinite(x[i]) || why === 'repeated' || why === 'outOfOrder') continue;
    re[k++] = x[i];
    sum += x[i];
    if (Math.abs(x[i]) > maxAbs) maxAbs = Math.abs(x[i]);
  }
  const mean = sum / n;
  // the fitter's floor over the same array; with samples left out for their times, over the samples the FFT uses
  const floor = timeSkipped ? noiseFloor(re.subarray(0, n), window) : noiseFloor(x, window);
  // float rounding: a constant reading (an encoder holding still) must read 0, not 1e-12
  const tol = 1e-10 * maxAbs;

  // detrend in place
  const mode = opts.detrend ?? 'mean';
  if (mode === 'linear') {
    // least squares a + b·(i − ī) over the sample index
    const ib = (n - 1) / 2;
    let sxy = 0;
    let sxx = 0;
    for (let i = 0; i < n; i++) {
      sxy += (i - ib) * (re[i] - mean);
      sxx += (i - ib) * (i - ib);
    }
    const b = sxx > 0 ? sxy / sxx : 0;
    for (let i = 0; i < n; i++) re[i] -= mean + b * (i - ib);
  } else if (mode === 'mean') {
    for (let i = 0; i < n; i++) re[i] -= mean;
  }
  if (mode !== 'none') for (let i = 0; i < n; i++) if (Math.abs(re[i]) <= tol) re[i] = 0;

  // RMS and peak to peak of what the FFT sees (before the window)
  let ss = 0;
  let lo = Infinity;
  let hi = -Infinity;
  const ref = mode === 'none' ? mean : 0;
  for (let i = 0; i < n; i++) {
    const d = re[i] - ref;
    if (Math.abs(d) > tol) ss += d * d;
    if (re[i] < lo) lo = re[i];
    if (re[i] > hi) hi = re[i];
  }
  const rms = Math.sqrt(ss / n);

  // window
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const w = hann(i, n);
    s1 += w;
    s2 += w * w;
    re[i] *= w;
  }

  fft(re, im);

  // single-sided amplitude into re[0..half] and the frequency axis into im[0..half]: the results reuse the FFT's arrays
  const half = size / 2;
  const binHz = sampleRateHz / size;
  for (let b = 0; b <= half; b++) {
    const mag = Math.hypot(re[b], im[b]);
    re[b] = ((b === 0 || b === half ? 1 : 2) * mag) / s1;
    im[b] = b * binHz;
  }
  const amplitude = re.subarray(0, half + 1);
  const frequencyHz = im.subarray(0, half + 1);
  const peaks = findPeaks(amplitude, binHz, opts.maxPeaks ?? 5, tol);

  const spectrum: NoiseSpectrum = {
    ok: true,
    samples: n,
    skipped,
    timeSkipped,
    fftSize: size,
    zeroPadded: size !== n,
    sampleRateHz,
    binHz,
    frequencyHz,
    amplitude,
    peaks,
    mean,
    rms,
    peakToPeak: hi - lo,
    noiseFloor: floor,
    coherentGain: s1 / n,
    powerGain: s2 / n,
    enbwHz: (sampleRateHz * s2) / (s1 * s1),
    summary: '',
  };
  spectrum.summary = spectrumSummary(spectrum, units, tol);
  return spectrum;
}

/** The `max` largest strict local maxima of a single-sided amplitude spectrum (DC and Nyquist left out) above `minAmp`
 *  (float rounding), largest first, each refined by a Gaussian fit over its bin and the two neighbors. */
function findPeaks(a: Float64Array, binHz: number, max: number, minAmp: number): SpectrumPeak[] {
  const out: SpectrumPeak[] = [];
  if (!(max > 0)) return out;
  for (let b = 1; b < a.length - 1; b++) {
    if (!(a[b] > a[b - 1] && a[b] >= a[b + 1] && a[b] > minAmp)) continue;
    if (out.length === max && a[b] <= out[max - 1].amplitude) continue;
    let p = 0;
    let amp = a[b];
    if (a[b - 1] > 0 && a[b + 1] > 0) {
      const l = Math.log(a[b - 1]);
      const c = Math.log(a[b]);
      const r = Math.log(a[b + 1]);
      const den = l - 2 * c + r;
      if (den < 0) {
        p = (0.5 * (l - r)) / den;
        if (p > 0.5) p = 0.5;
        else if (p < -0.5) p = -0.5;
        amp = Math.exp(c - 0.25 * (l - r) * p);
      }
    }
    const peak: SpectrumPeak = { frequencyHz: (b + p) * binHz, amplitude: amp, bin: b };
    let at = out.length;
    while (at > 0 && out[at - 1].amplitude < amp) at--;
    out.splice(at, 0, peak);
    if (out.length > max) out.pop();
  }
  return out;
}

/** An RMS estimated from the spectrum by Parseval's theorem (with the window's power gain): about `rms` for broadband
 *  noise, a cross-check that the spectrum accounts for the signal. NaN when the spectrum is not ok. */
export function spectralRms(s: NoiseSpectrum): number {
  if (!s.ok) return NaN;
  const a = s.amplitude;
  const half = s.fftSize / 2;
  // back from single-sided amplitude to |X_k|: |X_0| = A·Σw, |X_k| = A·Σw / 2 for 0 < k < half, |X_half| = A·Σw
  const s1 = s.coherentGain * s.samples;
  const s2 = s.powerGain * s.samples;
  let e = 0;
  for (let b = 0; b <= half; b++) {
    const edge = b === 0 || b === half;
    const mag = (edge ? 1 : 0.5) * a[b] * s1;
    e += (edge ? 1 : 2) * mag * mag;
  }
  // Σ|X_k|² = N·Σ(x·w)², and Σ(x·w)² ≈ rms²·Σw² for noise
  return Math.sqrt(e / (s.fftSize * s2));
}

// ---------------------------------------------------------------------------------------------------- loop jitter

export interface LoopJitter {
  /** False with fewer than two usable times; `summary` says so. */
  ok: boolean;
  /** Times kept (finite and increasing). */
  samples: number;
  /** Times skipped because they were not finite. */
  missing: number;
  /** Times skipped because they equaled the last time kept. */
  repeated: number;
  /** Times skipped because they were earlier than the last time kept. */
  outOfOrder: number;
  /** Seconds between kept times, sorted from shortest to longest. */
  sortedDtS: Float64Array;
  /** Median loop time in seconds. */
  medianDtS: number;
  /** 95th percentile loop time in seconds (nearest rank: at least 95% of the loops took this long or less). */
  p95DtS: number;
  /** Mean loop time in seconds. */
  meanDtS: number;
  /** Longest gap in seconds. */
  maxDtS: number;
  /** How many gaps are longer than twice the median. */
  longGaps: number;
  /** Hz: one over the median loop time (the rate the spectrum uses). */
  rateHz: number;
  /** One or two plain sentences for the noise view. */
  summary: string;
}

/** The nearest-rank percentile (0 < q <= 1) of an ascending array; NaN when empty. */
export function percentileSorted(sorted: ArrayLike<number>, q: number): number {
  const m = sorted.length;
  if (!m) return NaN;
  const rank = Math.min(m, Math.max(1, Math.ceil(q * m)));
  return sorted[rank - 1];
}

/** Why a sample time is skipped, given the last time kept (NaN before the first): 'missing' (not finite), 'repeated'
 *  (equal to it), 'outOfOrder' (earlier), or '' to keep it. One rule for the loop jitter and the spectrum. */
function timeSkip(ti: number, last: number): '' | 'missing' | 'repeated' | 'outOfOrder' {
  if (!Number.isFinite(ti)) return 'missing';
  if (ti === last) return 'repeated';
  if (ti < last) return 'outOfOrder';
  return '';
}

/** Loop jitter from sample times in seconds. */
export function loopJitter(t: ArrayLike<number>): LoopJitter {
  const dts = new Float64Array(Math.max(0, t.length - 1));
  let m = 0;
  let kept = 0;
  let missing = 0;
  let repeated = 0;
  let outOfOrder = 0;
  let last = NaN;
  let sum = 0;
  for (let i = 0; i < t.length; i++) {
    const ti = t[i];
    const why = timeSkip(ti, last);
    if (why === 'missing') missing++;
    else if (why === 'repeated') repeated++;
    else if (why === 'outOfOrder') outOfOrder++;
    if (why) continue;
    if (kept) {
      dts[m++] = ti - last;
      sum += ti - last;
    }
    last = ti;
    kept++;
  }
  const sortedDtS = dts.subarray(0, m).sort();
  const result: LoopJitter = {
    ok: m > 0,
    samples: kept,
    missing,
    repeated,
    outOfOrder,
    sortedDtS,
    medianDtS: NaN,
    p95DtS: NaN,
    meanDtS: NaN,
    maxDtS: NaN,
    longGaps: 0,
    rateHz: NaN,
    summary: '',
  };
  if (m > 0) {
    const med = m % 2 ? sortedDtS[(m - 1) / 2] : (sortedDtS[m / 2 - 1] + sortedDtS[m / 2]) / 2;
    let long = 0;
    const longDt = 2 * med * (1 + 1e-9); // a gap of exactly twice the median (up to float noise) is not over it
    for (let i = m - 1; i >= 0 && sortedDtS[i] > longDt; i--) long++;
    result.medianDtS = med;
    result.p95DtS = percentileSorted(sortedDtS, 0.95);
    result.meanDtS = sum / m;
    result.maxDtS = sortedDtS[m - 1];
    result.longGaps = long;
    result.rateHz = med > 0 ? 1 / med : NaN;
  }
  result.summary = jitterSummary(result);
  return result;
}

// ------------------------------------------------------------------------------------------------------- together

export interface NoiseAnalysis {
  jitter: LoopJitter;
  spectrum: NoiseSpectrum;
}

/** Loop jitter from the times and the spectrum of `x` at the measured rate (one over the median loop time), unless
 *  `sampleRateHz` is given. `t` and `x` are the same recording, sample by sample: a sample whose time the jitter skips
 *  as repeated or out of order is left out of the spectrum too. */
export function analyzeNoise(
  t: ArrayLike<number>,
  x: ArrayLike<number>,
  opts: SpectrumOptions & { sampleRateHz?: number } = {},
): NoiseAnalysis {
  const jitter = loopJitter(t);
  const spectrum = noiseSpectrum(x, opts.sampleRateHz ?? jitter.rateHz, { ...opts, t });
  return { jitter, spectrum };
}

// ------------------------------------------------------------------------------------------------------ summaries

/** Three significant digits, without float noise ("0.0123", "12.5", "1230"). */
export function sig3(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1000) return String(Math.round(v));
  return String(parseFloat(v.toPrecision(3)));
}

/** Milliseconds for a loop time in seconds: whole numbers from 10 ms, one decimal under it. */
export function msText(s: number): string {
  if (!Number.isFinite(s)) return '—';
  const ms = s * 1000;
  return `${ms >= 10 ? Math.round(ms) : parseFloat(ms.toFixed(1))} ms`;
}

function jitterSummary(j: LoopJitter): string {
  const skips: string[] = [];
  if (j.missing) skips.push(`${plural(j.missing, 'missing time')} skipped.`);
  if (j.repeated + j.outOfOrder) skips.push(`${plural(j.repeated + j.outOfOrder, 'repeated or out-of-order time')} skipped.`);
  if (!j.ok) return ['Not enough sample times to measure the loop time.', ...skips].join(' ');
  const parts = [
    `Loop time: median ${msText(j.medianDtS)}, 95% under ${msText(j.p95DtS)}, longest ${msText(j.maxDtS)}.`,
  ];
  if (j.longGaps) parts.push(`${plural(j.longGaps, 'gap')} over twice the median.`);
  return [...parts, ...skips].join(' ');
}

function spectrumSummary(s: NoiseSpectrum, units: string, tol: number): string {
  const f = s.noiseFloor;
  const floor = Number.isFinite(f) ? `, noise floor ${sig3(Math.abs(f) <= tol ? 0 : f)}${units}` : '';
  const top = s.peaks[0];
  const peak = top ? ` Largest peak: ${sig3(top.frequencyHz)} Hz at ${sig3(top.amplitude)}${units}.` : '';
  const padded = s.zeroPadded ? `, padded to ${s.fftSize}` : '';
  const skipped = s.skipped ? ` ${plural(s.skipped, 'missing sample')} skipped.` : '';
  return (
    `RMS noise ${sig3(s.rms)}${units}${floor}.${peak}` +
    ` ${s.samples} samples at ${sig3(s.sampleRateHz)} Hz${padded}.${skipped}`
  );
}
