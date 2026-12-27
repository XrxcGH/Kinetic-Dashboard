// Unit tests for src/robot/portProbe.ts: the ports the app tries (fallback once, and only in
// automatic mode), the remembered port per address, reading a typed address, the Kinetic hello check, the words for
// why the robot is on its port, and the server settings checks (word for word the robot's ServerConfigTest table).
// Plus source checks that the store, the shell, and Settings use them, and that competition mode never connects.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HELLO_WAIT_MS,
  isKineticHello,
  addressProblem,
  parseAddress,
  portCandidates,
  portFieldValue,
  portReasonText,
  portsText,
  rememberedPort,
  rememberPort,
  reservedBy,
  ROBOT_PORTS_KEY,
  ROBOT_PORTS_MAX,
  SERVER_PORT_SAVED,
  serverConfigOrDefaults,
  serverConfigProblem,
  typedAddress,
  validateServerConfig,
} from '../src/robot/portProbe.ts';
import { DEFAULT_PORT, FALLBACK_PORT, COEXIST_IDS } from '../shared/protocol.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('the wire constants: default 5810, fallback 5812, and the coexist ids', () => {
  assert.equal(DEFAULT_PORT, 5810);
  assert.equal(FALLBACK_PORT, 5812);
  assert.deepEqual([...COEXIST_IDS], [
    'ftcDashboard', 'ftcDashboardLimelight', 'panels', 'panelsLimelight', 'nextFtc', 'nextFtcCore', 'ivy', 'nextControl',
    'nextFtcV2OpMode', 'ftclib', 'solverslib', 'pedroAutoTune',
  ]);
  // the same ids, in the same order, as the robot's KineticCoexist probe table
  const java = read('../../robot/src/com/kinetic/adapt/KineticCoexist.java');
  const javaIds = [...java.matchAll(/public static final String \w+ = "(\w+)";/g)].map((m) => m[1]);
  assert.deepEqual(javaIds, [...COEXIST_IDS]);
  assert.equal(HELLO_WAIT_MS, 3000);
});

test('automatic mode tries the default port, then the fallback, each once', () => {
  assert.deepEqual(portCandidates(null, undefined, 5810, 5812), [5810, 5812]);
  assert.deepEqual(portCandidates(null, 5810, 5810, 5812), [5810, 5812]);
});

test('the port that worked last time for the address is tried first', () => {
  assert.deepEqual(portCandidates(null, 5812, 5810, 5812), [5812, 5810]);
  // a remembered port that is neither of the two (a typed one) does not change the automatic order
  assert.deepEqual(portCandidates(null, 5900, 5810, 5812), [5810, 5812]);
});

test('a typed port is the only one tried (no fallback)', () => {
  assert.deepEqual(portCandidates(5810, undefined, 5810, 5812), [5810]);
  assert.deepEqual(portCandidates(5812, 5810, 5810, 5812), [5812]);
  assert.deepEqual(portCandidates(5900, 5812, 5810, 5812), [5900]);
  // equal default and fallback: one port
  assert.deepEqual(portCandidates(null, undefined, 5810, 5810), [5810]);
});

test('remembered ports: per address, case and spaces ignored, newest kept, bad entries dropped', () => {
  let m = rememberPort({}, 'Localhost ', 5812);
  assert.deepEqual(m, { localhost: 5812 });
  assert.equal(rememberedPort(m, 'localhost'), 5812);
  assert.equal(rememberedPort(m, 'LOCALHOST'), 5812);
  assert.equal(rememberedPort(m, '192.168.43.1'), undefined);
  m = rememberPort(m, '192.168.43.1', 5810);
  m = rememberPort(m, 'localhost', 5810);
  assert.deepEqual(Object.keys(m), ['192.168.43.1', 'localhost']);
  assert.equal(rememberedPort(m, 'localhost'), 5810);
  // junk storage
  for (const junk of [null, undefined, 'x', 5, [1, 2], { a: 'x', b: -1, c: 70000 }]) {
    assert.equal(rememberedPort(junk, 'a'), undefined);
    assert.deepEqual(rememberPort(junk, 'h', 5812), { h: 5812 });
  }
  // at most ROBOT_PORTS_MAX addresses, the oldest go first
  let big = {};
  for (let i = 0; i < ROBOT_PORTS_MAX + 5; i++) big = rememberPort(big, `10.0.0.${i}`, 5812);
  assert.equal(Object.keys(big).length, ROBOT_PORTS_MAX);
  assert.equal(rememberedPort(big, '10.0.0.0'), undefined);
  assert.equal(rememberedPort(big, `10.0.0.${ROBOT_PORTS_MAX + 4}`), 5812);
  assert.equal(ROBOT_PORTS_KEY, 'kinetic.robotPorts');
});

