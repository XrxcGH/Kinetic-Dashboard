// WPILOG writer and reader (lib/wpilog.ts; INTEROP-SPEC §6.6, item 10 S15): round trips of every type, a hand-built
// byte fixture read and written byte for byte, the refusal of an unknown version and of files that are not WPILOG,
// cut-off files, Finish, Set metadata, a restarted entry id, long timestamps, and multi-byte entry ids.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WPILOG_VERSION, WPILOG_WRITE_TYPES, WpilogError, WpilogWriter, parseWpilogMetadata, readWpilog } from '../src/lib/wpilog.ts';

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const lenStr = (s) => [...u32(Buffer.byteLength(s)), ...Buffer.from(s, 'utf8')];
const f64 = (x) => {
  const b = Buffer.alloc(8);
  b.writeDoubleLE(x);
  return [...b];
};

test('every written type reads back with its value and timestamp', () => {
  const w = new WpilogWriter('round trip');
  const cases = [
    ['/d', 'double', [0, -1.5, Math.PI, 1e300, -0]],
    ['/b', 'boolean', [true, false]],
    ['/s', 'string', ['', 'hello', 'héllo → ünïcode 🙂', '\uFEFFstarts with a byte order mark']],
    ['/j', 'json', ['{"a":1}', '[1,2]']],
    ['/da', 'double[]', [[], [1, 2.5, -3], [Number.MAX_VALUE]]],
    ['/sa', 'string[]', [[], ['a'], ['', 'b', 'çé', '\uFEFF']]],
    ['/ba', 'boolean[]', [[], [true, false, true]]],
  ];
  assert.deepEqual(cases.map((c) => c[1]).sort(), [...WPILOG_WRITE_TYPES].sort(), 'one case per writer type');
  const ids = cases.map(([name, type]) => w.start(name, type, { source: 'test', type }));
  let us = 0;
  cases.forEach(([, , values], i) => {
    for (const v of values) w.append(ids[i], v, (us += 1000));
  });
  const f = readWpilog(w.toBytes());
  assert.equal(f.version, WPILOG_VERSION);
  assert.equal(f.extraHeader, 'round trip');
  assert.equal(f.badRecords, 0);
  assert.equal(f.truncated, false);
  assert.equal(f.entries.length, cases.length);
  us = 0;
  cases.forEach(([name, type, values], i) => {
    const e = f.entries[i];
    assert.equal(e.name, name);
    assert.equal(e.type, type);
    assert.deepEqual(parseWpilogMetadata(e.metadata), { source: 'test', type });
    assert.deepEqual(
      e.records,
      values.map((value) => ({ us: (us += 1000), value })),
      name,
    );
  });
  // -0 survives as -0 (IEEE bytes, not text)
  assert.ok(Object.is(f.entries[0].records[4].value, -0));
});

test('json accepts any value and writes it as JSON text', () => {
  const w = new WpilogWriter();
  const id = w.start('/j', 'json');
  w.append(id, { x: [1, 2], ok: true }, 5);
  assert.deepEqual(readWpilog(w.toBytes()).entries[0].records, [{ us: 5, value: '{"x":[1,2],"ok":true}' }]);
});

// The hand-built fixture: a file with extra header "test", entry 1 "/x" double with metadata {"a":1}, the values 1.5
// at 0 us and -2 at 1000 us, entry 2 "/n" string[] with ["hi", ""] at 70000 us, then Finish of entry 1 at 70000 us.
const FIXTURE = [
  ...ascii('WPILOG'),
  0x00, 0x01, // version 1.0, minor byte first
  ...u32(4), ...ascii('test'),
  // Start /x: lengths byte 0x00 (id 1 byte, size 1 byte, timestamp 1 byte), id 0, size 32 (1 + 4 + 6 + 10 + 11),
  // timestamp 0
  0x00, 0x00, 32, 0x00,
  0x00, ...u32(1), ...lenStr('/x'), ...lenStr('double'), ...lenStr('{"a":1}'),
  // 1.5 at 0
  0x00, 0x01, 8, 0x00, ...f64(1.5),
  // -2 at 1000 us: the timestamp takes 2 bytes (0x03E8), so the lengths byte is 1 << 4
  0x10, 0x01, 8, 0xe8, 0x03, ...f64(-2),
  // Start /n string[] at 70000 us (3 bytes, 0x011170): lengths byte 2 << 4, size 27 (1 + 4 + 6 + 12 + 4)
  0x20, 0x00, 27, 0x70, 0x11, 0x01,
  0x00, ...u32(2), ...lenStr('/n'), ...lenStr('string[]'), ...lenStr(''),
  // ["hi", ""] at 70000 us
  0x20, 0x02, 14, 0x70, 0x11, 0x01, ...u32(2), ...lenStr('hi'), ...lenStr(''),
  // Finish entry 1 at 70000 us
  0x20, 0x00, 5, 0x70, 0x11, 0x01, 0x01, ...u32(1),
];

