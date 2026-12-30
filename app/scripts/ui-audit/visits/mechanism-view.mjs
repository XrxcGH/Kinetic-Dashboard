import { log, runNotes } from '../run.mjs';
import { sleep } from '../util.mjs';
import { activeName, simOp, simState } from '../sim.mjs';
import { withOpModeLock } from '../opmode-lock.mjs';
import { CHECKS, ensureConnection } from '../browser.mjs';
import { capture, captureHere, closeDialogs, goPage, reload, scrollToEl, settle, step } from '../screen.mjs';

/**
 * The Mechanism view card, in the deep combos.  Dashboard: a "Mechanism
 * view" tab is added through the prelude's audit tab (the same reload visitTextInput uses) with three cards: every
 * mechanism the robot sends with the details strip, one mechanism at the minimum size, and app-only bars (scale and
 * offset, a servo track, a turret with a target topic, and a roller).  With the simulator
 * connected (sim started with --profile mechanisms), "Driver TeleOp" is started under the OpMode lock so the cards draw
 * the simulator's real lift and arm with their targets, error, AtTarget, and soft limits; the strip is checked with its
 * TELEOP window and another mechanism chosen, then the settings dialog.  Mechanisms: with the same OpMode running, a new
 * lift's Calibrate step shows the live view of the simulator's Lift.  Each state keeps a screenshot, and one log line
 * per combo names the states reached.  The OpMode is stopped, and the wizard's lift removed, at the end.
 */
