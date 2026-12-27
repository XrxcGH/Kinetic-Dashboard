import { runNotes } from '../run.mjs';
import { capture, captureHere, closeDialogs, scrollToEl, settle, step } from '../screen.mjs';

/**
 * The shot table with shot log data, on Shooter & Vision and on the Dashboard's Shot table card,
 * wherever the robot has a shot table (the simulator's SHOT_TABLE).  A made-up shot log and setup are seeded in this
 * browser profile's storage (nothing is sent to the robot): one distance ready to promote, one already in the table,
 * one that needs more shots, one that scores too low, and one with only shots from before the setup changed (stale),
 * plus a row captured on another wheel (its stale tag) and rows 1.2 V apart (the battery-spread warning).  Then the
 * line and curve fits over the chart, and the Hardware setup dialog.  The stored values are put back afterward.
 */
export async function visitShotTable(page, combo, p) {
  const findTable = (ms) =>
    page
      .waitForSelector('[data-shot-table]', { timeout: ms })
      .then((h) => h.evaluate((e) => e.getAttribute('data-shot-table')))
      .catch(() => null);
  // the Dashboard's own tabs (not the side panel's)
  const tabState = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      return { n: all.length, selected: all.findIndex((t) => t.getAttribute('aria-selected') === 'true') };
    });
  const clickTab = (ti) =>
    page.evaluate((i) => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      all[i]?.click();
    }, ti);
  let id = await findTable(p.id === 'dashboard' ? 1500 : 6000);
  // On the Dashboard the Shot table card may sit on another tab (the default layout puts it on Tuning): try each tab,
  // and choose the first one again afterward.
  let backTo = -1;
  let cardTab = id && p.id === 'dashboard' ? (await tabState()).selected : -1;
  if (!id && p.id === 'dashboard') {
    const tabs = await tabState();
    for (let t = 0; t < Math.min(tabs.n, 12) && !id; t++) {
      if (t === tabs.selected) continue;
      await clickTab(t);
      id = await findTable(1500);
      if (id) cardTab = t;
    }
    if (tabs.selected >= 0) {
      if (id) backTo = tabs.selected;
      else await clickTab(tabs.selected).catch(() => {});
    }
  }
  if (!id) {
    runNotes.add('The shot table steps (S36) ran only where the robot has a shot table (the simulator, connected).');
    return;
  }
  const KEYS = ['kinetic.shotSession', 'kinetic.shotTableMeta', 'kinetic.shooter.shotTable'];
  const saved = await page.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), KEYS);
  // Auto tabs may change the Dashboard's tab under the visit (an OpMode that ends goes back to Setup): find the card's
  // tab again before a step.  A card that is there and lacks a button still fails the step.
  const holdTab = async () => {
    if (cardTab < 0 || (await page.$('[data-shot-table]'))) return;
    await clickTab(cardTab);
    if (!(await findTable(3000))) throw new Error('The Shot table card is no longer on its tab');
  };
  const fitTo = async (label) => {
    await holdTab();
    const ok = await page.evaluate((l) => {
      const b = [...document.querySelectorAll('[data-shot-fit] [role="radiogroup"] button')].find((x) => x.textContent.trim() === l);
      b?.click();
      return !!b;
    }, label);
    if (!ok) throw new Error(`The fit switch has no ${label} button`);
  };
  try {
    await step(combo, p, 'Shot table: shot log seeded', async () => {
      await page.evaluate((tableId) => {
        const now = Date.now();
        const shots = [];
        // [distance in, target ticks/s, hits, misses, minutes ago, battery V]
        const groups = [
          [36.5, 1140, 9, 1, 30, 12.6], // ready: 9 of 10 since the setup change
          [24.5, 1000, 9, 1, 40, 12.8], // in the table already (row 1 has 1000 ticks/s)
          [45.0, 1265, 3, 2, 20, 12.4], // needs more shots
          [50.0, 1350, 5, 5, 10, 12.2], // scores too low
          [20.0, 950, 4, 2, 300, 13.1], // only before the setup changed: stale
        ];
        for (const [d, v, hits, misses, ago, volts] of groups) {
          for (let i = 0; i < hits + misses; i++) {
            const time = now - ago * 60000 + i * 1000;
            shots.push({ id: time, time, rangeIn: d + (i % 3) * 0.5 - 0.5, targetTps: v, tapedIn: null, result: i < hits ? 'score' : 'miss', note: '', batteryV: volts });
          }
        }
        localStorage.setItem('kinetic.shotSession', JSON.stringify(shots));
        const setup = { compression: '0.5 in', wheel: 'gray 72A', hood: '35°' };
        localStorage.setItem(
          'kinetic.shotTableMeta',
          JSON.stringify({
            [tableId]: {
              setup,
              setupAt: now - 120 * 60000,
              rows: {
                '24.0': { batteryV: 11.9, setup: { ...setup, wheel: 'green 60A' }, at: now - 400 * 60000 },
                '36.0': { batteryV: 13.1, setup, at: now - 60 * 60000 },
              },
            },
          }),
        );
      }, id);
      await holdTab();
      // the table reads its storage again every 1.5 s
      await page.waitForSelector('[data-shot-stale]', { timeout: 6000 });
      if (p.id === 'shooter') await page.waitForSelector('[data-shot-bin="ready"]', { timeout: 6000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Shot table: shot log seeded', { shotAlways: true });
    });
    for (const [label, state] of [
      ['Line', 'Shot table: line fit'],
      ['Curve', 'Shot table: curve fit'],
    ]) {
      await step(combo, p, state, async () => {
        await fitTo(label);
        await settle(page, 300);
        await scrollToEl(page, '[data-shot-fit]');
        await captureHere(page, combo, p, state);
      });
    }
    await step(combo, p, 'Shot table: hardware setup', async () => {
      await fitTo('Off');
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('[data-shot-table] .sp-toolbar button')].find((x) => x.textContent.trim() === 'Hardware');
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('The shot table has no Hardware button');
      await page.waitForSelector('[data-shot-setup]', { timeout: 3000 });
      await settle(page, 250);
      await capture(page, combo, p, 'Shot table: hardware setup', { shotAlways: true });
    });
  } finally {
    await closeDialogs(page);
    await page
      .evaluate((keys, vals) => keys.forEach((k, i) => (vals[i] == null ? localStorage.removeItem(k) : localStorage.setItem(k, vals[i]))), KEYS, saved)
      .catch(() => {});
    if (backTo >= 0) await clickTab(backTo).catch(() => {});
  }
}