test('the hand-built byte fixture reads as described', () => {
  const f = readWpilog(new Uint8Array(FIXTURE));
  assert.equal(f.extraHeader, 'test');
  assert.equal(f.badRecords, 0);
  assert.equal(f.truncated, false);
  assert.deepEqual(f.entries, [
    { id: 1, name: '/x', type: 'double', metadata: '{"a":1}', startUs: 0, finishUs: 70000, records: [{ us: 0, value: 1.5 }, { us: 1000, value: -2 }] },
    { id: 2, name: '/n', type: 'string[]', metadata: '', startUs: 70000, records: [{ us: 70000, value: ['hi', ''] }] },
  ]);
});

test('the writer makes the hand-built fixture byte for byte (shortest field lengths)', () => {
  const w = new WpilogWriter('test');
  const x = w.start('/x', 'double', '{"a":1}', 0);
  w.append(x, 1.5, 0);
  w.append(x, -2, 1000);
  const n = w.start('/n', 'string[]', undefined, 70000);
  w.append(n, ['hi', ''], 70000);
  w.finish(x, 70000);
  assert.deepEqual([...w.toBytes()], FIXTURE);
});

test('an ArrayBuffer reads like a Uint8Array', () => {
  const b = new Uint8Array(FIXTURE);
  assert.deepEqual(readWpilog(b.buffer), readWpilog(b));
});

test('an unknown version is refused in plain words', () => {
  for (const [lo, hi, shown] of [[0x00, 0x02, '2.0'], [0x01, 0x01, '1.1'], [0x00, 0x00, '0.0']]) {
    const b = new Uint8Array(FIXTURE);
    b[6] = lo;
    b[7] = hi;
    assert.throws(
      () => readWpilog(b),
      (e) => e instanceof WpilogError && e.message.includes(`version ${shown}`) && e.message.includes('reads version 1.0 only'),
    );
  }
});

test('a file that is not WPILOG, or whose header is cut off, is refused in plain words', () => {
  const notLog = /not a WPILOG file/;
  assert.throws(() => readWpilog(new Uint8Array()), notLog);
  assert.throws(() => readWpilog(new Uint8Array(ascii('{"lt":0}\n'))), notLog);
  assert.throws(() => readWpilog(new Uint8Array(ascii('WPILO'))), notLog);
  assert.throws(() => readWpilog(new Uint8Array(FIXTURE.slice(0, 9))), /cut off inside its header/);
  assert.throws(() => readWpilog(new Uint8Array(FIXTURE.slice(0, 14))), /cut off inside its header/);
  assert.throws(() => readWpilog(new Uint8Array(ascii('nope'))), (e) => e instanceof WpilogError);
});

test('a file cut off inside a record keeps the whole records before it', () => {
  const header = 12 + 4;
  // cut inside the second data record (its header, then its payload): the Start and the first value remain
  const second = header + (4 + 32) + (4 + 8);
  assert.equal(FIXTURE[second], 0x10, 'the second data record starts here');
  for (const end of [second + 1, second + 3, second + 8]) {
    const f = readWpilog(new Uint8Array(FIXTURE.slice(0, end)));
    assert.equal(f.truncated, true);
    assert.equal(f.entries.length, 1);
    assert.deepEqual(f.entries[0].records, [{ us: 0, value: 1.5 }]);
  }
  // header only: no entries, not truncated
  const f = readWpilog(new Uint8Array(FIXTURE.slice(0, header)));
  assert.deepEqual([f.entries.length, f.truncated], [0, false]);
});

test('Set metadata replaces it, and a finished id can be started again as a new entry', () => {
  const w = new WpilogWriter();
  const a = w.start('/a', 'double', { v: 1 });
  w.append(a, 1, 10);
  w.setMetadata(a, { v: 2 }, 20);
  w.finish(a, 30);
  assert.throws(() => w.append(a, 2, 40), /not open/);
  assert.throws(() => w.finish(a, 40), /not open/);
  const f = readWpilog(w.toBytes());
  assert.deepEqual(f.entries[0].metadata, '{"v":2}');
  assert.equal(f.entries[0].finishUs, 30);

  // a hand-built restart of id 1 (the writer never reuses ids, but other writers may)
  const start = (id, name, type, ts) => {
    const p = [0x00, ...u32(id), ...lenStr(name), ...lenStr(type), ...lenStr('')];
    return [0x00, 0x00, p.length, ts, ...p];
  };
  const bytes = [
    ...ascii('WPILOG'), 0x00, 0x01, ...u32(0),
    ...start(1, '/first', 'boolean', 0),
    0x00, 0x01, 1, 1, 1,
    0x00, 0x00, 5, 2, 0x01, ...u32(1),
    ...start(1, '/second', 'boolean', 3),
    0x00, 0x01, 1, 4, 0,
  ];
  const g = readWpilog(new Uint8Array(bytes));
  assert.deepEqual(
    g.entries.map((e) => [e.name, e.records]),
    [['/first', [{ us: 1, value: true }]], ['/second', [{ us: 4, value: false }]]],
  );
  assert.equal(g.badRecords, 0);
});

