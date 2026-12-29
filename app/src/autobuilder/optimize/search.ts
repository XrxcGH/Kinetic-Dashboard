// The search: MA-ES, an evolution strategy that learns which free numbers belong together (Beyer and Sendhoff, 2017,
// "Simplify Your Covariance Matrix Adaptation Evolution Strategy").  It needs no derivatives, which a route time with
// corners, no-go areas, and samples does not have.  Seeded: the same input gives the same result.
import type { Var } from './params.ts';

export type Rng = () => number;

/** Uniform numbers in [0, 1) from a seed (mulberry32). */
export function seeded(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const gauss = (rng: Rng): number => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

export interface SearchOptions {
  /** First step, in the variables' own steps. */
  sigma: number;
  maxEvals: number;
  /** Tries per generation, as a multiple of the usual number: more look further around, fewer go ahead faster. */
  crowd?: number;
  /** Ends when the last generations differ by less than this (s). */
  tol: number;
}

/**
 * Improves `from`.  `cost` is told numbers within their limits.  Yields after every generation, so the caller can stop or
 * let messages in; the caller keeps the best it saw.  Returns the point the search settled on.
 */
export function* evolve(vars: Var[], from: number[], cost: (x: Float64Array) => number, rng: Rng, o: SearchOptions): Generator<void, number[]> {
  const n = vars.length;
  if (!n) return [];
  const lambda = Math.round((4 + 3 * Math.log(n)) * (o.crowd ?? 1));
  const mu = Math.floor(lambda / 2);
  const w = Array.from({ length: mu }, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1));
  const sum = w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < mu; i++) w[i] /= sum;
  const muEff = 1 / w.reduce((a, b) => a + b * b, 0);
  const cs = (muEff + 2) / (n + muEff + 5);
  const c1 = 2 / ((n + 1.3) ** 2 + muEff);
  const cw = Math.min(1 - c1, (2 * (muEff - 2 + 1 / muEff)) / ((n + 2) ** 2 + muEff));
  const damp = 1 + 2 * Math.max(0, Math.sqrt((muEff - 1) / (n + 1)) - 1) + cs;
  const chi = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

  let sigma = o.sigma;
  const mean = Float64Array.from(from, (v, i) => v / vars[i].step);
  const M = Array.from({ length: n }, (_, i) => Float64Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  const path = new Float64Array(n);
  const x = new Float64Array(n);
  const recent: number[] = [];
  const window = 10 + Math.ceil((20 * n) / lambda);

  for (let evals = 0; evals + lambda <= o.maxEvals; ) {
    const pop: { z: Float64Array; d: Float64Array; f: number }[] = [];
    for (let k = 0; k < lambda; k++) {
      const z = Float64Array.from({ length: n }, () => gauss(rng));
      const d = new Float64Array(n);
      let out = 0;
      for (let i = 0; i < n; i++) {
        let s = 0;
        const row = M[i];
        for (let j = 0; j < n; j++) s += row[j] * z[j];
        d[i] = s;
        const v = (mean[i] + sigma * s) * vars[i].step;
        x[i] = Math.min(vars[i].hi, Math.max(vars[i].lo, v));
        out += ((v - x[i]) / vars[i].step) ** 2;
      }
      // a little for each step outside the limits, so that the search comes back in
      pop.push({ z, d, f: cost(x) + 0.01 * out });
      evals++;
    }
    pop.sort((a, b) => a.f - b.f);
    const zMean = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let step = 0;
      for (let k = 0; k < mu; k++) {
        zMean[i] += w[k] * pop[k].z[i];
        step += w[k] * pop[k].d[i];
      }
      mean[i] += sigma * step;
    }
    let len = 0;
    for (let i = 0; i < n; i++) {
      path[i] = (1 - cs) * path[i] + Math.sqrt(cs * (2 - cs) * muEff) * zMean[i];
      len += path[i] * path[i];
    }
    // M = M (I + c1/2 (p p' - I) + cw/2 (sum w z z' - I))
    for (const row of M) {
      let rp = 0;
      for (let j = 0; j < n; j++) rp += row[j] * path[j];
      const rz = pop.slice(0, mu).map(({ z }) => {
        let s = 0;
        for (let j = 0; j < n; j++) s += row[j] * z[j];
        return s;
      });
      for (let j = 0; j < n; j++) {
        let v = row[j] * (1 - c1 / 2 - cw / 2) + (c1 / 2) * rp * path[j];
        for (let k = 0; k < mu; k++) v += (cw / 2) * w[k] * rz[k] * pop[k].z[j];
        row[j] = v;
      }
    }
    sigma *= Math.exp(Math.min(1, (cs / damp) * (Math.sqrt(len) / chi - 1)));
    recent.push(pop[0].f);
    if (recent.length > window) recent.shift();
    yield;
    if (!Number.isFinite(sigma) || sigma < 1e-5) break;
    if (recent.length === window && Math.max(...recent) - Math.min(...recent) < o.tol) break;
  }
  return Array.from(mean, (v, i) => Math.min(vars[i].hi, Math.max(vars[i].lo, v * vars[i].step)));
}