test('parseAddress: IPv4, host:port, host only, junk ports, and IPv6', () => {
  assert.deepEqual(parseAddress('192.168.43.1', 5810), { host: '192.168.43.1', port: null });
  assert.deepEqual(parseAddress('  192.168.43.1:5812 ', 5810), { host: '192.168.43.1', port: 5812 });
  assert.deepEqual(parseAddress('localhost:5812', 5810), { host: 'localhost', port: 5812 });
  assert.deepEqual(parseAddress('localhost', 5810), { host: 'localhost', port: null });
  assert.deepEqual(parseAddress('robot.local:', 5810), { host: 'robot.local', port: null });
  // a port that is not a whole number from 1 to 65535 gives the default, as the connection bar always did
  assert.deepEqual(parseAddress('localhost:abc', 5810), { host: 'localhost', port: 5810 });
  assert.deepEqual(parseAddress('localhost:0', 5810), { host: 'localhost', port: 5810 });
  assert.deepEqual(parseAddress('localhost:99999', 5810), { host: 'localhost', port: 5810 });
  assert.deepEqual(parseAddress('[::1]:5812', 5810), { host: '[::1]', port: 5812 });
  assert.deepEqual(parseAddress('[::1]', 5810), { host: '[::1]', port: null });
  assert.deepEqual(parseAddress('fe80::1', 5810), { host: 'fe80::1', port: null });
  assert.deepEqual(parseAddress('', 5810), { host: '', port: null });
});

test('parseAddress: a pasted web address gives its host and port', () => {
  assert.deepEqual(parseAddress('http://192.168.43.1', 5810), { host: '192.168.43.1', port: null });
  assert.deepEqual(parseAddress('ws://192.168.43.1:5812/ws', 5810), { host: '192.168.43.1', port: 5812 });
  assert.deepEqual(parseAddress('https://robot.local/', 5810), { host: 'robot.local', port: null });
});

test('addressProblem: IP addresses, host names, and a port pass; anything else gets a message', () => {
  for (const ok of ['', '192.168.43.1', ' 192.168.43.1:5812 ', 'localhost', 'localhost:', 'robot.local', 'robot.local.', 'my-robot_2:5810', '10.0.0.5.example.org', '[::1]:5812', 'fe80::1', 'http://192.168.43.1:5810/ws'])
    assert.equal(addressProblem(ok), null, ok);
  for (const bad of ['my robot', '192.168.43.l', '192.168.4localhost3.1', '192.168.43.1localhost', 'localhost192.168.43.1', '192.168.43', '192.168.43.256', '5', 'robot..local', '-robot', 'a:b:c', '[::1', 'http://', 'http//192.168.43.1', 'https:/192.168.43.1', '192.168.43.1,'])
    assert.match(addressProblem(bad) ?? '', /is not a robot address\. Type an IP address/, bad);
  for (const bad of ['localhost:abc', 'localhost:0', '192.168.43.1:99999', '[::1]:x']) assert.equal(addressProblem(bad), 'The port must be a number from 1 to 65535.', bad);
});

test('typedAddress: the host alone in automatic mode, host:port for a typed port', () => {
  assert.equal(typedAddress('localhost', 5812, true), 'localhost');
  assert.equal(typedAddress('localhost', 5810, false), 'localhost:5810');
  assert.equal(typedAddress('10.0.0.2', 5900, false), '10.0.0.2:5900');
});

test("isKineticHello: Kinetic's hello only", () => {
  assert.equal(isKineticHello({ t: 'hello', protocol: 1, server: 'kinetic-robot/1.4.0' }), true);
  // another server's message, or junk
  assert.equal(isKineticHello({ t: 'hello', server: 'nextftc/2.0' }), false);
  assert.equal(isKineticHello({ t: 'values', server: 'kinetic-robot/1.4.0' }), false);
  assert.equal(isKineticHello({ type: 'telemetry', data: {} }), false);
  assert.equal(isKineticHello({ t: 'hello' }), false);
  assert.equal(isKineticHello('hello'), false);
  assert.equal(isKineticHello(null), false);
  assert.equal(isKineticHello(undefined), false);
  assert.equal(isKineticHello([]), false);
});

test('portsText names one port or both', () => {
  assert.equal(portsText([5810]), 'port 5810');
  assert.equal(portsText([5810, 5812]), 'ports 5810 and 5812');
  assert.equal(portsText([5812, 5810]), 'ports 5812 and 5810');
  assert.equal(portsText([1, 2, 3]), 'ports 1, 2, and 3');
});