test('records the reader cannot use are counted, not thrown', () => {
  const bytes = [
    ...ascii('WPILOG'), 0x00, 0x01, ...u32(0),
    // data for entry 9, never started
    0x00, 0x09, 1, 0, 1,
    // Start of entry 1 double
    0x00, 0x00, 5 + 4 + 2 + 4 + 6 + 4, 0, 0x00, ...u32(1), ...lenStr('/d'), ...lenStr('double'), ...lenStr(''),
    // a 3-byte double payload
    0x00, 0x01, 3, 0, 1, 2, 3,
    // an unknown control kind 7
    0x00, 0x00, 5, 0, 0x07, ...u32(1),
    // Finish of an entry that is not open
    0x00, 0x00, 5, 0, 0x01, ...u32(4),
    // a control record too short to hold an id
    0x00, 0x00, 1, 0, 0x00,
    // a good value
    0x00, 0x01, 8, 5, ...f64(7),
  ];
  const f = readWpilog(new Uint8Array(bytes));
  assert.equal(f.badRecords, 5);
  assert.deepEqual(f.entries[0].records, [{ us: 5, value: 7 }]);
});

test('timestamps past 32 bits and entry ids past one byte round trip', () => {
  const w = new WpilogWriter();
  const ids = [];
  for (let i = 0; i < 300; i++) ids.push(w.start(`/e${i}`, 'double'));
  const big = 2 ** 40 + 12345; // about 12.7 days of microseconds
  w.append(ids[299], 3, big);
  w.append(ids[0], 1, Number.MAX_SAFE_INTEGER);
  const f = readWpilog(w.toBytes());
  assert.equal(f.entries.length, 300);
  assert.equal(f.entries[299].id, 300);
  assert.deepEqual(f.entries[299].records, [{ us: big, value: 3 }]);
  assert.deepEqual(f.entries[0].records, [{ us: Number.MAX_SAFE_INTEGER, value: 1 }]);
});

test('the writer refuses values that do not fit and timestamps that are not microseconds from 0', () => {
  const w = new WpilogWriter();
  const d = w.start('/d', 'double');
  const s = w.start('/s', 'string[]');
  const before = w.toBytes().length;
  assert.throws(() => w.append(d, '1', 0), TypeError);
  assert.throws(() => w.append(d, [1], 0), TypeError);
  assert.throws(() => w.append(s, ['a', 1], 0), TypeError);
  assert.throws(() => w.append(d, 1, -1), RangeError);
  assert.throws(() => w.append(d, 1, Number.NaN), RangeError);
  assert.throws(() => w.append(99, 1, 0), /not open/);
  assert.throws(() => w.start('/x', 'raw'), TypeError);
  assert.throws(() => w.start('/x', 'double', undefined, -5), RangeError);
  assert.equal(w.toBytes().length, before, 'nothing written by a refused call');
  assert.equal(w.start('/next', 'double'), 3, 'a refused start takes no entry id');
});

test('the reader decodes the numeric types other tools write (float, int64, and their arrays) and keeps raw bytes', () => {
  const f32 = (x) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(x);
    return [...b];
  };
  const i64 = (x) => {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(x));
    return [...b];
  };
  const start = (id, name, type) => {
    const p = [0x00, ...u32(id), ...lenStr(name), ...lenStr(type), ...lenStr('')];
    return [0x00, 0x00, p.length, 0, ...p];
  };
  const data = (id, payload) => [0x00, id, payload.length, 1, ...payload];
  const bytes = [
    ...ascii('WPILOG'), 0x00, 0x01, ...u32(0),
    ...start(1, 'f', 'float'), ...start(2, 'i', 'int64'), ...start(3, 'fa', 'float[]'), ...start(4, 'ia', 'int64[]'),
    ...start(5, 'r', 'raw'), ...start(6, 'st', 'struct:Pose2d'),
    ...data(1, f32(0.5)), ...data(2, i64(-42)), ...data(3, [...f32(1), ...f32(-2)]), ...data(4, [...i64(3), ...i64(2 ** 40)]),
    ...data(5, [1, 2, 3]), ...data(6, [9]),
  ];
  const f = readWpilog(new Uint8Array(bytes));
  const v = Object.fromEntries(f.entries.map((e) => [e.name, e.records[0].value]));
  assert.equal(v.f, 0.5);
  assert.equal(v.i, -42);
  assert.deepEqual(v.fa, [1, -2]);
  assert.deepEqual(v.ia, [3, 2 ** 40]);
  assert.deepEqual([...v.r], [1, 2, 3]);
  assert.ok(v.r instanceof Uint8Array);
  assert.deepEqual([...v.st], [9]);
});

test('parseWpilogMetadata reads JSON objects only', () => {
  assert.deepEqual(parseWpilogMetadata('{"a":1}'), { a: 1 });
  assert.equal(parseWpilogMetadata(''), null);
  assert.equal(parseWpilogMetadata('not json'), null);
  assert.equal(parseWpilogMetadata('[1]'), null);
  assert.equal(parseWpilogMetadata('null'), null);
});
