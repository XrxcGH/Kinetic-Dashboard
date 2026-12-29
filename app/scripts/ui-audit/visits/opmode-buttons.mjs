import fs from 'node:fs';
import path from 'node:path';
import { results, SHOTS } from '../run.mjs';
import { slug } from '../util.mjs';
import { closeDialogs, dismissToasts, settle, step } from '../screen.mjs';

/** The group with INIT, START, and STOP on each page that has one (the Dashboard card has a fixed size). */
const GROUPS = { autos: '.sp-steps', driver: '.ds-actions', testday: '.td-side-actions' };
/** Phones, narrower than Kinetic's own window can be, but a browser can; then narrow and wide windows. */
const WIDTHS = [[320, 360], [400, 480], [640, 1000], [1100, 1366, 1536]]; // each group is a step of its own: its time is limited
const LONG = 'Extremely Long Autonomous Name For The Left Side With Five Samples And A Park At The End';

/**
 * INIT, START, and STOP from a phone to a laptop (deep combos at the m size).  A second press must land on the same
 * button, so none of them may move on the screen by a pixel, with the page scrolled, between stopped, INIT, and running,
 * with a short and a long name, and with "Use" for an OpMode from elsewhere, and while a message opens or closes (`opmode-buttons-move`).  In the connection bar, STOP is whole and nothing lies over a button,
 * also with a recording (`connbar-cut`).  The states are set in this page only: the simulator runs nothing.  A robot that
 * sends no battery gets a made-up one, because its words change with the state ("under load").
 */
export async function visitOpModeButtons(page, combo, p) {
  const group = GROUPS[p.id];
  if (!group || !combo.deep || combo.size !== 'm' || combo.scale !== 1 || combo.conn !== 'connected' || combo.run) return;
  for (const widths of WIDTHS) await visitWidths(page, combo, p, group, widths);
}

