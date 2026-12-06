// Unit tests for pages/vision/limelightApi.ts, the Vision page's Limelight client (VISION-TOOLS-SPEC §4.5 and §3.6;
// item 7c plan S13): paths through the robot's proxy (/limelight/api/<path>), one plain line for each proxy answer
// (403, 404, 409, 502, and 503), the client's own deadline, competition mode (nothing sent), the shared GET and the
// refused second POST, POSTs without custom headers, and the readers of the status, pipeline, and results answers
// (shapes as the simulator's fake Limelight sends them: synthetic values only).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSY_RETRY_MS,
  LIMELIGHT_DEADLINE_MS,
  LIMELIGHT_GET_PATHS,
  LIMELIGHT_LINES,
  LIMELIGHT_POST_PATHS,
  createLimelightClient,
  failureOfStatus,
  limelightApiPath,
  listPipelines,
  parsePipeline,
  parseResults,
  parseStatus,
  pipelineTypeLabel,
} from '../../src/pages/vision/limelightApi.ts';

const ROBOT = 'http://192.168.43.1:5810';
const url = (p) => `${ROBOT}${p}`;
const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

/** A fake fetch: `reply(url, init)` gives the answer; every call is recorded. */
function fakeFetch(reply) {
  const calls = [];
  const fn = async (u, init) => {
    calls.push({ url: u, init });
    return reply(u, init);
  };
  return { fn, calls };
}

test('paths: every request goes to the robot at /limelight/api/<path>, with the query encoded', () => {
  assert.deepEqual([...LIMELIGHT_GET_PATHS], ['status', 'results', 'hwreport', 'pipeline-atindex']);
  assert.deepEqual([...LIMELIGHT_POST_PATHS], ['pipeline-switch', 'capture-snapshot']);
  assert.equal(limelightApiPath('status'), '/limelight/api/status');
  assert.equal(limelightApiPath('pipeline-atindex', { index: 3 }), '/limelight/api/pipeline-atindex?index=3');
  assert.equal(limelightApiPath('pipeline-switch', { index: 0, skip: undefined }), '/limelight/api/pipeline-switch?index=0');
  assert.equal(limelightApiPath('results', { a: 'x y' }), '/limelight/api/results?a=x%20y');
});

test('GET goes through the URL builder (the robot), never to a Limelight address', async () => {
  const f = fakeFetch(() => answer(200, { temp: 40 }));
  const c = createLimelightClient({ url, fetch: f.fn });
  const a = await c.get('status');
  assert.equal(a.ok, true);
  assert.deepEqual(a.data, { temp: 40 });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, `${ROBOT}/limelight/api/status`);
  assert.equal(f.calls[0].init.method, 'GET');
  assert.doesNotMatch(f.calls[0].url, /:5807|172\.29\.0\.1|limelight\.local/);
});

test('POST: no body and no custom headers (the proxy accepts POSTs from the app origin only)', async () => {
  const f = fakeFetch(() => answer(200, 'OK'));
  const c = createLimelightClient({ url, fetch: f.fn });
  const a = await c.post('pipeline-switch', { index: 2 });
  assert.equal(a.ok, true);
  assert.equal(a.data, 'OK');
  assert.equal(f.calls[0].url, `${ROBOT}/limelight/api/pipeline-switch?index=2`);
  assert.equal(f.calls[0].init.method, 'POST');
  assert.equal(f.calls[0].init.headers, undefined);
  assert.equal(f.calls[0].init.body, undefined);
});

test('each proxy status code has its own plain one-line message', async () => {
  const expect = {
    403: ['forbidden', LIMELIGHT_LINES.forbidden],
    404: ['noProxy', LIMELIGHT_LINES.noProxy],
    409: ['busy', LIMELIGHT_LINES.busy],
    502: ['tooLarge', LIMELIGHT_LINES.tooLarge],
    503: ['unavailable', LIMELIGHT_LINES.unavailable],
    400: ['badRequest', LIMELIGHT_LINES.badRequest],
    500: ['http', 'The Limelight answered with error 500.'],
  };
  for (const [code, [failure, message]] of Object.entries(expect)) {
    const f = fakeFetch(() => answer(Number(code), 'proxy text'));
    const a = await createLimelightClient({ url, fetch: f.fn }).get('status');
    assert.equal(a.ok, false, code);
    assert.equal(a.status, Number(code));
    assert.equal(a.failure, failure, code);
    assert.equal(a.message, message, code);
    assert.deepEqual(failureOfStatus(Number(code)), { failure, message });
  }
  for (const line of Object.values(LIMELIGHT_LINES)) {
    assert.ok(!line.includes('\n'), 'one line');
    assert.match(line, /\.$/, 'a sentence');
  }
  assert.match(LIMELIGHT_LINES.noProxy, /no Limelight proxy/);
  assert.match(LIMELIGHT_LINES.unavailable, /competition mode/);
  assert.match(LIMELIGHT_LINES.tooLarge, /1 MB/);
});

