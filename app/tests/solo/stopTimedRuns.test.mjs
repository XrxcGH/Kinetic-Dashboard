// The STOPs of a "Start in 5 s" run (OpModeRunner on Autos & Field, and Test Day's TimedAutoHost), mounted for real with
// the robot store, the app-wide auto-stop (robot/autoStop.ts), and a fake robot socket: one STOP per run however it ends
// (the period, leaving the page, a minimized window), a STOP that did not end the run goes out again, a STOP lost with
// the link follows that same run even after its page is gone, and no retry ever stops a newer run.  The clock runs five
// times faster than real time.  Fixtures are generic; no team's names.
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeSocket, setupDom } from './dom.mjs';
import { readCss } from '../helpers/css.mjs';
import { limitMs } from '../helpers/limits.mjs';

const SPEED = 5;
const realTimeout = globalThis.setTimeout;
const realInterval = globalThis.setInterval;
const realNow = performance.now.bind(performance);
/** Waits this many ms of the test's fast clock. */
const wait = (ms) => new Promise((r) => realTimeout(r, ms / SPEED));

let D;
let M;
const NAME = 'Left auto';
/** The robot clock is the laptop's plus this. */
const AHEAD = 500_000;
const robotNow = () => performance.now() + AHEAD;

before(async () => {
  D = await setupDom('stop-timed', [
    `export { OpModeRunner, OpModeQuick } from './src/components/OpModeRunner.tsx';`,
    `export { TimedAutoHost, StartIn5 } from './src/pages/testday/AutoCountdown.tsx';`,
    `export { OpModeButtons, LivePanel } from './src/pages/testday/LivePanel.tsx';`,
    `export * as auto from './src/robot/autoStop.ts';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { markPracticed } from './src/tuning/runSettings.ts';`,
    `export { COUNTDOWN_PAUSED } from './src/tuning/runModel.ts';`,
    `export * as settings from './src/lib/appSettings.ts';`,
  ]);
  M = D.M;
  performance.now = () => realNow() * SPEED;
  for (const g of [globalThis, D.win]) {
    g.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms / SPEED, ...a);
    g.setInterval = (fn, ms = 0, ...a) => realInterval(fn, ms / SPEED, ...a);
    g.clearTimeout = (h) => clearTimeoutReal(h);
    g.clearInterval = (h) => clearIntervalReal(h);
  }
  D.win.document.hasFocus = () => true;
  // A command still waiting when a test ends is rejected by its disconnect: that is not a failure here.
  process.on('unhandledRejection', (e) => rejected.push(String(e)));
  M.markPracticed();
});
const rejected = [];
const clearTimeoutReal = globalThis.clearTimeout;
const clearIntervalReal = globalThis.clearInterval;

after(() => {
  D?.cleanup();
});

const state = (st, ts, name = NAME) => ({ t: 'opmodeState', name, state: st, ts });
const stops = (sock) => sock.of('opmode').filter((m) => m.action === 'stop');
const starts = (sock) => sock.of('opmode').filter((m) => m.action === 'start').length;
const inAct = (fn) => M.act(async () => void (await fn()));

// A slow computer can sleep much longer than asked, and Kinetic rightly sends STOP again while a run goes on.  So these
// tests wait for a STOP, not for a time, and look at when each one went out (`at`, on the test's fast clock).
/** The STOPs that stop whatever runs (a key, a click, leaving the window).  Kinetic's own retries name their run. */
const pressed = (sock) => stops(sock).filter((m) => !m.run);
/** Waits until this many STOPs went out. */
async function stopsOut(sock, n = 1) {
  const giveUp = realNow() + limitMs(4000);
  while (stops(sock).length < n && realNow() < giveUp) await inAct(() => wait(50));
  assert.ok(stops(sock).length >= n, `${stops(sock).length} of ${n} STOPs went out`);
}
/** One STOP went out, and any after it is the retry of a run that goes on, no sooner than that is due. */
async function oneStop(sock, message) {
  await stopsOut(sock);
  const at = stops(sock).map((m) => m.at);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= M.auto.AUTO_STOP_RESEND_MS, `${message ?? 'one STOP'}: another after ${Math.round(at[i] - at[i - 1])} ms`);
}
/** The robot reports STOPPED: returns how many STOPs had gone out by then. */
async function stopped(sock) {
  await deliver(sock, state('STOPPED', robotNow()));
  return stops(sock).length;
}

