import fs from 'node:fs';
import path from 'node:path';
import { results, SHOTS } from '../run.mjs';
import { sleep, slug } from '../util.mjs';
import { closeDialogs, dismissToasts, goPage, settle, step } from '../screen.mjs';

/** The groups with INIT, START, and STOP on each page that has them (the Dashboard card has a fixed size). */
const GROUPS = { autos: '.sp-steps', driver: '.ds-actions', testday: '.td-side-actions, .testday-opmode', shooter: '[data-shooter-opmodes-menu] [role="group"]' };
/** Width, height, and UI scale: phones, narrower than Kinetic's own window can be, but a browser can; then windows. */
const SIZES = [
  [320, 640], [360, 640], [400, 800], [480, 800], [640, 740], [911, 512], [1000, 640], [1024, 640], [1093, 614], [1152, 720], [1200, 740], [1280, 720], [1366, 768], [1536, 864], [1920, 1080],
  [480, 960, 1.5], [1000, 640, 1.5], [1366, 768, 1.5],
];
const LONG = 'Extremely Long Autonomous Name For The Left Side With Five Samples And A Park At The End';
const NAMES = ['Auto Blue', 'Auto Red', 'Blue Near Auto', 'Red Far Auto', 'Intake Test', 'Drive Test', 'Flywheel Tuner', 'Vision Check', LONG];

/** Test Day: steps that name OpModes, and one that shows a telemetry value while it is selected. */
const TD_TITLE = 'OpMode steps (audit)';
const TD_MD = [`# ${TD_TITLE}`, '', '## 1. Steps', '', '- [ ] **1.1** Look at the robot', ...['Auto Blue', 'Blue Near Auto', 'Red Far Auto', 'Intake Test'].map((n, i) => `- [ ] **1.${i + 2}** Run "${n}" and read "Shot speed"`), ''].join('\n');

/**
 * INIT, START, and STOP from a phone to a laptop, and at 150 % (deep combos at the m size).  A second press must land on
 * the same button, so no button of a group and no STOP of the connection bar may move by a pixel or go away
 * (`opmode-buttons-move`), and a STOP that was whole in view stays so (`opmode-stop-hidden`): stopped, in INIT, running,
 * with the link lost, and back, with a short and a long name, with "Use" for an OpMode from elsewhere, and with no, one,
 * and two messages, which come and go.  Once with STOP in the middle of the page, and once at the end of the page, where
 * a page that gets taller or shorter scrolls.  On OpMode Control, STOP is whole without scrolling.  In the connection bar, every
 * button is whole, also with a recording (`connbar-cut`).  The states are set in this page only: the simulator runs
 * nothing.  A robot that sends no battery gets a made-up one, because its words change with the state ("under load").
 */
export async function visitOpModeButtons(page, combo, p) {
  const group = GROUPS[p.id];
  if (!group || !combo.deep || combo.size !== 'm' || combo.scale !== 1 || combo.conn !== 'connected' || combo.run) return;
  if (p.id === 'testday') await openSteps(page, p, TD_MD);
  try {
    for (const size of SIZES) await visitSize(page, combo, p, group, size);
  } finally {
    if (p.id === 'testday') await openSteps(page, p, null).catch(() => {});
  }
}

/** Closes every message; the one line shows one or two at a time. */
async function closeAll(page) {
  for (let i = 0; i < 8 && (await dismissToasts(page)); i++) await sleep(230);
}

/** Opens `md` as an unsaved checklist, or closes it. */
async function openSteps(page, p, md) {
  await page.evaluate(
    (title, text) => {
      localStorage.removeItem(`kinetic.testday.session.${title}`);
      sessionStorage.removeItem('kinetic.testday.unsavedName');
      if (text) sessionStorage.setItem('kinetic.testday.unsaved', text);
      else sessionStorage.removeItem('kinetic.testday.unsaved');
    },
    TD_TITLE,
    md,
  );
  await goPage(page, { id: 'dashboard', label: 'Dashboard' });
  await goPage(page, p);
}