test('the client has its own deadline: a robot that never answers fails as timeout and the request is aborted', async () => {
  let signal;
  const f = fakeFetch((u, init) => {
    signal = init.signal;
    return new Promise(() => {}); // never answers, even when aborted
  });
  const c = createLimelightClient({ url, fetch: f.fn, deadlineMs: 40 });
  const t = Date.now();
  const a = await c.get('results');
  assert.equal(a.ok, false);
  assert.equal(a.failure, 'timeout');
  assert.equal(a.status, null);
  assert.ok(Date.now() - t < 1000);
  assert.equal(signal?.aborted, true, 'the fetch is aborted');
  assert.ok(LIMELIGHT_DEADLINE_MS > 5000, 'longer than the proxy’s 2 s connect plus 3 s read');
  assert.match(LIMELIGHT_LINES.timeout, new RegExp(`${LIMELIGHT_DEADLINE_MS / 1000} seconds`));
});

test('a network error fails as network; an answer that is not JSON fails as badAnswer', async () => {
  const down = createLimelightClient({ url, fetch: async () => Promise.reject(new TypeError('Failed to fetch')) });
  const a = await down.get('status');
  assert.equal(a.failure, 'network');
  assert.equal(a.message, LIMELIGHT_LINES.network);
  const junk = createLimelightClient({ url, fetch: async () => answer(200, '<html>') });
  const b = await junk.get('status');
  assert.equal(b.failure, 'badAnswer');
});

test('competition mode: the client sends nothing and says the proxy is off', async () => {
  const f = fakeFetch(() => answer(200, {}));
  const c = createLimelightClient({ url, fetch: f.fn, blocked: () => true });
  const g = await c.get('status');
  const p = await c.post('capture-snapshot');
  assert.equal(f.calls.length, 0, 'no request at all');
  for (const a of [g, p]) {
    assert.equal(a.ok, false);
    assert.equal(a.failure, 'competition');
    assert.equal(a.message, LIMELIGHT_LINES.competition);
  }
  assert.match(LIMELIGHT_LINES.competition, /proxy is off/);
});

test('a GET already running for the same path is shared; a second POST to a running path is refused as busy', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const f = fakeFetch(async () => {
    await gate;
    return answer(200, { ok: 1 });
  });
  const c = createLimelightClient({ url, fetch: f.fn });
  const one = c.get('status');
  const two = c.get('status');
  const other = c.get('results');
  const p1 = c.post('capture-snapshot');
  const p2 = await c.post('capture-snapshot');
  assert.equal(p2.failure, 'busy');
  release();
  const [a, b] = await Promise.all([one, two, other, p1]);
  assert.strictEqual(a, b, 'the same answer');
  assert.equal(f.calls.filter((x) => x.url.endsWith('/status')).length, 1);
  assert.equal(f.calls.filter((x) => x.url.endsWith('/capture-snapshot')).length, 1);
  await c.get('status');
  assert.equal(f.calls.filter((x) => x.url.endsWith('/status')).length, 2, 'a later GET asks again');
});

// ------------------------------------------------------------------------------------------------ readers

test('parseStatus: temperature, CPU, fps, pipeline, and the simulator flag', () => {
  const s = parseStatus({ temp: 44.5, cpu: 25.1, fps: 50, pipelineIndex: 1, pipelineType: 'pipe_fiducial', hwType: 'Limelight 3A (simulated)', simulated: true });
  assert.deepEqual(s, { temp: 44.5, cpu: 25.1, fps: 50, pipelineIndex: 1, pipelineType: 'pipe_fiducial', hwType: 'Limelight 3A (simulated)', simulated: true });
  assert.equal(parseStatus({ cameraFPS: 30 }).fps, 30);
  assert.equal(parseStatus({}).temp, null);
  assert.equal(parseStatus('nope'), null);
  assert.equal(parseStatus([1]), null);
});