/** Connects (or reconnects) to the robot, in the order the library sends its first messages. */
async function connect(first) {
  let sock;
  await inAct(async () => void (sock = await connectNow(first)));
  return sock;
}
async function connectNow(first, gap = () => undefined) {
  const st = M.useRobot.getState();
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  // A robot that is there answers every ping (`silent`: it went silent).
  const send = sock.send.bind(sock);
  sock.send = (text) => {
    send(text);
    const m = sock.sent.at(-1);
    m.at = performance.now();
    if (m.t === 'ping') queueMicrotask(() => sock.silent || sock.readyState !== 1 || sock.deliver({ t: 'pong', id: m.id, ts: robotNow() }));
  };
  await gap();
  sock.open();
  sock.deliver({ t: 'hello', protocol: 1, ts: robotNow(), features: { opmodeControl: true } });
  await gap();
  sock.deliver({ t: 'opmodes', list: [{ name: NAME, group: '', flavor: 'AUTONOMOUS' }, { name: 'Drive', group: '', flavor: 'TELEOP' }] });
  sock.deliver(first);
  return sock;
}
/** Runs `fn` without act(): React then commits as it does in the app, where other renders run before the ended view's. */
async function asInTheApp(fn) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    return await fn();
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  }
}
/** The link drops, and the robot reports `next` on the reconnect a second later; returns the new socket after `ms`. */
const relink = (old, next, ms) =>
  asInTheApp(async () => {
    old.readyState = 3;
    // A browser runs the promises of a "close" event while window.event is still that event, which React reads: it
    // renders what they change at once, before the updates of its effects.
    Object.defineProperty(D.win, 'event', { value: new D.win.Event('close'), configurable: true });
    old.onclose?.();
    for (let i = 0; i < 50; i++) await null;
    delete D.win.event;
    await wait(1000);
    const sock = await connectNow(next(), () => wait(50));
    await wait(ms);
    return sock;
  });
const deliver = (sock, m) => inAct(() => sock.deliver(m));
/** Answers every STOP and START not answered yet. */
const answer = (sock, ok = true) =>
  inAct(() => {
    for (const m of sock.of('opmode')) {
      if (m.answered) continue;
      m.answered = true;
      sock.deliver({ t: 'result', re: m.req, ok, ...(ok ? {} : { error: 'refused' }) });
    }
  });
/** The link drops (the robot went out of range). */
const drop = (sock) =>
  inAct(() => {
    sock.readyState = 3;
    sock.onclose?.();
  });

const HOSTS = {
  'Autos & Field': () => {
    D.win.localStorage.setItem('kinetic.autos.opmode', JSON.stringify(NAME));
    D.win.localStorage.setItem('kinetic.autos.opmode.more', 'true');
    return M.createElement(M.OpModeRunner, { flavor: 'AUTONOMOUS', countdownSec: 30, storageKey: 'kinetic.autos.opmode' });
  },
  'Test Day': () =>
    M.createElement('div', null, M.createElement(M.TimedAutoHost), M.createElement(M.StartIn5, { op: { name: NAME, flavor: 'AUTONOMOUS' } })),
};