/** In the page: sets the robot's state there, and measures the buttons. */
async function install(page) {
  await page.evaluate(async () => {
    const [{ useRobot }, { useRecorder }, guard, { useRunSession }, { notify }, { claimAutoStop }, ui] = await Promise.all(
      ['/src/robot/store.ts', '/src/robot/recorder.ts', '/src/robot/initGuard.ts', '/src/tuning/runSettings.ts', '/src/components/toast.tsx', '/src/robot/autoStop.ts', '/src/lib/uiScale.ts'].map((m) => import(m)),
    );
    const { opModes, opModeState, telemetry, status, topics, values, connectedSince } = useRobot.getState();
    const { recording, startedAt } = useRecorder.getState();
    let ts = opModeState?.ts ?? 0;
    const { practicedThisSession } = useRunSession.getState();
    useRunSession.setState({ practicedThisSession: true }); // so that "Start in 5 s" is on: it must never be where STOP was
    const battery = 'Robot/Battery';
    const madeUp = !Object.values(topics).some((t) => t.name === battery || t.meta?.role === 'batteryVolts');
    if (madeUp) useRobot.setState({ topics: { ...topics, [battery]: { name: battery, type: 'double', writable: false } }, values: { ...values, [battery]: 12.9 } });
    const still = document.head.appendChild(document.createElement('style')); // where things end up, not the way there
    still.textContent = '*, ::before, ::after { transition: none !important; animation: none !important; }';
    const release = claimAutoStop(); // the robot clock is far on: the automatic STOP would end every RUNNING and say so
    const whole = (el, clip) => {
      const r = el.getBoundingClientRect();
      if (clip && (r.top < clip.top - 0.5 || r.bottom > clip.bottom + 0.5)) return false;
      const d = 7 * ui.useUiScale.getState().cssZoom; // inside the round corners
      const xs = [r.left + d, (r.left + r.right) / 2, r.right - d];
      return [r.top + d, (r.top + r.bottom) / 2, r.bottom - d].every((y) =>
        xs.every((x) => {
          const at = document.elementFromPoint(x, y);
          // Test Day in a narrow window: the question about an OpMode from elsewhere lies over the lower edge of the steps.
          return at?.closest('button') === el || !!at?.closest('.td-swap-bar');
        }),
      );
    };
    window.__auditOpMode = {
      list: (names) => useRobot.setState({ opModes: names.map((name) => ({ name, flavor: 'AUTONOMOUS', group: '' })) }),
      set: (st, name) => {
        const lost = st === 'LINK LOST';
        const none = lost || st === 'LINK BACK'; // the robot has not reported its OpMode yet
        const items = st === 'RUNNING' ? ['Shot speed', 'Loop time', 'Pose', 'Heading', 'Flywheel', 'Intake', 'Arm'].map((k) => ({ k, v: '3 of 4, with a text that is longer than the panel is wide' })) : [];
        useRobot.setState({ status: lost ? 'reconnecting' : 'connected', opModeState: none ? null : { t: 'opmodeState', name: name ?? '$Stop$Robot$', state: st, ts: ++ts }, telemetry: { t: 'telemetry', ts, items } });
      },
      pick: guard.pickOpMode,
      say: (text, kind, stop) => void notify(text, kind, { title: 'Audit', timeoutMs: 0, stop }),
      rec: (on) => useRecorder.setState(on ? { recording: true, startedAt: Date.now() - 600000 } : { recording, startedAt }),
      scale: (s) => ui.setUiScale(s),
      /** The buttons of the groups and the bar's STOP: { key: { pos, whole, inView } }, and what the bar cuts. */
      look: (sel) => {
        const at = {};
        const clip = document.querySelector('main.page')?.getBoundingClientRect();
        const note = (key, el, within) => {
          const r = el.getBoundingClientRect();
          const box = within ?? { top: 0, bottom: innerHeight };
          if (r.width) at[key] = { inView: r.bottom > box.top && r.top < box.bottom, pos: [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 2) / 2).join(', '), whole: !/STOP$/.test(key) || whole(el, within) };
        };
        document.querySelectorAll(sel).forEach((g, i) => {
          for (const b of g.querySelectorAll('button')) {
            const word = /^\W*(INIT|START|STOP)\b/.exec(b.innerText)?.[1];
            if (word) note(`${i ? `group ${i + 1}, ` : ''}${word}`, b, clip);
          }
        });
        const bar = document.querySelector('.connbar :is(.connbar-stop, .connbar-stop-off)');
        if (bar) note('connection bar STOP', bar);
        const cut = [];
        for (const b of document.querySelectorAll('.connbar button')) {
          const r = b.getBoundingClientRect();
          if (!r.width) continue;
          const free = [r.left + 2, (r.left + r.right) / 2, r.right - 2].every((x) => b.contains(document.elementFromPoint(x, (r.top + r.bottom) / 2)));
          if (!free || b.scrollWidth > b.clientWidth + 1) cut.push({ name: (b.getAttribute('aria-label') || b.innerText).trim(), rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } });
        }
        return { at, cut };
      },
      /** STOP of the first group (Test Day's steps: of the third) to the middle of the page; or the page to its end or its top. */
      scroll: (sel, to) => {
        const groups = [...document.querySelectorAll(sel)];
        const el = groups[Math.min(2, groups.length - 1)]?.querySelector('.btn.stop');
        if (to === 'middle') return el?.scrollIntoView({ block: 'center' });
        for (let e = el?.parentElement; e; e = e.parentElement) if (getComputedStyle(e).overflowY !== 'visible') e.scrollTop = to === 'end' ? e.scrollHeight : 0;
      },
      restore: () => {
        still.remove();
        release();
        guard.pickOpMode('');
        ui.setUiScale(1);
        useRunSession.setState({ practicedThisSession });
        useRobot.setState({ opModes, opModeState, telemetry, status, ...(madeUp ? { topics, values } : {}) });
        useRecorder.setState({ recording, startedAt });
        // Only the store's own link changes this.  A made-up 'connected' over a real loss ends the reconnect loop.
        const dropped = useRobot.getState().connectedSince !== connectedSince;
        if (dropped) useRobot.getState().connect();
        return dropped;
      },
    };
  });
}

