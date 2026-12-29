// A camera without a target sends zeros (Limelight/tx 0, ty 0, tag distance 0).  The readout must not show them: a big
// "+0.0°" with the marker in the green zone looks perfectly aimed.  The real component in a DOM with a fake robot socket.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HELLO, setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('notarget', [`export { LimelightReadout, LIMELIGHT_DEFAULTS } from './src/widgets/special/LimelightWidget.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms) => M.act(async () => new Promise((r) => setTimeout(r, ms)));
const LEAVES = ['valid', 'tv', 'tx', 'ty', 'ta', 'rangeIn', 'fps'];

async function readout(values, size = {}) {
  const topics = LEAVES.filter((l) => l in values).map((l) => ({ name: `Limelight/${l}`, type: typeof values[l] === 'boolean' ? 'boolean' : 'double', writable: false }));
  const v = Object.fromEntries(Object.entries(values).map(([k, x]) => [`Limelight/${k}`, x]));
  await M.act(async () => {
    M.useRobot.setState({ values: {} });
    const sock = D.connect();
    sock.deliver(HELLO);
    sock.deliver({ t: 'topics', topics });
    sock.deliver({ t: 'values', ts: 1000, v });
  });
  await wait(60);
  const p = await D.mount(M.createElement(M.LimelightReadout, { config: M.LIMELIGHT_DEFAULTS, ...size }));
  await wait(60);
  const out = { text: p.host.textContent, marker: !!p.host.querySelector('.marker'), meter: p.host.querySelector('[role=meter]')?.getAttribute('aria-valuetext') };
  await p.unmount();
  return out;
}

const ZEROS = { tx: 0, ty: 0, ta: 0, rangeIn: 0, fps: 42 };

for (const none of [false, 0]) {
  test(`no target (valid ${none}): dashes instead of zeros, and no marker, on a page and in a small card`, async () => {
    for (const size of [{}, { width: 420, height: 160 }, { width: 240, height: 150 }]) {
      const r = await readout({ valid: none, ...ZEROS }, size);
      assert.match(r.text, /No target/);
      assert.doesNotMatch(r.text, /[+−]?0\.0/, 'no zero reads as a measurement');
      assert.doesNotMatch(r.text, /—(°|%| ?in)/, 'no unit after a dash');
      assert.equal(r.marker, false);
      assert.equal(r.meter, 'No target');
    }
  });
}

test('the Limelight\'s own tv is read as valid', async () => {
  const none = await readout({ tv: 0, ...ZEROS });
  assert.match(none.text, /No target/);
  assert.equal(none.marker, false);
  const seen = await readout({ tv: 1, ...ZEROS, tx: 0.2 });
  assert.match(seen.text, /Target/);
  assert.match(seen.text, /\+0\.2°/);
});

test('no valid topic: zeros show as dashes with what to send; real angles still show', async () => {
  const r = await readout(ZEROS);
  assert.match(r.text, /No data/);
  assert.match(r.text, /Send Limelight\/valid to see whether there is a target\./);
  assert.doesNotMatch(r.text, /[+−]?0\.0/);
  assert.equal(r.marker, false);
  const real = await readout({ ...ZEROS, tx: 3.2, ty: 0 });
  assert.match(real.text, /\+3\.2°/);
  assert.doesNotMatch(real.text, /Send Limelight/);
});

test('a target dead ahead still reads +0.0° with the marker', async () => {
  const r = await readout({ valid: true, ...ZEROS, ta: 1.2, rangeIn: 40 });
  assert.match(r.text, /\+0\.0°/);
  assert.match(r.text, /Aimed/);
  assert.match(r.text, /40\.0in/);
  assert.equal(r.marker, true);
});

test('the camera picture draws no target marker for valid false or 0', () => {
  const src = readFileSync(new URL('../src/widgets/special/useCameraOverlay.ts', import.meta.url), 'utf8');
  assert.match(src, /vals\[target\.valid\] !== false && vals\[target\.valid\] !== 0 \?/);
});

test('a tx that rounds to zero has no minus sign (P-20)', async () => {
  const r = await readout({ tv: 1, ...ZEROS, tx: -0.04 });
  assert.match(r.text, /\+0\.0°/);
  assert.doesNotMatch(r.text, /−0\.0/);
});