const pages = [];
const button = (page, re) => [...page.host.querySelectorAll('button')].find((b) => re.test(b.textContent));
const paused = () => D.win.document.body.textContent.includes(M.COUNTDOWN_PAUSED);
/** A slow computer can stand still long enough on the fast clock that Kinetic rightly stops the countdown: start again. */
async function againIfPaused(page) {
  if (!paused()) return false;
  await inAct(() => wait(400)); // the view closes only a moment after it ended
  await inAct(() => [...D.win.document.querySelectorAll('[data-run-overlay] button')].find((b) => /Close/.test(b.textContent + b.getAttribute('aria-label')))?.click());
  await inAct(() => button(page, /Start in 5 s/).click());
  return true;
}
/** A timed run that is RUNNING since `agoMs`: the page mounted, "Start in 5 s" clicked, START sent and answered. */
async function timedRun(host, agoMs = 0) {
  M.useNav.setState({ page: 'autos' });
  const sock = await connect(state('INIT', robotNow()));
  const page = await D.mount(HOSTS[host]());
  const { unmount } = page;
  page.unmount = async () => void (pages.includes(page) && pages.splice(pages.indexOf(page), 1), await unmount());
  pages.push(page);
  const b = [...page.host.querySelectorAll('button')].find((x) => /Start in 5 s/.test(x.textContent));
  assert.equal(!!b && !b.disabled, true, 'Start in 5 s is ready');
  // The robot answers START at once, so a slow computer never uses up the wait for the OpMode to start.
  let ts;
  const send = sock.send.bind(sock);
  sock.send = (text) => {
    send(text);
    const m = sock.sent.at(-1);
    if (m.t !== 'opmode' || m.action !== 'start' || ts != null) return;
    ts = robotNow() - agoMs;
    m.answered = true;
    queueMicrotask(() => {
      sock.deliver({ t: 'result', re: m.req, ok: true });
      sock.deliver(state('RUNNING', ts));
    });
  };
  await inAct(() => b.click());
  for (let i = 0; i < 100 && ts == null; i++) {
    await inAct(() => wait(200));
    await againIfPaused(page);
  }
  await inAct(() => undefined);
  // A slow computer can reach the end of a nearly finished period before this line: then its STOP is right.
  const sent = sock.of('opmode').map((m) => m.action);
  assert.deepEqual(robotNow() - ts >= 30_000 ? sent.slice(0, 1) : sent, ['start'], 'START at 0');
  return { sock, page, ts };
}
afterEach(async () => {
  for (const p of pages.splice(0)) await p.unmount();
  await inAct(() => M.useRobot.getState().disconnect());
  await inAct(() => wait(200));
});