const MECH_VIEW_TAB = {
  id: 'audit-mech-view',
  name: 'Mechanism view',
  widgets: [
    { id: 'audit-mv-all', type: 'mechanismView', title: 'Mechanisms', x: 0, y: 0, w: 8, h: 7, config: { items: null, window: 'last30', details: true } },
    { id: 'audit-mv-min', type: 'mechanismView', title: 'Lift', x: 8, y: 0, w: 3, h: 3, config: { items: [{ id: 'group:lift', source: 'group', ref: 'Lift' }], details: true } },
    {
      id: 'audit-mv-bind',
      type: 'mechanismView',
      title: 'Drawn bars',
      x: 8,
      y: 3,
      w: 4,
      h: 6,
      config: {
        items: [
          { id: 'bind:Lift/Measured:1', source: 'bind', ref: 'Lift/Measured', kind: 'servo', label: 'Lift as a servo', scale: 0.04, offset: 0, min: 0, max: 1 },
          { id: 'bind:Arm/Measured:1', source: 'bind', ref: 'Arm/Measured', kind: 'turret', label: 'Arm as a turret', units: 'deg', min: -90, max: 90, target: 'Arm/Setpoint' },
          { id: 'bind:Shooter/VelocityTps:1', source: 'bind', ref: 'Shooter/VelocityTps', kind: 'roller', label: 'Shooter as a roller', units: 'ticks/s' },
        ],
        details: false,
      },
    },
  ],
};
export async function visitMechanismView(page, combo, p) {
  const reached = [];
  const live = combo.conn === 'connected' && !combo.run;
  const tabSel = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tab"]')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith(n));
      t?.click();
      return !!t;
    }, name);
  // the TeleOp runs inside the OpMode lock (exclusive), so no other combo's page visit sees it
  const runTeleOp = (fn) =>
    withOpModeLock(async () => {
      const st = await simState();
      // only the mechanisms profile has the lift and arm these steps wait for; it alone lists "Kinetic Mechanism Tuning"
      // (KineticSim.opModeList), so on the demo simulator they are left to the mechanisms run (README)
      if (st && !(st.opmodes || []).some((o) => o.name === 'Kinetic Mechanism Tuning')) {
        runNotes.add('The mechanism view steps (S32) with real mechanisms need a simulator started with --profile mechanisms; this simulator has none, so they run in the separate mechanisms run (README, "Once with the mechanisms simulator").');
        return;
      }
      const op = (st?.opmodes || []).find((o) => o.name === 'Driver TeleOp') || (st?.opmodes || []).find((o) => o.flavor === 'TELEOP' && !/tester|tuning/i.test(o.name));
      if (!op || activeName(st?.state)) {
        runNotes.add('The mechanism view steps (S32) with real mechanisms ran only where the simulator was idle and has a TeleOp OpMode.');
        return;
      }
      let started = false;
      try {
        await simOp('init', op.name);
        started = true;
        await sleep(400);
        await simOp('start', op.name);
        await sleep(900);
        await fn();
      } finally {
        if (started) await simOp('stop', op.name).catch(() => {});
        await sleep(300);
      }
    }, page);
  if (p.id === 'dashboard') {
    const ok = await step(combo, p, 'Mechanism view tab', async () => {
      await closeDialogs(page);
      await page.evaluate((tab) => sessionStorage.setItem('kinetic.__auditAddTab', JSON.stringify(tab)), MECH_VIEW_TAB);
      await reload(page, combo, p, 'Mechanism view tab');
      await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
      await page.evaluate(CHECKS);
      await ensureConnection(page, combo);
      await goPage(page, p);
      await page.waitForFunction((n) => [...document.querySelectorAll('main.page [role="tab"]')].some((x) => (x.textContent || '').trim().startsWith(n)), { timeout: 8000 }, MECH_VIEW_TAB.name);
      if (!(await tabSel(MECH_VIEW_TAB.name))) throw new Error('The Mechanism view tab was not found after the reload');
      await page.waitForSelector('[data-widget-id="audit-mv-all"]', { timeout: 5000 });
      await settle(page, 400);
      await capture(page, combo, p, 'Mechanism view tab', { shotAlways: true });
      reached.push('tab');
    });
    if (ok && live) {
      await runTeleOp(async () => {
        const ran = await step(combo, p, 'Mechanism view: TeleOp running', async () => {
          // the Dashboard switches tabs when an OpMode starts: choose the view's tab again
          await tabSel(MECH_VIEW_TAB.name);
          await page.waitForSelector('[data-widget-id="audit-mv-all"] [data-mech-view-cell="group:lift"]', { timeout: 8000 });
          await page.waitForSelector('[data-widget-id="audit-mv-all"] [data-mech-view-details]', { timeout: 3000 });
          await settle(page, 1200);
          const kinds = await page.evaluate(() => [...document.querySelectorAll('[data-widget-id="audit-mv-all"] [data-mech-view-cell]')].map((c) => c.getAttribute('data-mech-view-kind')));
          if (!kinds.includes('lift') || !kinds.includes('arm')) throw new Error(`The view drew ${kinds.join(', ') || 'nothing'}; a lift and an arm expected from --profile mechanisms`);
          await capture(page, combo, p, 'Mechanism view: TeleOp running', { shotAlways: true });
          reached.push(`running (${kinds.join(', ')})`);
        });
        if (!ran) return;
        await step(combo, p, 'Mechanism view: TELEOP window, Arm details', async () => {
          const clicked = await page.evaluate(() => {
            const b = [...document.querySelectorAll('[data-widget-id="audit-mv-all"] [data-mech-view-details] [role="radiogroup"] button')].find((x) => x.textContent.trim() === 'TELEOP');
            b?.click();
            return !!b;
          });
          if (!clicked) throw new Error('The details strip has no TELEOP window');
          const sel = '[data-widget-id="audit-mv-all"] [data-mech-view-details] select';
          if (await page.$(sel)) await page.select(sel, 'group:arm');
          await settle(page, 700);
          await capture(page, combo, p, 'Mechanism view: TELEOP window, Arm details', { shotAlways: true });
          reached.push('details');
        });
        await step(combo, p, 'Mechanism view: settings', async () => {
          await page.click('[data-widget-id="audit-mv-all"] .wf-btn-settings');
          await page.waitForSelector('[aria-modal="true"] [data-mech-view-list]', { timeout: 3000 });
          await settle(page, 400);
          await capture(page, combo, p, 'Mechanism view: settings', { shotAlways: true });
          await closeDialogs(page);
          reached.push('settings');
        });
      });
    }
  }
  if (p.id === 'mechanisms' && live) {
    const click = (s) =>
      page.evaluate((x) => {
        const el = document.querySelector(x);
        if (!el || el.disabled) return false;
        el.click();
        return true;
      }, s);
    await runTeleOp(async () => {
      let made = false;
      try {
        await step(combo, p, 'Lift: Calibrate, live view', async () => {
          await goPage(page, p);
          if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
          await page.waitForSelector('[data-mech-body="type"]', { timeout: 5000 });
          if (!(await click('[data-mech-type="lift"] input'))) throw new Error('No Lift type card in the Type step');
          await settle(page, 150);
          if (!(await click('[data-mech-create]'))) throw new Error('"Create lift" is missing or disabled after picking Lift');
          made = true;
          await page.waitForSelector('[data-mech-body="devices"]', { timeout: 5000 });
          if (!(await click('[data-mech-step="calibrate"]'))) throw new Error('No "calibrate" step in the Mechanisms rail');
          await page.waitForSelector('[data-mech-live-view] [data-mech-view-cell="group:lift"]', { timeout: 8000 });
          await settle(page, 800);
          await scrollToEl(page, '[data-mech-live-view]');
          await captureHere(page, combo, p, 'Lift: Calibrate, live view');
          reached.push('calibrate live view');
        });
      } finally {
        if (made) {
          await click('[data-mech-step="type"]');
          await page.waitForSelector('[data-mech-remove]', { timeout: 3000 }).catch(() => {});
          if (await click('[data-mech-remove]')) {
            await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 }).catch(() => {});
            await page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup')?.click());
            await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 }).catch(() => {});
          }
        }
        await closeDialogs(page);
      }
    });
  }
  if (reached.length) log(`  ${combo.label} ${p.id}: mechanism view states reached: ${reached.join(', ')}`);
}