async function visitWidths(page, combo, p, group, widths) {
  const state = `INIT, START, and STOP at ${widths.join(' and ')} px`;
  await step(combo, p, state, async () => {
    const size = { width: combo.vw, height: combo.vh, deviceScaleFactor: 1 };
    const findings = [];
    let shot = null;
    await closeDialogs(page);
    await dismissToasts(page);
    await page.evaluate(async () => {
      const [{ useRobot }, { useRecorder }, guard, { useRunSession }, { notify }, { claimAutoStop }] = await Promise.all([import('/src/robot/store.ts'), import('/src/robot/recorder.ts'), import('/src/robot/initGuard.ts'), import('/src/tuning/runSettings.ts'), import('/src/components/toast.tsx'), import('/src/robot/autoStop.ts')]);
      const was = { robot: { opModes: useRobot.getState().opModes, opModeState: useRobot.getState().opModeState }, rec: { recording: useRecorder.getState().recording, startedAt: useRecorder.getState().startedAt } };
      let ts = was.robot.opModeState?.ts ?? 0;
      const { practicedThisSession } = useRunSession.getState();
      useRunSession.setState({ practicedThisSession: true }); // so that "Start in 5 s" is on: it must never be where STOP was
      const { topics, values } = useRobot.getState();
      const battery = 'Robot/Battery';
      const madeUp = !Object.values(topics).some((t) => t.name === battery || t.meta?.role === 'batteryVolts');
      if (madeUp) {
        Object.assign(was.robot, { topics, values });
        useRobot.setState({ topics: { ...topics, [battery]: { name: battery, type: 'double', writable: false } }, values: { ...values, [battery]: 12.9 } });
      }
      const release = claimAutoStop(); // the robot clock is far on: the automatic STOP would end every RUNNING and say so
      window.__auditOpMode = {
        list: (names) => useRobot.setState({ opModes: names.map((name) => ({ name, flavor: 'AUTONOMOUS', group: '' })) }),
        set: (st, name) => useRobot.setState({ opModeState: { t: 'opmodeState', name: name ?? '$Stop$Robot$', state: st, ts: ++ts } }),
        pick: guard.pickOpMode,
        say: (text, stop) => void notify(text, 'err', { title: 'Audit', timeoutMs: 0, stop }),
        rec: (on) => useRecorder.setState(on ? { recording: true, startedAt: Date.now() - 600000 } : was.rec),
        restore: () => {
          release();
          guard.pickOpMode('');
          useRunSession.setState({ practicedThisSession });
          useRobot.setState(was.robot);
          useRecorder.setState(was.rec);
        },
      };
    });
    const call = (fn, ...args) => page.evaluate((f, a) => window.__auditOpMode[f](...a), fn, args);
    const look = () =>
      page.evaluate((sel) => {
        const g = document.querySelector(sel);
        const at = {};
        for (const b of g?.querySelectorAll('button') ?? []) {
          const word = /^\W*(INIT|START|STOP)\b/.exec(b.innerText)?.[1];
          const r = b.getBoundingClientRect();
          if (word) at[word] = [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(', ');
        }
        const cut = [];
        for (const b of document.querySelectorAll('.connbar button')) {
          const r = b.getBoundingClientRect();
          if (!r.width) continue;
          const name = (b.getAttribute('aria-label') || b.innerText).trim();
          const free = [r.left + 2, (r.left + r.right) / 2, r.right - 2].every((x) => b.contains(document.elementFromPoint(x, (r.top + r.bottom) / 2)));
          if (!free || b.scrollWidth > b.clientWidth + 1) cut.push({ name, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } });
        }
        return { at, cut };
      }, group);
    const add = async (check, sel, text, detail, rect = { x: 0, y: 0, w: 0, h: 0 }) => {
      if (!shot) {
        shot = path.join(SHOTS, combo.id, `${p.id}__${slug(state)}.png`);
        fs.mkdirSync(path.dirname(shot), { recursive: true });
        await page.screenshot({ path: shot });
      }
      findings.push({ check, sev: 3, sel, ctx: state, text, rect, detail, data: {}, shell: sel === '.connbar', shot });
    };
    try {
      await call('list', ['Auto Blue', 'Auto Red', LONG]);
      for (const width of widths) {
        await page.setViewport({ ...size, width, height: 740 });
        await call('pick', '');
        const first = {};
        // On the screen, with the page scrolled: the browser can scroll it when a text beside the buttons grows.
        await call('set', 'STOPPED');
        await dismissToasts(page);
        await settle(page, 200);
        await page.evaluate((sel) => document.querySelector(`${sel} .btn.stop`)?.scrollIntoView({ block: 'center' }), group);
        const cutSeen = new Set();
        const moved = new Set();
        for (const [st, name, pick] of [['STOPPED'], ['INIT', 'Auto Blue'], ['RUNNING', 'Auto Blue'], ['INIT', LONG], ['RUNNING', LONG], ['STOPPED'], ['INIT', 'Auto Red', 'Auto Blue'], ['INIT', LONG, 'Auto Blue'], ['RUNNING', 'Auto Blue', 'Auto Blue'], ['INIT', 'Auto Red', 'Auto Blue'], ['STOPPED']]) {
          await call('rec', !!pick);
          if (pick) await call('pick', pick);
          await call('set', st, name);
          await settle(page, 200);
          const { at, cut } = await look();
          if (!at.STOP) throw new Error(`No STOP in ${group}`);
          const when = `${width} px, ${st}${name ? ` ${name.slice(0, 20)}` : ''}${pick ? ', another one picked, recording' : ''}`;
          for (const [word, pos] of Object.entries(at)) {
            first[word] ??= pos;
            if (first[word] === pos || moved.has(word)) continue;
            moved.add(word);
            await add('opmode-buttons-move', group, word, `${word} moves at ${when}: left, top, width, height ${first[word]} -> ${pos}`);
          }
          for (const c of cut) {
            if (cutSeen.has(c.name)) continue;
            cutSeen.add(c.name);
            await add('connbar-cut', '.connbar', c.name, `"${c.name}" in the connection bar is cut or covered at ${when}`, c.rect);
          }
        }
        // A message is open at INIT, closes, and a STOP that did not work comes: at the end of the page, where a page
        // that gets taller or shorter scrolls.
        await call('pick', '');
        await settle(page, 1100); // the messages are back in their lane
        await call('say', 'A message');
        await settle(page, 400);
        await page.evaluate((sel) => {
          for (let e = document.querySelector(`${sel} .btn.stop`); e; e = e.parentElement) if (getComputedStyle(e).overflowY !== 'visible') e.scrollTop = e.scrollHeight;
        }, group);
        const { at: before } = await look();
        const after = async (when) => {
          await settle(page, 300);
          const { at } = await look();
          for (const word of ['INIT', 'START', 'STOP']) {
            if (!before[word] || !at[word] || before[word] === at[word]) continue;
            await add('opmode-buttons-move', group, word, `${word} moves at ${width} px, ${when}: left, top, width, height ${before[word]} -> ${at[word]}`);
          }
        };
        await call('set', 'INIT', 'Auto Blue');
        await after('INIT with an open message');
        await dismissToasts(page);
        await after('a message closes in INIT');
        await call('set', 'RUNNING', 'Auto Blue');
        await call('say', 'STOP did not work', true);
        await after('a message opens while running');
        const shown = await page.evaluate(() => document.querySelector('.toast-stack')?.textContent ?? '');
        if (!shown.includes('STOP did not work')) await add('opmode-buttons-move', '.toast-stack', 'STOP did not work', `At ${width} px, the message about STOP does not show, but "${shown}"`);
        await dismissToasts(page);
        await call('set', 'STOPPED');
      }
    } finally {
      await call('restore').catch(() => {});
      await page.setViewport(size);
      await settle(page, 300);
    }
    results.push({ combo: combo.label, comboId: combo.id, page: p.id, pageLabel: p.label, state, findings, stats: { ms: 0 }, shot, shotFlagged: shot });
  });
}