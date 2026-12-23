import fs from 'node:fs';
import path from 'node:path';
import { APP } from '../options.mjs';
import { ensureConnection } from '../browser.mjs';
import { capture, captureHere, closeDialogs, dismissToasts, goPage, scrollToEl, settle, step } from '../screen.mjs';
import { recordingViewer } from './recordings.mjs';

/**
 * Logs & Recordings, a recording with events in the deep combos: opens the fixture recording
 * app/tests/fixtures/logs/events-recording.jsonl through "Open file…" (the browser's file chooser), then (1) the viewer
 * with the Events list under the plot, (2) the Events list itself, and (3) the plot zoomed to an event after a click on
 * it (the clicked row selected).  Then the viewer is closed and the tab the page had is chosen again.
 */
export async function visitRecordingEvents(page, combo, p) {
  const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'events-recording.jsonl');
  if (!fs.existsSync(fixture)) return;
  const { clickTab, selectedTab, openFile, closeViewer } = recordingViewer(page);
  const before = await selectedTab();
  let opened = false;
  try {
    opened = await step(combo, p, 'Recording with events', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      const open = await page.evaluate(() => {
        const b = [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''));
        return !!b;
      });
      if (!open) throw new Error('No "Open file…" button on the Recordings tab');
      await openFile(fixture, '.rec-viewer .rec-events');
      await settle(page, 500);
      await capture(page, combo, p, 'Recording with events', { shotAlways: true });
    });
    if (!opened) return;
    await step(combo, p, 'Recording: Events list', async () => {
      await scrollToEl(page, '.rec-events');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Recording: Events list');
    });
    await step(combo, p, 'Recording: zoomed to an event', async () => {
      const ok = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.rec-events .rec-event-btn')];
        const b = rows.find((x) => /fell to/.test(x.textContent || '')) || rows[0];
        b?.focus();
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('The Events list has no rows');
      await page.waitForSelector('.rec-events .rec-event.on', { timeout: 3000 });
      await settle(page, 400);
      await scrollToEl(page, '.rec-plot-col');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: zoomed to an event');
    });
  } finally {
    if (opened) await closeViewer();
    if (before) await clickTab(before).catch(() => {});
  }
}

/**
 * Logs & Recordings, a practice match recording with marks of every kind, in the deep combos: opens
 * app/tests/fixtures/logs/practice-marks-recording.jsonl through "Open file…", then (1) the viewer with the marks and
 * the AUTO, Transition, and TELEOP bands on the plot and the legend over the Events list, (2) the legend with one kind
 * turned off from the keyboard (focus, Space), and (3) Replay, paused and moved into TELEOP with the keyboard (PageUp
 * on the scrubber): the replay bar with the match phase bands and the phase text, on the Logs page.  Then the replay is
 * ended and the Logs page's tab restored.
 */
export async function visitRecordingMarks(page, combo, p) {
  const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'practice-marks-recording.jsonl');
  if (!fs.existsSync(fixture)) return;
  const { clickTab, selectedTab, openFile, closeViewer } = recordingViewer(page);
  const before = await selectedTab();
  let opened = false;
  let replaying = false;
  try {
    opened = await step(combo, p, 'Recording with marks', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      await openFile(fixture, '.rec-viewer .rec-legend');
      await settle(page, 500);
      await scrollToEl(page, '.rec-plot-col');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording with marks');
    });
    if (!opened) return;
    await step(combo, p, 'Recording: legend with a kind hidden', async () => {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.rec-legend .rec-legend-item')].find((x) => /note/i.test(x.textContent || ''));
        b?.focus();
        return !!b;
      });
      if (!ok) throw new Error('The legend has no Note button');
      await page.keyboard.press('Space');
      await page.waitForSelector('.rec-legend .rec-legend-item[aria-pressed="false"]', { timeout: 3000 });
      await scrollToEl(page, '.rec-events');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Recording: legend with a kind hidden');
    });
    await step(combo, p, 'Replay bar: match phases', async () => {
      await page.evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /^\s*replay\s*$/i.test(x.textContent || ''))?.click());
      await page.waitForSelector('.replay-bar .replay-bands', { timeout: 8000 });
      replaying = true;
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('.replay-bar button')].find((x) => x.getAttribute('aria-label') === 'Pause');
        b?.click();
      });
      await dismissToasts(page);
      // back on the Logs page (the replay opens the Dashboard, whose widgets are not what this visit checks), then
      // into TELEOP from the keyboard, so the phase text shows beside the time
      await goPage(page, p);
      await page.focus('.replay-bar .replay-scrub');
      for (let i = 0; i < 5; i++) await page.keyboard.press('PageUp');
      await page.waitForSelector('.replay-bar .replay-phase', { timeout: 3000 });
      await settle(page, 400);
      await captureHere(page, combo, p, 'Replay bar: match phases');
    });
  } finally {
    if (replaying) {
      await page.evaluate(() => [...document.querySelectorAll('.replay-bar button')].find((x) => /exit replay/i.test(x.textContent || ''))?.click()).catch(() => {});
      await settle(page, 300);
      await goPage(page, p).catch(() => {});
      await ensureConnection(page, combo).catch(() => {});
    }
    if (opened) await closeViewer();
    if (before) await clickTab(before).catch(() => {});
  }
}

