import { log } from './run.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';
export const withTimeout = (p, ms, what) => {
  let timer;
  return Promise.race([p, new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(`timeout after ${ms} ms: ${what}`)), ms)))]).finally(() => clearTimeout(timer));
};

export async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = items[i++];
      const t = Date.now();
      await fn(k);
      log(`done ${k.label} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    }
  });
  await Promise.all(workers);
}