for (const host of Object.keys(HOSTS)) {
  test(`${host}: a computer that sleeps during the countdown sends no START, and the reason stays after the view closes`, async () => {
    const sock = await connect(state('INIT', robotNow()));
    const toasts = await D.mount(M.createElement(M.ToastHost));
    const page = await D.mount(HOSTS[host]());
    pages.push(page, toasts);
    const date = Date.now;
    try {
      await inAct(() => button(page, /Start in 5 s/).click());
      Date.now = () => date() + 20_000;
      const open = () => !!D.win.document.querySelector('[data-run-overlay]');
      for (let i = 0; i < 100 && (i < 10 || open()); i++) await inAct(() => wait(200)); // each act() lets the effects run
    } finally {
      Date.now = date;
    }
    assert.equal(starts(sock), 0);
    assert.equal(!!D.win.document.querySelector('[data-run-overlay]'), false, 'the view closed');
    assert.ok(paused(), 'the reason still shows');
  });

  test(`${host}: the period ends, one STOP`, async () => {
    const toasts = await D.mount(M.createElement(M.ToastHost));
    // Said once: in the run view, not in a toast too.  Watched, because the run view closes by itself.
    let said = false;
    let inToast = false;
    const watch = new D.win.MutationObserver(() => {
      const toast = /period over/.test(toasts.host.textContent);
      inToast ||= toast;
      said ||= !toast && /Autonomous period over \(30 s\): STOP sent\./.test(D.win.document.body.textContent);
    });
    watch.observe(D.win.document.body, { childList: true, characterData: true, subtree: true });
    const { sock } = await timedRun(host, 29_000);
    await oneStop(sock);
    await answer(sock);
    const n = await stopped(sock);
    await inAct(() => wait(6000));
    watch.disconnect();
    assert.deepEqual({ said, inToast }, { said: true, inToast: false }, 'the run view says it');
    assert.equal(stops(sock).length, n);
    await toasts.unmount();
  });

  test(`${host}: the period STOP names its run, and a stop input never waits for its answer`, async () => {
    const { sock, ts } = await timedRun(host, 29_000);
    await oneStop(sock);
    for (const m of stops(sock)) assert.deepEqual(m.run, { name: NAME, ts });
    await inAct(() => D.key('a'));
    assert.equal(pressed(sock).length, 1, 'the first one is still unanswered, and this one stops whatever runs');
    await answer(sock);
    await deliver(sock, state('STOPPED', robotNow()));
  });

  test(`${host}: leaving the page sends one STOP`, async () => {
    const { sock, page } = await timedRun(host);
    await inAct(() => M.useNav.setState({ page: 'dashboard' }));
    await page.unmount();
    await oneStop(sock);
  });

  test(`${host}: a page that just goes away sends one STOP`, async () => {
    const { sock, page } = await timedRun(host);
    await page.unmount();
    await oneStop(sock);
  });

  test(`${host}: minimizing (blur, then hidden once the first STOP was answered) sends one STOP`, async () => {
    const { sock } = await timedRun(host);
    await inAct(() => D.win.dispatchEvent(new D.win.Event('blur')));
    await answer(sock);
    Object.defineProperty(D.win.document, 'visibilityState', { value: 'hidden', configurable: true });
    await inAct(() => D.win.document.dispatchEvent(new D.win.Event('visibilitychange')));
    delete D.win.document.visibilityState;
    await oneStop(sock);
    const before = pressed(sock).length;
    await inAct(() => D.key('a'));
    assert.equal(pressed(sock).length, before + 1, 'a key the person presses while it still runs sends it again');
    await deliver(sock, state('STOPPED', robotNow()));
  });

  test(`${host}: a period STOP that was answered but did not end the run goes out again`, async () => {
    const { sock } = await timedRun(host, 29_500);
    await oneStop(sock);
    const answeredAt = performance.now();
    const before = stops(sock).length;
    await answer(sock);
    await stopsOut(sock, before + 1);
    const after = stops(sock)[before].at - answeredAt;
    // Node's timers may fire a few ms early by performance.now()
    assert.ok(after >= M.auto.AUTO_STOP_RESEND_MS - 20, `sent once more, about 2 s after the answer (after ${Math.round(after)} ms)`);
    await answer(sock);
    const n = await stopped(sock);
    await inAct(() => wait(6000));
    assert.equal(stops(sock).length, n);
  });

  test(`${host}: a lost link, then the same run: one STOP; a newer run of the same OpMode: none`, async () => {
    const a = await timedRun(host);
    await drop(a.sock);
    const s2 = await connect(state('RUNNING', a.ts));
    await oneStop(s2, 'the run it owes a STOP');
    await answer(s2);
    await deliver(s2, state('STOPPED', robotNow()));

    await a.page.unmount();
    await inAct(() => M.useRobot.getState().disconnect());
    const b = await timedRun(host);
    await drop(b.sock);
    const s3 = await connect(state('RUNNING', robotNow() - 100));
    await inAct(() => wait(4000));
    assert.equal(stops(s3).length, 0, 'the Driver Station started it again meanwhile');
  });

  for (const next of ['Drive', NAME]) {
    test(`${host}: a lost link, then a newer run of ${next}: it keeps running`, async () => {
      const a = await timedRun(host);
      const s2 = await relink(a.sock, () => state('RUNNING', robotNow() - 100, next), 4000);
      assert.equal(stops(s2).length, 0);
      await a.page.unmount();
      assert.equal(stops(s2).length, 0, 'also when the page goes away');
    });
  }

  test(`${host}: a lost link, then the same run, as React renders in the app: one STOP`, async () => {
    const a = await timedRun(host);
    const s2 = await relink(a.sock, () => state('RUNNING', a.ts), 1000);
    await oneStop(s2);
  });

  test(`${host}: a lost link and its page gone (the auto-stop setting off): the STOP still follows the run`, async () => {
    await inAct(() => M.settings.setAppSetting(M.settings.AUTO_STOP_AUTO_KEY, false));
    const { sock, page, ts } = await timedRun(host);
    await drop(sock);
    await page.unmount();
    const s2 = await connect(state('RUNNING', ts));
    await oneStop(s2);
    await inAct(() => M.settings.setAppSetting(M.settings.AUTO_STOP_AUTO_KEY, true));
  });

  test(`${host}: a STOP of an old run that fails late never stops the next run`, async () => {
    const a = await timedRun(host, 29_500);
    await stopsOut(a.sock);
    const late = stops(a.sock)[0];
    late.answered = true;
    const n = await stopped(a.sock);
    await inAct(() => wait(3200)); // the ended view closes
    await deliver(a.sock, state('INIT', robotNow()));
    await inAct(() => [...a.page.host.querySelectorAll('button')].find((x) => /Start in 5 s/.test(x.textContent)).click());
    for (let i = 0; i < 100 && starts(a.sock) < 2; i++) await inAct(() => wait(200));
    await answer(a.sock);
    await deliver(a.sock, state('RUNNING', robotNow()));
    await deliver(a.sock, { t: 'result', re: late.req, ok: false, error: 'late' });
    await inAct(() => wait(3000));
    assert.equal(stops(a.sock).length, n, 'only the first run got its STOP');
  });
}

