// The INIT and START tooltips every OpMode control shares, and the seconds the Match timer counts from
// (src/robot/opMode.ts; 1.9.13 plan, lane 1).  Fixtures are generic.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchTimerTotal, opModeButtonTitles } from '../src/robot/opMode.ts';

const base = { connected: true, competition: false, controlOn: true, state: 'STOPPED', selected: 'Drive', inInit: null };
const titles = (over = {}) => opModeButtonTitles({ ...base, ...over });

test('INIT and START say what they do when they are on', () => {
  assert.equal(titles().init, 'Initialize Drive');
  assert.equal(titles().start, 'Press INIT first');
  assert.equal(titles({ state: 'INIT', inInit: 'Drive' }).start, 'Start Drive');
  assert.equal(titles({ state: 'INIT', inInit: 'Drive' }).init, 'Initialize Drive', 'INIT again is allowed');
});

test('INIT and START say why they are off, the reason nearest the user first', () => {
  const both = (over, text) => assert.deepEqual(titles(over), { init: text, start: text });
  both({ connected: false }, 'Connect to the robot first');
  both({ connected: false, competition: true, state: 'RUNNING' }, 'Competition mode is on');
  both({ notResponding: true, state: 'INIT', inInit: 'Drive' }, 'The robot is not responding');
  both({ connected: false, notResponding: true }, 'Connect to the robot first');
  both({ controlOn: false }, 'OpMode control is turned off on this robot');
  both({ state: 'RUNNING', inInit: 'Drive' }, 'Already running: press STOP first');
  both({ selected: null }, 'Choose an OpMode first');
  // a robot that does not say (an older library) counts as on
  assert.equal(titles({ controlOn: undefined }).init, 'Initialize Drive');
});

test('another OpMode in INIT never reads as this one ready to start; the dashboard card locks INIT', () => {
  assert.equal(titles({ state: 'INIT', inInit: null }).start, 'Press INIT first');
  assert.equal(titles({ state: 'INIT', inInit: 'Drive', initOnce: true }).init, 'Already initialized: press START or STOP');
  assert.equal(titles({ initOnce: true }).init, 'Initialize Drive');
});

test('the match timer counts from the running period, then the card period, then nothing', () => {
  const s = { auto: 30, teleop: 120 };
  assert.equal(matchTimerTotal('auto', undefined, s), 30);
  assert.equal(matchTimerTotal('teleop', 'auto', s), 120, 'what runs wins over the card');
  assert.equal(matchTimerTotal(null, 'auto', s), 30);
  assert.equal(matchTimerTotal(null, 'teleop', s), 120);
  assert.equal(matchTimerTotal(null, undefined, s), null, 'idle shows 0:00, not a period nobody chose');
  assert.equal(matchTimerTotal(null, 'other', s), null, 'a saved value this version does not know');
  assert.equal(matchTimerTotal('auto', undefined, { auto: -5, teleop: 1 }), 0);
});
