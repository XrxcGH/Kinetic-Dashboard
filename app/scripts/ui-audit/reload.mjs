// Reloads the app inside a step.  A computer that draws the pages on its CPU can need longer than the usual 15 seconds
// for one load, so a load that timed out is tried once more, with more time.  Both outcomes are told: a second try that
// works is a note in the report (with what the first one still waited for), and a second one that times out is an error.
export const RETRY_MS = 30000;

/** `tell(text)` gets the note. */
export async function reloadPage(page, where, tell) {
  const open = new Set();
  const asked = (q) => open.add(q);
  const ended = (q) => open.delete(q);
  page.on('request', asked);
  page.on('requestfinished', ended);
  page.on('requestfailed', ended);
  const load = async (options) => {
    open.clear();
    const t = Date.now();
    const error = await page.reload({ waitUntil: 'load', ...options }).then(() => null, (e) => e);
    if (error && !/timeout/i.test(error.message)) throw error;
    const names = [...open].map((q) => q.url().slice(0, 100));
    const waiting = names.length ? `${names.length} requests were open: ${names.slice(0, 3).join(', ')}` : 'no request was open';
    return { error, seconds: ((Date.now() - t) / 1000).toFixed(1), waiting };
  };
  try {
    const first = await load();
    if (!first.error) return;
    const second = await load({ timeout: RETRY_MS });
    if (second.error) throw new Error(`The app did not load, twice (${first.seconds} s and ${second.seconds} s; ${second.waiting})`);
    tell(`${where}: the app did not load in ${first.seconds} s (${first.waiting}). The second try took ${second.seconds} s.`);
  } finally {
    page.off('request', asked);
    page.off('requestfinished', ended);
    page.off('requestfailed', ended);
  }
}