test('portReasonText: the words for each reason', () => {
  assert.deepEqual(portReasonText({ port: 5812, reason: 'fallback-nextftc' }, 5810), {
    short: '5812 (NextFTC uses 5810)',
    tip: "5810 is used by NextFTC's telemetry server, so Kinetic moved to 5812.",
  });
  assert.deepEqual(portReasonText({ port: 5812, reason: 'fallback-busy' }, 5810), {
    short: '5812 (5810 in use)',
    tip: 'Another program was using 5810 when the robot app started, so Kinetic moved to 5812.',
  });
  // the configured port, when the robot's settings name another one
  assert.deepEqual(
    portReasonText({ port: 5812, reason: 'fallback-busy', config: { port: 5900, fallbackPort: 5812, nextFtc: 'yield' } }, 5810).short,
    '5812 (5900 in use)',
  );
  // the NextFTC "yield" order tries the fallback first: a busy 5812 leaves the robot on its port, 5810
  assert.equal(
    portReasonText({ port: 5810, reason: 'fallback-busy', config: { port: 5810, fallbackPort: 5812, nextFtc: 'yield' } }, 5810).short,
    '5810 (5812 in use)',
  );
  // no settings reported and the robot on 5810: no port is named twice
  assert.equal(portReasonText({ port: 5810, reason: 'fallback-busy' }, 5810).short, '5810 (first port in use)');
  assert.deepEqual(portReasonText({ port: 5900, reason: 'configured' }, 5810), {
    short: '5900 (set on the robot)',
    tip: 'Set in the robot’s server settings.',
  });
  // nothing to say: the default port as configured, or a robot that does not report it
  assert.equal(portReasonText({ port: 5810, reason: 'configured' }, 5810), null);
  assert.equal(portReasonText(undefined, 5810), null);
  assert.equal(portReasonText(null, 5810), null);
});

test('serverConfigOrDefaults: the robot settings, else 5810, 5812, and yield', () => {
  assert.deepEqual(serverConfigOrDefaults(undefined, 5810, 5812), { port: 5810, fallbackPort: 5812, nextFtc: 'yield' });
  assert.deepEqual(serverConfigOrDefaults({ port: 5812, reason: 'fallback-busy' }, 5810, 5812), { port: 5810, fallbackPort: 5812, nextFtc: 'yield' });
  assert.deepEqual(
    serverConfigOrDefaults({ port: 5900, reason: 'configured', config: { port: 5900, fallbackPort: 5901, nextFtc: 'keep' } }, 5810, 5812),
    { port: 5900, fallbackPort: 5901, nextFtc: 'keep' },
  );
  // a malformed config falls back to the defaults
  assert.deepEqual(
    serverConfigOrDefaults({ port: 5900, reason: 'configured', config: { port: '5900', fallbackPort: 5901, nextFtc: 'never' } }, 5810, 5812),
    { port: 5810, fallbackPort: 5812, nextFtc: 'yield' },
  );
});

// The robot's ServerConfigTest.validationSentences table, copied: the app shows the same sentence before sending.
const JAVA_CASES = [
  [1023, 5812, 'yield', 'The port must be a whole number from 1024 to 65535.'],
  [65536, 5812, 'yield', 'The port must be a whole number from 1024 to 65535.'],
  [5810, 80, 'yield', 'The fallback port must be a whole number from 1024 to 65535.'],
  [5800, 5812, 'yield', 'The port cannot be 5800: the Limelight (5800 to 5809) uses it. Pick another port.'],
  [5810, 5809, 'yield', 'The fallback port cannot be 5809: the Limelight (5800 to 5809) uses it. Pick another port.'],
  [8000, 5812, 'yield', 'The port cannot be 8000: FTC Dashboard uses it. Pick another port.'],
  [8001, 5812, 'yield', 'The port cannot be 8001: Panels uses it. Pick another port.'],
  [5810, 8002, 'yield', 'The fallback port cannot be 8002: Panels uses it. Pick another port.'],
  [8080, 5812, 'yield', "The port cannot be 8080: the Robot Controller's web server uses it. Pick another port."],
  [5810, 5810, 'yield', 'The port and the fallback port must be different.'],
  [5810, 5812, 'never', 'The NextFTC setting must be "yield" or "keep".'],
];