/**
 * Logs & Recordings, the Model check under a recording, in the deep
 * combos: opens app/tests/fixtures/logs/model-check-recording.jsonl (a lift and a flywheel with their gains, and a Wi-Fi
 * gap) through "Open file…", then (1) the Model check with both mechanisms' verdicts, (2) the first one's replay plot
 * after "Show the replay", and then opens model-check-changed.jsonl (the same gains a day later, the mechanisms changed)
 * for (3) "Something changed: re-run Measure automatically" against the first session. Each viewer is closed and the
 * page's tab restored. The panel shows only with a recording loaded, so the visit fails when `.rec-model` is missing.
 */
export async function visitModelCheck(page, combo, p) {
  const day1 = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-recording.jsonl');
  const day2 = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-changed.jsonl');
  if (!fs.existsSync(day1) || !fs.existsSync(day2)) return;
  const { clickTab, selectedTab, openFile, closeViewer } = recordingViewer(page);
  const openRecording = async (file) => {
    await closeDialogs(page);
    if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
    await settle(page, 300);
    await openFile(file, '.rec-viewer .rec-model .rec-model-row');
    await settle(page, 500);
  };
  const before = await selectedTab();
  try {
    const opened = await step(combo, p, 'Recording: Model check', async () => {
      await openRecording(day1);
      const rows = await page.evaluate(() => document.querySelectorAll('.rec-model .rec-model-row').length);
      if (rows < 2) throw new Error(`The Model check shows ${rows} mechanisms; the fixture has 2`);
      await scrollToEl(page, '.rec-model');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Recording: Model check');
    });
    if (!opened) return;
    await step(combo, p, 'Model check: replay plot', async () => {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.rec-model .rec-model-row button')].find((x) => /show the replay/i.test(x.textContent || ''));
        b?.focus();
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('No "Show the replay" button in the Model check');
      await page.waitForSelector('.rec-model .rec-model-row button[aria-expanded="true"]', { timeout: 3000 });
      await page.waitForSelector('.rec-model .rec-plot-wrap canvas', { timeout: 5000 });
      await settle(page, 500);
      await scrollToEl(page, '.rec-model');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Model check: replay plot');
    });
    await closeViewer();
    await step(combo, p, 'Model check: something changed', async () => {
      await openRecording(day2);
      await page.waitForFunction(() => /Something changed/.test(document.querySelector('.rec-model')?.textContent || ''), { timeout: 5000 });
      await scrollToEl(page, '.rec-model');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Model check: something changed');
    });
  } finally {
    // closed whether or not a step failed after the file opened (a no-op without a viewer)
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}

/**
 * Logs & Recordings, "Analyze step" and "Compare runs" under a recording,
 * in the deep combos: opens app/tests/fixtures/logs/model-check-recording.jsonl (a lift and a flywheel with setpoint
 * steps) through "Open file…", then (1) the step table and the plot of a step, (2) Compare runs aligned at the step with
 * the compare table, (3) the lift with START picked (1 OpMode run: the "needs at least 2" words). The viewer is closed
 * after, and the page's tab restored. The panel shows only with a recording loaded, so the visit fails when `.rec-step`
 * is missing.
 */
export async function visitStepAnalysis(page, combo, p) {
  const file = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-recording.jsonl');
  if (!fs.existsSync(file)) return;
  const { clickTab, selectedTab, openFile, closeViewer } = recordingViewer(page);
  const press = (label) =>
    page.evaluate((l) => {
      const b = [...document.querySelectorAll('.rec-step button')].find((x) => (x.textContent || '').trim().endsWith(l));
      b?.focus();
      b?.click();
      return !!b;
    }, label);
  const before = await selectedTab();
  try {
    const opened = await step(combo, p, 'Recording: Analyze step', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      await openFile(file, '.rec-viewer .rec-step');
      if (!(await press('Analyze step'))) throw new Error('No "Analyze step" button');
      await page.waitForSelector('.rec-step table tbody tr', { timeout: 3000 });
      await page.waitForSelector('.rec-step .rec-plot-wrap canvas', { timeout: 5000 });
      // the second step of the table
      await page.evaluate(() => document.querySelectorAll('.rec-step table tbody tr button')[1]?.click());
      await settle(page, 500);
      await scrollToEl(page, '.rec-step');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Analyze step');
    });
    if (!opened) return;
    await step(combo, p, 'Recording: Compare runs', async () => {
      await press('Hide step stats');
      if (!(await press('Compare runs'))) throw new Error('No "Compare runs" button');
      await page.waitForSelector('.rec-step [role="radiogroup"]', { timeout: 3000 });
      await page.waitForSelector('.rec-step .rec-plot-wrap canvas', { timeout: 5000 });
      await settle(page, 500);
      await scrollToEl(page, '.rec-step');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Compare runs');
    });
    await step(combo, p, 'Compare runs: Lift at START', async () => {
      await page.select('.rec-step select', 'Lift');
      await settle(page, 200);
      await page.evaluate(() => [...document.querySelectorAll('.rec-step [role="radiogroup"] input')][1]?.click());
      await settle(page, 400);
      await scrollToEl(page, '.rec-step');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Compare runs: Lift at START');
    });
  } finally {
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}

/**
 * Logs & Recordings, the vision fusion Replay what-if under a recording, in the
 * deep combos: opens app/tests/fixtures/logs/fusion-replay-recording.jsonl (a simulator run with the actual pose, a
 * bump with JUMP frames and recovery, and the robot's own estimator) through "Open file…", then (1) the what-if open
 * with the starting settings (the summary with the position error and NEES, the counts table, the field paths, and the
 * error plot), (2) the chi-square gate at 99% with vision std devs of 1 in (the gate's row and the JUMP recovery line),
 * and (3) More settings open. The viewer is closed after, and the page's tab restored. The section shows only with a
 * recording that has a camera pose, so the visit fails when `.rec-fusion` is missing.
 */
export async function visitFusionReplay(page, combo, p) {
  const file = path.join(APP, 'tests', 'fixtures', 'logs', 'fusion-replay-recording.jsonl');
  if (!fs.existsSync(file)) return;
  const { clickTab, selectedTab, openFile, closeViewer } = recordingViewer(page);
  const press = (label) =>
    page.evaluate((l) => {
      const b = [...document.querySelectorAll('.rec-fusion button')].find((x) => (x.textContent || '').trim().endsWith(l));
      b?.focus();
      b?.click();
      return !!b;
    }, label);
  /** Types a value into the field labeled `label` in the fieldset with legend `group`, then Enter (NumberInput commits). */
  const typeInto = async (group, label, value) => {
    const handle = await page.evaluateHandle(
      (g, l) => {
        const set = [...document.querySelectorAll('.rec-fusion fieldset')].find((f) => f.querySelector('legend')?.textContent?.trim() === g);
        const field = [...(set?.querySelectorAll('.rec-fusion-field') ?? [])].find((f) => f.querySelector('span')?.textContent?.trim() === l);
        return field?.querySelector('input') ?? null;
      },
      group,
      label,
    );
    const input = handle.asElement();
    if (!input) throw new Error(`No "${label}" field under ${group}`);
    await input.click({ clickCount: 3 });
    await page.keyboard.type(String(value));
    await page.keyboard.press('Enter');
  };
  const before = await selectedTab();
  try {
    const opened = await step(combo, p, 'Recording: Replay what-if', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      await openFile(file, '.rec-viewer .rec-fusion');
      if (!(await press('Open the what-if'))) throw new Error('No "Open the what-if" button');
      await page.waitForSelector('.rec-fusion .rec-fusion-counts tbody tr', { timeout: 5000 });
      await page.waitForSelector('.rec-fusion .rec-plot-wrap canvas', { timeout: 5000 });
      const text = await page.evaluate(() => document.querySelector('.rec-fusion')?.textContent || '');
      if (!/NEES/.test(text)) throw new Error('The what-if has no NEES line for the simulator recording');
      if (!/By JUMP recovery/.test(text)) throw new Error('The counts table has no JUMP recovery line');
      await settle(page, 400);
      await scrollToEl(page, '.rec-fusion');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Replay what-if');
    });
    if (!opened) return;
    await step(combo, p, 'Replay what-if: chi-square gate', async () => {
      const sel = await page.evaluate(() => {
        const s = [...document.querySelectorAll('.rec-fusion select')].find((x) => /chi-square/i.test(x.closest('.rec-fusion-field')?.textContent || ''));
        if (s) s.setAttribute('data-audit-gate', '1');
        return !!s;
      });
      if (!sel) throw new Error('No chi-square gate picker');
      await page.select('.rec-fusion select[data-audit-gate="1"]', '11.345');
      await typeInto('Vision std devs', 'X (in)', 1);
      await typeInto('Vision std devs', 'Y (in)', 1);
      await page.waitForFunction(() => /Chi-square gate/.test(document.querySelector('.rec-fusion-counts')?.textContent || ''), { timeout: 3000 });
      await settle(page, 400);
      await scrollToEl(page, '.rec-fusion');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Replay what-if: chi-square gate');
    });
    await step(combo, p, 'Replay what-if: more settings', async () => {
      if (!(await press('More settings'))) throw new Error('No "More settings" button');
      await page.waitForFunction(() => [...document.querySelectorAll('.rec-fusion-settings button')].some((b) => /Fewer settings/.test(b.textContent || '')), { timeout: 3000 });
      await settle(page, 300);
      await scrollToEl(page, '.rec-fusion-settings');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Replay what-if: more settings');
    });
  } finally {
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}

/**
 * Logs > Recordings, the Statistics view under a recording, in the deep combos: opens the Model
 * check fixture (a lift and a flywheel with measured and setpoint topics), checks that the view picked a measured topic
 * against its setpoint and drew the stats table and the histogram, then switches to |Error| and turns on the angle
 * wrap (with its units picker, since the fixture's topics are not angles), capturing each state.
 */
export async function visitRecordingStatistics(page, combo, p) {
  const file = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-recording.jsonl');
  if (!fs.existsSync(file)) return;
  const { clickTab, selectedTab, openFile, closeViewer } = recordingViewer(page);
  const before = await selectedTab();
  try {
    const opened = await step(combo, p, 'Recording: Statistics', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      await openFile(file, '.rec-viewer .rec-stats .rec-stats-table tbody tr');
      await page.waitForSelector('.rec-stats .rec-stats-hist-plot canvas', { timeout: 5000 });
      const picked = await page.evaluate(() => [...document.querySelectorAll('.rec-stats select')].map((s) => s.value));
      if (!/Measured$/.test(picked[0] || '') || !/Setpoint$/.test(picked[1] || '')) throw new Error(`The Statistics view opened with ${picked.join(' and ')}, not a measured topic and its setpoint`);
      await settle(page, 400);
      await scrollToEl(page, '.rec-stats');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Statistics');
    });
    if (!opened) return;
    await step(combo, p, 'Statistics: |Error| and angle wrap', async () => {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.rec-stats [role="radiogroup"] button')].find((x) => (x.textContent || '').trim() === '|Error|');
        b?.click();
        const box = document.querySelector('.rec-stats .rec-stats-wrap input[type="checkbox"]');
        box?.click();
        return !!b && !!box;
      });
      if (!ok) throw new Error('No |Error| choice or angle-wrap toggle in the Statistics view');
      await page.waitForFunction(() => /Angle units/.test([...document.querySelectorAll('.rec-stats [role="radiogroup"]')].map((g) => g.getAttribute('aria-label')).join(' ')), { timeout: 3000 });
      await settle(page, 400);
      await scrollToEl(page, '.rec-stats');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Statistics: |Error| and angle wrap');
    });
  } finally {
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}
