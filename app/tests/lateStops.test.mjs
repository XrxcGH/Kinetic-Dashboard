// Which values stop something (robot/silentGate.ts stops): the robot has the same rule and the same cases
// (robot/test/com/kinetic/core/TestDispatchTest.java aLateZeroStopsASpeedOrAPowerAndNothingElse).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stops } from '../src/robot/silentGate.ts';

test('a 0 stops a speed or a power and nothing else', () => {
  const java = fs.readFileSync(new URL('../../robot/test/com/kinetic/core/TestDispatchTest.java', import.meta.url), 'utf8');
  // {"A/x", Json.obj("units", "ticks/s"), true}
  const obj = (s) => JSON.parse(`{${s.replace(/Json\.obj\(((?:"[^"]*"(?:, )?)*)\)/g, (_, a) => `{${pairs(a)}}`).replace(/^(.*)$/, (_, a) => pairs(a))}}`);
  const pairs = (s) => s.replace(/("[^"]*"), ("[^"]*"|\{[^}]*\})/g, '$1: $2');
  const cases = [...java.matchAll(/^ {16}\{"([^"]+)", (null|Json\.obj\((.*)\)), (true|false)\}/gm)];
  assert.ok(cases.length >= 32, `${cases.length} cases`);
  for (const [, name, meta, args, want] of cases) {
    assert.equal(stops(0, name, meta === 'null' ? undefined : obj(args)), want === 'true', `${name} ${meta}`);
  }
  for (const v of [1, -1, '0', null, true, [0]]) assert.equal(stops(v, 'Shooter/TargetTps'), false, String(v));
  assert.equal(stops(false, 'Arm/go'), true);
});

test('the robot says the same hint and has the same words', () => {
  const core = (f) => fs.readFileSync(new URL(`../../robot/src/com/kinetic/core/${f}`, import.meta.url), 'utf8');
  const gate = fs.readFileSync(new URL('../src/robot/silentGate.ts', import.meta.url), 'utf8');
  assert.ok(core('OpModeTracker.java').includes(/STOP_HINT = '([^']+)'/.exec(gate)[1]));
  const java = core('StopOrder.java').replace(/"\s*\+ "/g, '');
  for (const name of ['NO_STOP', 'TO_POSITION']) {
    const list = new RegExp(`const ${name} =\\s*/\\(\\^\\| \\)\\((.+?)\\)\\(`).exec(gate)[1];
    assert.ok(java.includes(`(.* )?(${list})( .*)?`), name);
  }
  for (const s of ['power|rpm|rps|tps|', '(s|sec|second|min|minute)', 'rpm|rps|tps|velocity|speed|power']) {
    assert.ok(java.includes(s), s);
    assert.ok(gate.includes(s), s);
  }
});