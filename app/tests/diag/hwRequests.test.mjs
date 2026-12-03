// robot/hwRequests.ts: merging hardware monitor requests ('all' beats 'hubs', the highest rate wins, off when empty)
// and the command a robot with or without features.diag gets.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampMonitorHz, mergeMonitorRequests, monitorCmd, sameMonitor } from '../../src/robot/hwRequests.ts';

test('empty means off', () => {
  assert.equal(mergeMonitorRequests([]).enabled, false);
  assert.equal(mergeMonitorRequests([null, undefined]).enabled, false);
});

test("'all' beats 'hubs', and the highest rate wins", () => {
  assert.deepEqual(mergeMonitorRequests([{ scope: 'hubs', hz: 1 }]), { enabled: true, hz: 1, scope: 'hubs' });
  assert.deepEqual(mergeMonitorRequests([{ scope: 'hubs', hz: 1 }, { scope: 'all', hz: 5 }]), { enabled: true, hz: 5, scope: 'all' });
  assert.deepEqual(mergeMonitorRequests([{ scope: 'all', hz: 1 }, { scope: 'hubs', hz: 2 }]), { enabled: true, hz: 2, scope: 'all' });
  assert.deepEqual(mergeMonitorRequests([{ scope: 'hubs', hz: 1 }, null, { scope: 'hubs', hz: 2 }]), { enabled: true, hz: 2, scope: 'hubs' });
});

test('a robot without features.diag: hub-only requests are left out', () => {
  assert.equal(mergeMonitorRequests([{ scope: 'hubs', hz: 1 }], false).enabled, false);
  assert.deepEqual(mergeMonitorRequests([{ scope: 'hubs', hz: 2 }, { scope: 'all', hz: 10 }], false), { enabled: true, hz: 10, scope: 'all' });
});

test('rates are rounded and clamped to 1..20 Hz', () => {
  assert.equal(clampMonitorHz(0), 1);
  assert.equal(clampMonitorHz(50), 20);
  assert.equal(clampMonitorHz(4.6), 5);
  assert.equal(clampMonitorHz(NaN), 1);
  assert.equal(mergeMonitorRequests([{ scope: 'all', hz: 99 }]).hz, 20);
});

test('monitorCmd: scope only for a robot with features.diag', () => {
  assert.deepEqual(monitorCmd({ enabled: true, hz: 1, scope: 'hubs' }, true), { t: 'hwMonitor', enabled: true, hz: 1, scope: 'hubs' });
  assert.deepEqual(monitorCmd({ enabled: true, hz: 10, scope: 'all' }, false), { t: 'hwMonitor', enabled: true, hz: 10 });
  assert.deepEqual(monitorCmd(mergeMonitorRequests([]), true), { t: 'hwMonitor', enabled: false, scope: 'all' });
  assert.deepEqual(monitorCmd(mergeMonitorRequests([]), false), { t: 'hwMonitor', enabled: false });
});

test('sameMonitor: off equals off whatever the rate', () => {
  assert.ok(sameMonitor({ enabled: false, hz: 0, scope: 'all' }, { enabled: false, hz: 5, scope: 'hubs' }));
  assert.ok(sameMonitor({ enabled: true, hz: 1, scope: 'hubs' }, { enabled: true, hz: 1, scope: 'hubs' }));
  assert.ok(!sameMonitor({ enabled: true, hz: 1, scope: 'hubs' }, { enabled: true, hz: 1, scope: 'all' }));
  assert.ok(!sameMonitor({ enabled: true, hz: 1, scope: 'all' }, { enabled: true, hz: 2, scope: 'all' }));
  assert.ok(!sameMonitor(null, { enabled: false, hz: 0, scope: 'all' }));
  assert.ok(sameMonitor(null, null));
});
