// Contract checks for the diagnostics (item 6b T0) and tuning-test (item 7 S0) additions to shared/protocol.ts: the
// fixed topic names and helpers, the heartbeat timing, and the new HTTP endpoints.  Types are checked by tsc; this file
// pins the runtime values other items build on.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_TESTER_OPMODE,
  DIAG_TOPICS,
  DRIVE_TUNING_OPMODE,
  HTTP_ENDPOINTS,
  TEST_HEARTBEAT_MS,
  TEST_HEARTBEAT_TIMEOUT_MS,
  hubTopic,
  testerTopic,
} from '../shared/protocol.ts';

test('DIAG_TOPICS: the fixed names the robot library publishes', () => {
  assert.deepEqual(DIAG_TOPICS, {
    hubWarnings: 'Robot/HubWarnings',
    loopMs: 'Robot/LoopMs',
    loopMsP95: 'Robot/LoopMsP95',
    loopMsMax: 'Robot/LoopMsMax',
    loopHz: 'Robot/LoopHz',
    monitorMs: 'Kinetic/MonitorMs',
    heapUsedMB: 'Robot/HeapUsedMB',
    heapMaxMB: 'Robot/HeapMaxMB',
    testerFault: 'Tester/Fault',
    testerMinV: 'Tester/MinV',
  });
});

test('hubTopic and testerTopic build HW/<hub>/<prop> and Tester/<motor>/<prop>', () => {
  assert.equal(hubTopic('Control Hub', 'inputV'), 'HW/Control Hub/inputV');
  assert.equal(hubTopic('Expansion Hub 2', 'minInputV'), 'HW/Expansion Hub 2/minInputV');
  assert.equal(testerTopic('lift', 'peakA'), 'Tester/lift/peakA');
  assert.equal(testerTopic('intake', 'meanA'), 'Tester/intake/meanA');
});

test('test heartbeat: at least two heartbeats fit in the timeout', () => {
  assert.equal(TEST_HEARTBEAT_MS, 100);
  assert.equal(TEST_HEARTBEAT_TIMEOUT_MS, 250);
  assert.ok(TEST_HEARTBEAT_TIMEOUT_MS >= 2 * TEST_HEARTBEAT_MS);
});

test('built-in OpMode names are distinct', () => {
  assert.equal(DRIVE_TUNING_OPMODE, 'Kinetic Drive Tuning');
  assert.notEqual(DRIVE_TUNING_OPMODE, DEVICE_TESTER_OPMODE);
});

test('log endpoints: the full log and the file list sit under /api/logs/; logFile is a prefix', () => {
  assert.equal(HTTP_ENDPOINTS.robotLog, '/api/logs/robot');
  assert.equal(HTTP_ENDPOINTS.robotLogFull, '/api/logs/robot/full');
  assert.equal(HTTP_ENDPOINTS.logsList, '/api/logs/list');
  assert.equal(HTTP_ENDPOINTS.logFile, '/api/logs/file/');
  assert.equal(HTTP_ENDPOINTS.logFile + encodeURIComponent('robotControllerLog.txt'), '/api/logs/file/robotControllerLog.txt');
});