test('parsePipeline and pipelineTypeLabel', () => {
  assert.deepEqual(parsePipeline({ index: 2, desc: 'Color blob (demo)', pipeline_type: 'pipe_color' }, 2), { index: 2, desc: 'Color blob (demo)', type: 'pipe_color' });
  assert.deepEqual(parsePipeline({}, 4), { index: 4, desc: '', type: null });
  assert.equal(parsePipeline(null, 0), null);
  assert.equal(pipelineTypeLabel('pipe_fiducial'), 'AprilTags');
  assert.equal(pipelineTypeLabel('pipe_color'), 'Color');
  assert.equal(pipelineTypeLabel(null), 'Unknown type');
  assert.equal(pipelineTypeLabel('pipe_new'), 'pipe_new');
});

test('parseResults: targets, latency, tags, and the robot pose in inches (flat or wrapped in Results)', () => {
  const j = {
    pID: 0,
    tl: 12,
    cl: 3,
    v: 1,
    tx: -4.2,
    ty: 1.5,
    ta: 0.8,
    botpose: [0.254, -0.508, 0, 0, 0, 90],
    Fiducial: [
      { fID: 7, fam: '36H11', tx: -4.2, ty: 1.5, ta: 0.8 },
      { fam: 'no id' },
    ],
  };
  const r = parseResults(j);
  assert.equal(r.valid, true);
  assert.equal(r.latencyMs, 15);
  assert.equal(r.pipelineIndex, 0);
  assert.deepEqual(r.tags, [{ id: 7, family: '36H11', tx: -4.2, ty: 1.5, ta: 0.8 }]);
  assert.ok(Math.abs(r.robotPose.xIn - 10) < 1e-9);
  assert.ok(Math.abs(r.robotPose.yIn + 20) < 1e-9);
  assert.equal(r.robotPose.headingDeg, 90);
  assert.deepEqual(parseResults({ Results: j }), r);
  const none = parseResults({ v: 0, tx: 0, Fiducial: [], botpose: [0, 0, 0, 0, 0, 0] });
  assert.equal(none.valid, false);
  assert.equal(none.robotPose, null, 'an all-zero pose is no pose');
  assert.equal(none.latencyMs, null);
  assert.equal(parseResults(7), null);
});

test('listPipelines: one at a time from slot 0, ending at the first slot that does not answer', async () => {
  const PIPES = ['AprilTags (demo)', 'Aim (demo)', 'Color (demo)'];
  let inFlight = 0;
  let most = 0;
  const f = fakeFetch(async (u) => {
    inFlight++;
    most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, 2));
    inFlight--;
    const i = Number(new URL(u).searchParams.get('index'));
    return i < PIPES.length ? answer(200, { index: i, desc: PIPES[i], pipeline_type: 'pipe_fiducial' }) : answer(400, 'bad index');
  });
  const a = await listPipelines(createLimelightClient({ url, fetch: f.fn }));
  assert.equal(a.ok, true);
  assert.deepEqual(a.data.map((p) => p.desc), PIPES);
  assert.equal(most, 1, 'never two at once');
  assert.equal(f.calls.length, 4);
  const capped = await listPipelines(createLimelightClient({ url, fetch: async () => answer(200, { desc: 'x' }) }), 10);
  assert.equal(capped.data.length, 10, 'at most the ten Limelight slots');
});

test('listPipelines: slot 0 failing is the answer; a busy slot is asked once more', async () => {
  const off = await listPipelines(createLimelightClient({ url, fetch: async () => answer(503, '') }));
  assert.equal(off.ok, false);
  assert.equal(off.failure, 'unavailable');
  let n = 0;
  const f = fakeFetch(async (u) => {
    const i = Number(new URL(u).searchParams.get('index'));
    if (i === 1 && n++ === 0) return answer(409, 'running');
    return i < 2 ? answer(200, { index: i }) : answer(400, '');
  });
  const t = Date.now();
  const a = await listPipelines(createLimelightClient({ url, fetch: f.fn }));
  assert.equal(a.data.length, 2);
  assert.ok(Date.now() - t >= BUSY_RETRY_MS - 20);
});