// ------------------------------------------------------------------------------------------------ a robot that is not responding

for (const host of Object.keys(HOSTS)) {
  test(`${host}: a robot that goes silent during the countdown cancels it, and START is not sent`, async () => {
    M.useNav.setState({ page: 'autos' });
    const sock = await connect(state('INIT', robotNow()));
    const page = await D.mount(HOSTS[host]());
    pages.push(page);
    await inAct(() => button(page, /Start in 5 s/).click());
    sock.silent = true;
    let said = false;
    for (let i = 0; i < 25; i++) {
      await inAct(() => wait(200));
      if (await againIfPaused(page)) i = 0;
      said ||= /The robot is not responding\./.test(D.win.document.body.textContent);
    }
    assert.deepEqual(sock.of('opmode'), []);
    assert.equal(said, true, 'and the view says why');
  });
}

for (const host of Object.keys(HOSTS)) {
  test(`${host}: Kinetic stands still for longer than the countdown: START is not sent, and the view says why`, async () => {
    M.useNav.setState({ page: 'autos' });
    const sock = await connect(state('INIT', robotNow()));
    const page = await D.mount(HOSTS[host]());
    pages.push(page);
    await inAct(() => button(page, /Start in 5 s/).click());
    const until = realNow() + 6000 / SPEED;
    while (realNow() < until); // nothing runs, as in a freeze
    await inAct(() => wait(200));
    assert.equal(paused(), true, 'it says why');
    await inAct(() => wait(6000));
    assert.equal(starts(sock), 0);
  });

  test(`${host}: the connection is lost during the countdown: START is not sent, also not after a reconnect`, async () => {
    M.useNav.setState({ page: 'autos' });
    const sock = await connect(state('INIT', robotNow()));
    const page = await D.mount(HOSTS[host]());
    pages.push(page);
    await inAct(() => button(page, /Start in 5 s/).click());
    await inAct(() => wait(1000));
    await drop(sock);
    assert.doesNotMatch(D.win.document.body.textContent, /Starting in/, 'it ends at once');
    const s2 = await connect(state('INIT', robotNow()));
    await inAct(() => wait(6000));
    assert.equal(starts(sock) + starts(s2), 0);
  });
}

