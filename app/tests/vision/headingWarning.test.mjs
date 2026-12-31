// The MegaTag and Limelight cards warn while the Limelight accepts no robot heading, and stop when it does or the OpMode ends.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from '../solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('headingwarning', [`export { default as MegaTagCard } from './src/pages/vision/MegaTagCard.tsx';`, `export { default as LimelightCard } from './src/pages/vision/LimelightCard.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

test('the heading warning comes and goes with the age, and with the OpMode', async () => {
  const topic = (name, type, meta) => ({ name, type, kind: type === 'pose' ? 'pose' : 'value', writable: false, meta });
  let sock;
  let ts = 1000;
  const send = async (age, notTaken) => {
    ts += 300;
    await M.act(async () => {
      sock.deliver({ t: 'values', ts, v: { 'Limelight/headingAgeMs': age, ...(notTaken === undefined ? {} : { 'Limelight/headingNotTaken': notTaken }), 'Limelight/status': 'OK', 'Field/Limelight': [1, 2, 0], 'Field/Limelight MT1': [1, 2, 0] } });
      await new Promise((r) => setTimeout(r, 300));
    });
  };
  await M.act(async () => {
    sock = D.connect();
    sock.deliver(HELLO);
    sock.deliver({
      t: 'topics',
      topics: [
        topic('Limelight/headingAgeMs', 'double', { group: 'Limelight' }),
        topic('Limelight/headingNotTaken', 'boolean', { group: 'Limelight' }),
        topic('Limelight/status', 'string', { group: 'Limelight' }),
        topic('Field/Limelight', 'pose', { role: 'visionPose', group: 'Limelight', frame: 'ftc' }),
        topic('Field/Limelight MT1', 'pose', { role: 'visionPoseAlt', group: 'Limelight', frame: 'ftc' }),
      ],
    });
    sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 1000 });
  });
  // The Limelight card's own requests get no answer here, as from a camera that hangs.
  const page = await D.mount(M.createElement('div', null, M.createElement('section', { id: 'mt' }, M.createElement(M.MegaTagCard)), M.createElement('section', { id: 'll' }, M.createElement(M.LimelightCard))));
  const both = (check, why) => ['#mt', '#ll'].forEach((id) => check(page.host.querySelector(id).textContent, WARNING, `${id} ${why}`));
  const WARNING = /The Limelight does not accept the robot heading/;
  await send(40);
  assert.match(page.host.textContent, /MegaTag 1/, 'the card shows its poses');
  both(assert.doesNotMatch, 'fresh');
  await send(900);
  both(assert.match, 'old');
  await send(30);
  both(assert.doesNotMatch, 'fresh');
  await send(900);
  both(assert.match, 'old');
  // A library that says it: a camera that answers slowly but accepts every heading passes the limit, too.
  await send(900, false);
  both(assert.doesNotMatch, 'slow, and accepted');
  await send(900, true);
  both(assert.match, 'not accepted');
  await M.act(async () => {
    sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts });
    await new Promise((r) => setTimeout(r, 200));
  });
  both(assert.doesNotMatch, 'no OpMode sends a heading now');
  await page.unmount();
});