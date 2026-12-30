// The UI audit's reload inside a step (scripts/ui-audit/reload.mjs): a load that timed out is tried once more, and the
// report always says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { reloadPage, RETRY_MS } from '../scripts/ui-audit/reload.mjs';

/** A page whose reloads end as `ends` says: null, or an error's text (its request then stays open). */
function fakePage(ends) {
  const page = new EventEmitter();
  page.timeouts = [];
  page.reload = async ({ timeout }) => {
    page.timeouts.push(timeout);
    const end = ends.shift();
    const q = { url: () => 'http://127.0.0.1/src/slow.ts' };
    page.emit('request', q);
    if (end) throw new Error(end);
    page.emit('requestfinished', q);
  };
  return page;
}
const TIMEOUT = 'Navigation timeout of 15000 ms exceeded';
async function run(...ends) {
  const page = fakePage(ends);
  const told = [];
  const error = await reloadPage(page, 'Dashboard', (t) => told.push(t)).then(() => null, (e) => e.message);
  assert.equal(page.listenerCount('request') + page.listenerCount('requestfinished') + page.listenerCount('requestfailed'), 0);
  return { told, error, timeouts: page.timeouts };
}

test('a load that works is not reported', async () => {
  assert.deepEqual(await run(null), { told: [], error: null, timeouts: [undefined] });
});

test('a slow load is tried once more, and the note names what it waited for', async () => {
  const r = await run(TIMEOUT, null);
  assert.equal(r.error, null);
  assert.deepEqual(r.timeouts, [undefined, RETRY_MS]);
  assert.equal(r.told.length, 1);
  assert.match(r.told[0], /^Dashboard: the app did not load in .*slow\.ts.*second try/);
});

test('a page that hangs is an error, and so is any other failure, at once', async () => {
  const hang = await run(TIMEOUT, TIMEOUT);
  assert.match(hang.error, /did not load, twice .*slow\.ts/);
  assert.deepEqual(hang.told, []);
  const other = await run('net::ERR_CONNECTION_REFUSED');
  assert.equal(other.error, 'net::ERR_CONNECTION_REFUSED');
  assert.equal(other.timeouts.length, 1);
});