test('INIT, START, and Start in 5 s are off while the robot is not responding; STOP is on', async () => {
  const op = { name: NAME, group: '', flavor: 'AUTONOMOUS' };
  const cards = {
    runner: HOSTS['Autos & Field'],
    quick: () => M.createElement(M.OpModeQuick, { name: NAME }),
    step: () => M.createElement(M.OpModeButtons, { op }),
    panel: () => M.createElement(M.LivePanel),
  };
  for (const [name, el] of Object.entries(cards)) {
    for (const st of ['STOPPED', 'INIT']) {
      const sock = await connect(state(st, robotNow()));
      const page = await D.mount(el());
      pages.push(page);
      const on = () => [...page.host.querySelectorAll('button')].filter((b) => /^(INIT|START|Start in 5 s)$/.test(b.textContent.trim()) && !b.disabled).length;
      if (name !== 'panel' || st === 'INIT') assert.ok(on() > 0, `${name} ${st}: on while the robot answers`);
      await inAct(() => M.useRobot.setState({ notResponding: true }));
      assert.equal(on(), 0, `${name} ${st}`);
      const off = [...page.host.querySelectorAll('button')].filter((b) => /^(INIT|START)$/.test(b.textContent.trim()));
      assert.equal(off.every((b) => b.title === 'The robot is not responding'), true, `${name} ${st} says why`);
      if (st === 'INIT') {
        const stop = button(page, /^\s*STOP\s*$/);
        assert.equal(stop.disabled, false, `${name}: STOP`);
        await inAct(() => stop.click());
        assert.equal(stops(sock).length, 1, `${name}: STOP goes out`);
      }
      pages.pop();
      await page.unmount();
      await inAct(() => M.useRobot.getState().disconnect());
    }
  }
});

for (const host of Object.keys(HOSTS)) {
  test(`${host}: every key press sends STOP again while the first is unanswered, and Kinetic's own retry names its run`, async () => {
    const { sock, ts } = await timedRun(host);
    await inAct(() => D.key('a'));
    await inAct(() => D.key('b'));
    await inAct(() => D.key('c'));
    assert.equal(pressed(sock).length, 3, 'they stop whatever runs');
    for (let i = 0; i < 30; i++) await inAct(() => D.key('c', { repeat: true }));
    assert.equal(pressed(sock).length, 3, 'a held key does not send more');
    await answer(sock);
    await stopsOut(sock, 4); // still running: sent again
    const later = stops(sock).filter((m) => m.run);
    for (const m of later) assert.deepEqual(m.run, { name: NAME, ts }, 'only that run');
    await answer(sock);
    await deliver(sock, state('STOPPED', robotNow()));
  });
}