/** What happens, one after the other: [state, OpMode, the one picked here (then also a recording), messages to say or 'close'].  No message is lost. */
const STATES = [
  ['STOPPED'],
  ['STOPPED', null, null, 'two'],
  ['INIT', 'Red Far Auto'],
  ['RUNNING', 'Red Far Auto'],
  ['RUNNING', 'Red Far Auto', null, 'close'],
  ['RUNNING', 'Red Far Auto', null, 'stop'],
  ['STOPPED'],
  ['STOPPED', null, null, 'close'],
  ['INIT', LONG],
  ['RUNNING', LONG],
  ['LINK LOST'],
  ['LINK BACK'],
  ['RUNNING', 'Auto Blue'],
  ['INIT', 'Auto Red', 'Auto Blue'],
  ['INIT', LONG, 'Auto Blue', 'two'],
  ['RUNNING', 'Auto Blue', 'Auto Blue', 'close'],
  ['STOPPED'],
];

async function visitSize(page, combo, p, group, [width, height, scale = 1]) {
  const name = `${width}x${height}${scale === 1 ? '' : ` at ${scale * 100} %`}`;
  const state = `INIT, START, and STOP at ${name}`;
  await step(combo, p, state, async () => {
    const size = { width: combo.vw, height: combo.vh, deviceScaleFactor: 1 };
    const findings = [];
    let shot = null;
    await closeDialogs(page);
    await closeAll(page);
    await install(page);
    const call = (fn, ...args) => page.evaluate((f, a) => window.__auditOpMode[f](...a), fn, args);
    const seen = new Set();
    const add = async (check, sel, text, detail, rect = { x: 0, y: 0, w: 0, h: 0 }) => {
      if (seen.has(`${check} ${text}`)) return; // the first time says it
      seen.add(`${check} ${text}`);
      if (!shot) {
        shot = path.join(SHOTS, combo.id, `${p.id}__${slug(state)}.png`);
        fs.mkdirSync(path.dirname(shot), { recursive: true });
        await page.screenshot({ path: shot });
      }
      findings.push({ check, sev: 3, sel, ctx: state, text, rect, detail, data: {}, shell: sel === '.connbar', shot });
    };
    try {
      await call('list', NAMES);
      await page.setViewport({ ...size, width, height });
      await page.mouse.move(0, 0); // a button lifts by a pixel under the pointer, and that is no move
      await call('scale', scale);
      if (p.id === 'shooter') {
        await settle(page, 200);
        await page.evaluate(() => document.querySelector('[data-shooter-opmodes]')?.click());
        await page.waitForSelector(group, { timeout: 3000 });
      }
      for (const place of p.id === 'driver' ? ['top', 'end'] : p.id === 'shooter' ? ['top'] : ['middle', 'end']) {
        await call('pick', '');
        await call('set', 'STOPPED');
        await closeAll(page);
        await settle(page, 300);
        await call('scroll', group, place);
        const first = {};
        for (const [st, op, pick, messages] of STATES) {
          await call('rec', !!pick);
          if (pick) await call('pick', pick);
          await call('set', st, op);
          if (messages === 'two') {
            await call('say', 'Expansion Hub 2 stopped responding. Check its cable, and look at the hub warnings on the Hardware page.', 'warn');
            await call('say', 'The robot uses the other alliance now. Pick yours in the connection bar.', 'info');
          } else if (messages === 'stop') await call('say', 'Press STOP on the Driver Station now. Kinetic could not stop the OpMode.', 'err', true);
          else if (messages === 'close') await closeAll(page);
          await settle(page, 60);
          const { at, cut } = await call('look', group);
          const when = `${name}, page at its ${place}, ${st}${op ? ` ${op.slice(0, 20)}` : ''}${pick ? ', another one picked, recording' : ''}${messages ? `, messages: ${messages}` : ''}`;
          if (!Object.keys(at).some((k) => k.endsWith('STOP') && k !== 'connection bar STOP')) throw new Error(`No STOP in ${group} at ${when}`);
          for (const [key, now] of Object.entries(at)) {
            const was = (first[key] ??= { ...now, when });
            const sel = key.startsWith('connection') ? '.connbar' : group;
            if (was.pos !== now.pos && (was.inView || now.inView)) await add('opmode-buttons-move', sel, key, `${key} moves at ${when}: left, top, width, height ${was.pos} -> ${now.pos}`);
            const always = sel === '.connbar' || (place === 'top' && p.id === 'driver');
            if (!now.whole && (always || was.whole)) await add('opmode-stop-hidden', sel, key, `${key} is not whole in view at ${when}: ${now.pos}`);
          }
          for (const key of Object.keys(first)) if (!at[key]) await add('opmode-buttons-move', key.startsWith('connection') ? '.connbar' : group, `${key} is gone`, `${key} is gone at ${when}; it was at ${first[key].pos}`);
          for (const c of cut) await add('connbar-cut', '.connbar', c.name, `"${c.name}" in the connection bar is cut or covered at ${when}`, c.rect);
          if (messages === 'stop') {
            const shown = await page.evaluate(() => {
              const el = [...document.querySelectorAll('.toast-stack .toast')].find((t) => t.textContent.includes('Press STOP on the Driver Station'));
              const r = el?.getBoundingClientRect();
              return !!r && r.height > 0 && el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2));
            });
            if (!shown) await add('opmode-stop-hidden', '.toast-stack', 'STOP did not work', `The message about a STOP that did not work does not show at ${when}`);
          }
        }
      }
    } finally {
      const dropped = await call('restore').catch(() => false);
      await closeAll(page);
      if (p.id === 'shooter') await page.evaluate(() => document.querySelector('[data-shooter-opmodes-menu]') && document.querySelector('[data-shooter-opmodes]')?.click());
      await page.setViewport(size);
      await settle(page, 300);
      if (dropped) throw new Error('The robot link dropped while this step showed made-up robot states');
    }
    results.push({ combo: combo.label, comboId: combo.id, page: p.id, pageLabel: p.label, state, findings, stats: { ms: 0 }, shot, shotFlagged: shot });
  });
}