test("validateServerConfig: the robot's sentences, word for word", () => {
  for (const [port, fallbackPort, nextFtc, msg] of JAVA_CASES) {
    assert.equal(validateServerConfig({ port, fallbackPort, nextFtc }), msg, `${port} ${fallbackPort} ${nextFtc}`);
  }
  assert.equal(validateServerConfig({ port: 1024, fallbackPort: 65535, nextFtc: 'keep' }), null);
  assert.equal(validateServerConfig({ port: 5799, fallbackPort: 5810, nextFtc: 'yield' }), null);
  assert.equal(validateServerConfig({ port: 8003, fallbackPort: 8079, nextFtc: 'yield' }), null);
  assert.equal(validateServerConfig({ port: 5810, fallbackPort: 5812, nextFtc: 'yield' }), null);
  // not a whole number: the range sentence (ServerConfig.parse)
  assert.equal(validateServerConfig({ port: 5810.5, fallbackPort: 5812, nextFtc: 'yield' }), 'The port must be a whole number from 1024 to 65535.');
  assert.equal(validateServerConfig({ port: NaN, fallbackPort: 5812, nextFtc: 'yield' }), 'The port must be a whole number from 1024 to 65535.');
  assert.equal(validateServerConfig({ port: 5810, fallbackPort: '5812', nextFtc: 'yield' }), 'The fallback port must be a whole number from 1024 to 65535.');
  // the field each problem is about (for aria-invalid)
  assert.equal(serverConfigProblem({ port: 8000, fallbackPort: 5812, nextFtc: 'yield' }).field, 'port');
  assert.equal(serverConfigProblem({ port: 5810, fallbackPort: 5810, nextFtc: 'yield' }).field, 'fallbackPort');
  assert.equal(serverConfigProblem({ port: 5810, fallbackPort: 5812, nextFtc: 'x' }).field, 'nextFtc');
  assert.equal(reservedBy(5809), 'the Limelight (5800 to 5809)');
  assert.equal(reservedBy(5810), null);
});

test('the Java validation table matches the copy above', () => {
  const java = read('../../robot/test/com/kinetic/core/ServerConfigTest.java');
  const rows = [...java.matchAll(/\{"(\d+)", "(\d+)", "(\w+)", "((?:[^"\\]|\\.)*)"\}/g)].map((m) => [
    Number(m[1]), Number(m[2]), m[3], m[4].replace(/\\"/g, '"'),
  ]);
  assert.deepEqual(rows, JAVA_CASES);
});

test('portFieldValue: digits only', () => {
  assert.equal(portFieldValue('5812'), 5812);
  assert.equal(portFieldValue(' 5812 '), 5812);
  assert.ok(Number.isNaN(portFieldValue('')));
  assert.ok(Number.isNaN(portFieldValue('58a')));
});

test('the store probes both ports only in automatic mode, and never in competition mode', () => {
  const src = read('../src/robot/store.ts');
  assert.match(src, /portCandidates\(typed, rememberedPort\(/);
  // competition mode returns before any socket is opened
  const connect = src.slice(src.indexOf('    connect(host, port) {'), src.indexOf('    setServerConfig(cfg) {'));
  const comp = connect.indexOf('if (get().competitionLocal) {');
  assert.ok(comp > 0 && comp < connect.indexOf('startLink(h, ports)'));
  assert.match(connect.slice(comp, connect.indexOf('startLink(h, ports)')), /return;\n\s+\}/);
  // the wrong-server guard and the remembered port
  assert.match(src, /isKineticHello\(raw\)/);
  assert.match(src, /rememberPort\(readJSON<unknown>\(ROBOT_PORTS_KEY, \{\}\), h, p\)/);
  assert.match(src, /HELLO_WAIT_MS/);
  // an old saved connection without `auto` is automatic only on the default port
  assert.match(read('../src/robot/savedConnection.ts'), /auto: typeof s\.auto === 'boolean' \? s\.auto : port === DEFAULT_PORT/);
});

test('the shell and Settings use the port words', () => {
  const bar = read('../src/shell/ConnectionBar.tsx');
  assert.match(bar, /parseAddress\(text, DEFAULT_PORT\)/);
  assert.match(bar, /k: 'Port', v: portReason\.short/);
  assert.match(bar, /Kinetic tries \$\{DEFAULT_PORT\}, then \$\{FALLBACK_PORT\}\. Add :port only if your robot uses another one\./);
  assert.doesNotMatch(bar, /Add :port if it is not 5810/);
  const status = read('../src/shell/StatusBar.tsx');
  assert.match(status, /portReason\.tip/);
  const net = read('../src/pages/settings/NetworkTab.tsx');
  assert.match(net, /placeholder="Automatic"/);
  assert.match(net, /<ServerPortCard \/>/);
  const card = read('../src/pages/settings/ServerPortCard.tsx');
  assert.match(card, /title="Robot server port"/);
  assert.match(card, /Move Kinetic to the fallback port/);
  assert.match(card, /Keep Kinetic on this port \(NextFTC's server will not start\)/);
  assert.match(card, /Save on robot/);
  assert.match(card, /state === 'RUNNING'/);
  assert.equal(SERVER_PORT_SAVED, 'Saved. Restart the robot app to use it.');
});

test('a pasted Robot Controller console address does not pin its port', () => {
  assert.deepEqual(parseAddress('http://192.168.43.1:8080/?page=connection.html', 5810), { host: '192.168.43.1', port: null });
  assert.deepEqual(parseAddress('192.168.43.1:8080', 5810), { host: '192.168.43.1', port: 8080 });
  assert.deepEqual(parseAddress('http://robot.local:5900', 5810), { host: 'robot.local', port: 5900 });
});