test('a second click on STOP sends it again while the first is unanswered', async () => {
  const op = { name: NAME, group: '', flavor: 'AUTONOMOUS' };
  const cards = {
    runner: HOSTS['Autos & Field'],
    quick: () => M.createElement(M.OpModeQuick, { name: NAME }),
    step: () => M.createElement(M.OpModeButtons, { op }),
    panel: () => M.createElement(M.LivePanel),
  };
  for (const [name, el] of Object.entries(cards)) {
    const sock = await connect(state('RUNNING', robotNow()));
    const page = await D.mount(el());
    pages.push(page);
    const stop = () => button(page, /^\s*STOP\s*$/);
    await inAct(() => stop().click());
    assert.equal(stop().disabled, false, name);
    // .btn.busy takes no clicks, except on .op-stop (styles/theme.css)
    assert.equal(!stop().classList.contains('busy') || stop().classList.contains('op-stop'), true, `${name}: takes clicks`);
    await inAct(() => stop().click());
    assert.equal(pressed(sock).length, 2, name);
    pages.pop();
    await page.unmount();
    await inAct(() => M.useRobot.getState().disconnect());
  }
  assert.match(readCss('styles/theme.css'), /\.btn\.busy\.op-stop \{\s*pointer-events: auto;/);
});

test('Test Day: STOP can be pressed while START waits for its answer', async () => {
  for (const el of [M.createElement(M.OpModeButtons, { op: { name: NAME, group: '', flavor: 'AUTONOMOUS' } }), M.createElement(M.LivePanel)]) {
    const sock = await connect(state('INIT', robotNow()));
    const page = await D.mount(el);
    pages.push(page);
    await inAct(() => button(page, /^\s*START(?! in)/).click());
    assert.equal(starts(sock), 1);
    // .btn.busy takes no clicks (styles/theme.css)
    assert.equal(button(page, /^\s*STOP\s*$/).classList.contains('busy'), false);
    pages.pop();
    await page.unmount();
    await inAct(() => M.useRobot.getState().disconnect());
  }
});

for (const host of Object.keys(HOSTS)) {
  test(`${host}: the link is lost while START is on its way, and START lands after the reconnect: that run gets its STOP`, async () => {
    M.useNav.setState({ page: 'autos' });
    const sock = await connect(state('INIT', robotNow()));
    const page = await D.mount(HOSTS[host]());
    pages.push(page);
    await inAct(() => button(page, /Start in 5 s/).click());
    for (let i = 0; i < 100 && !starts(sock); i++) {
      await inAct(() => wait(200));
      await againIfPaused(page);
    }
    assert.equal(starts(sock), 1);
    sock.silent = true;
    await inAct(() => wait(1000));
    await drop(sock);
    const s2 = await connect(state('INIT', robotNow()));
    await inAct(() => wait(4000));
    await deliver(s2, state('RUNNING', robotNow()));
    await oneStop(s2);
    await deliver(s2, state('STOPPED', robotNow()));
  });
}

async function clearToasts() {
  for (let i = 0; i < 20 && D.win.document.querySelector('.toast'); i++) {
    await inAct(() => D.win.document.querySelectorAll('.toast button').forEach((x) => x.click()));
    await inAct(() => wait(500));
  }
}

test('no STOP button says that STOP failed when the link was lost: it may have arrived', async () => {
  const op = { name: NAME, group: '', flavor: 'AUTONOMOUS' };
  for (const el of [M.createElement(M.OpModeQuick, { name: NAME }), M.createElement(M.OpModeButtons, { op }), M.createElement(M.LivePanel)]) {
    const sock = await connect(state('RUNNING', robotNow()));
    const toasts = await D.mount(M.createElement(M.ToastHost));
    await clearToasts(); // those of the tests before
    const page = await D.mount(el);
    pages.push(toasts, page);
    await inAct(() => button(page, /^\s*STOP\s*$/).click());
    await drop(sock);
    await inAct(() => wait(300));
    const said = D.win.document.body.textContent;
    assert.match(said, /The robot did not confirm STOP/);
    assert.doesNotMatch(said, /STOP failed|Could not stop|could not stop/);
    for (const x of pages.splice(0)) await x.unmount();
    await inAct(() => M.useRobot.getState().disconnect());
  }
});

for (const host of Object.keys(HOSTS)) {
  test(`${host}: a refused STOP is said once in the run view`, async () => {
    const { sock } = await timedRun(host);
    await inAct(() => D.key(' '));
    await stopsOut(sock);
    await answer(sock, false);
    await inAct(() => wait(200));
    const text = D.win.document.querySelector('[data-run-overlay]').textContent;
    assert.equal(text.match(/Press STOP on the Driver Station/g)?.length, 1, text);
    assert.doesNotMatch(text, /did not confirm STOP/);
  });
}

test('Autos & Field: the run view shows a STOP that was not confirmed, in place of "Stopping."', async () => {
  await timedRun('Autos & Field');
  await inAct(() => D.key(' '));
  const note = () => D.win.document.querySelector('[data-run-overlay] .ro-stop-note')?.textContent ?? '';
  for (let i = 0; i < 60 && !note(); i++) await inAct(() => wait(100));
  assert.match(note(), /Press STOP on the Driver Station now\./);
  assert.doesNotMatch(D.win.document.querySelector('[data-run-overlay]').textContent, /Stopping\./);
});
