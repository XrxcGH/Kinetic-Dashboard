import { sleep } from '../util.mjs';
import { activeName, simOp, simSet, simState } from '../sim.mjs';
import { withOpModeLock } from '../opmode-lock.mjs';
import { readPages } from '../combos.mjs';
import { capture, captureHere, closeDialogs, dismissToasts, goPage, scrollToEl, settle, step } from '../screen.mjs';

/**
 * Hardware page, Robot check card, in the deep combos after the quick
 * wins: (1) the card idle (the tester off); then, connected and idle, on the simulator under the OpMode lock (it starts
 * the Device Tester): (2) the card reading the simulator's IMU, touch sensor, and distance sensor (SimTesterSensors.java,
 * synthetic names), (3) the switch test running, then passed after Sim/Sensor/touch on and off, (4) the distance test
 * passed after Sim/Sensor/distance mm went from 300 to 80, (5) the IMU sign test running, then finished with Done (the
 * robot was not turned: "Try again"), (6) the drift test running, then its information, (7) the report with Save to Test
 * Day (into a made-up unsaved checklist with a robot-check step) and its toast; then, after the tester stops, (8) Test
 * Day shows that step's chip from the report.  The simulator's inputs go back to off and 300 mm, and the checklist, its
 * session, and the results are removed.  Generic names only.
 */
const RC_CARD = 'section[aria-label="Robot check"]';
const RC_TOUCH = 'Sim/Sensor/touch';
const RC_DISTANCE = 'Sim/Sensor/distance mm';
const RC_TD_UNSAVED = 'kinetic.testday.unsaved';
const RC_TD_TITLE = 'Robot check (audit)';
const RC_TD_MD = [`# ${RC_TD_TITLE}`, '', '## 1. Sensors', '', '- [ ] **1.1** The Robot check on the Hardware page passed this session', '  <!-- kinetic-check: robot-check -->', ''].join('\n');

export async function visitRobotCheck(page, combo, p) {
  await step(combo, p, 'Robot check: idle', async () => {
    await closeDialogs(page);
    if (!(await scrollToEl(page, RC_CARD))) throw new Error('The Robot check card is not on the Hardware page');
    await settle(page, 300);
    await captureHere(page, combo, p, 'Robot check: idle');
  });
  if (combo.conn !== 'connected' || combo.run) return;
  /** Clicks the button of one test whose screen-reader name starts with `start` ("Start", "Done"); false when it cannot. */
  const press = (test, start) =>
    page.evaluate(
      (card, t, l) => {
        const b = [...document.querySelectorAll(`${card} [data-rc-test="${t}"] button`)].find((x) => (x.getAttribute('aria-label') || '').startsWith(l));
        if (!b || b.disabled) return false;
        b.scrollIntoView({ block: 'center' });
        b.click();
        return true;
      },
      RC_CARD,
      test,
      start,
    );
  const result = (test, badge, timeout) => page.waitForSelector(`${RC_CARD} [data-rc-result="${test}"] .badge${badge}`, { timeout });
  const showTest = async (test) => {
    await page.evaluate((card, t) => document.querySelector(`${card} [data-rc-test="${t}"]`)?.scrollIntoView({ block: 'center' }), RC_CARD, test);
    await settle(page, 300);
  };
  let reported = false;
  await withOpModeLock(async () => {
    const st = await simState();
    const tester = (st?.opmodes || []).find((o) => /device tester/i.test(o.name));
    if (!tester || activeName(st?.state)) return; // an older simulator, or another OpMode runs: left alone
    let started = false;
    try {
      const ok = await step(combo, p, 'Robot check: reading sensors', async () => {
        await simSet(RC_TOUCH, false);
        await simSet(RC_DISTANCE, 300);
        await simOp('init', tester.name);
        started = true;
        await sleep(400);
        await simOp('start', tester.name);
        await page.waitForSelector(`${RC_CARD} [data-rc-status="on"]`, { timeout: 12000 });
        await page.waitForSelector(`${RC_CARD} [data-rc-sensor="distanceSensor"] [data-rc-reading="yes"]`, { timeout: 8000 });
        await scrollToEl(page, RC_CARD);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Robot check: reading sensors');
      });
      if (!ok) return;
      const imu = await page.evaluate((card) => document.querySelector(`${card} [data-rc-test^="imuSign:"]`)?.getAttribute('data-rc-test') ?? null, RC_CARD);
      const drift = imu ? imu.replace(/^imuSign:/, 'imuDrift:') : null;
      await step(combo, p, 'Robot check: switch test', async () => {
        if (!(await press('switch:touchSensor', 'Start'))) throw new Error('No enabled Start for the switch test on touchSensor');
        await result('switch:touchSensor', '.off', 3000);
        await showTest('switch:touchSensor');
        await captureHere(page, combo, p, 'Robot check: switch test running');
        await simSet(RC_TOUCH, true);
        await sleep(700);
        await simSet(RC_TOUCH, false);
        await result('switch:touchSensor', '.ok', 6000);
        await showTest('switch:touchSensor');
        await captureHere(page, combo, p, 'Robot check: switch test passed');
      });
      await step(combo, p, 'Robot check: distance test', async () => {
        if (!(await press('distance:distanceSensor', 'Start'))) throw new Error('No enabled Start for the distance test on distanceSensor');
        await sleep(400);
        await simSet(RC_DISTANCE, 80);
        await result('distance:distanceSensor', '.ok', 6000);
        await showTest('distance:distanceSensor');
        await captureHere(page, combo, p, 'Robot check: distance test passed');
      });
      if (imu) {
        // A stalled IMU step leaves its test running (step() does not cancel it), so the drift Start stays disabled;
        // skip the drift step then instead of logging a second error for the same stall.
        const signOk = await step(combo, p, 'Robot check: IMU sign test', async () => {
          if (!(await press(imu, 'Start'))) throw new Error(`No enabled Start for the IMU sign test (${imu})`);
          await result(imu, '.off', 3000);
          await sleep(800);
          await showTest(imu);
          await captureHere(page, combo, p, 'Robot check: IMU sign test running');
          if (!(await press(imu, 'Done'))) throw new Error('The IMU sign test has no Done button');
          await result(imu, ':not(.off)', 3000);
          await showTest(imu);
          await captureHere(page, combo, p, 'Robot check: IMU sign test finished');
        });
        if (signOk) await step(combo, p, 'Robot check: drift test', async () => {
          if (!(await press(drift, 'Start'))) throw new Error(`No enabled Start for the drift test (${drift})`);
          await sleep(1500);
          await showTest(drift);
          await captureHere(page, combo, p, 'Robot check: drift test running');
          await result(drift, ':not(.off)', 14000);
          await showTest(drift);
          await captureHere(page, combo, p, 'Robot check: drift test finished');
        });
      }
      await step(combo, p, 'Robot check: saved to Test Day', async () => {
        await dismissToasts(page);
        await page.evaluate(
          (k, title, md) => {
            localStorage.removeItem(`kinetic.testday.session.${title}`);
            sessionStorage.setItem(k, md);
          },
          RC_TD_UNSAVED,
          RC_TD_TITLE,
          RC_TD_MD,
        );
        if (!(await scrollToEl(page, `${RC_CARD} [data-rc-report]`))) throw new Error('The Robot check shows no report');
        reported = true;
        await page.click(`${RC_CARD} [data-rc-save]`);
        await page.waitForSelector('[class*="toast"]', { timeout: 3000 });
        await settle(page, 300);
        await captureHere(page, combo, p, 'Robot check: saved to Test Day');
        await dismissToasts(page);
      });
    } finally {
      await simSet(RC_TOUCH, false).catch(() => {});
      await simSet(RC_DISTANCE, 300).catch(() => {});
      if (started) {
        await simOp('stop', tester.name).catch(() => {});
        await page.waitForSelector(`${RC_CARD} [data-rc-status="off"]`, { timeout: 4000 }).catch(() => {});
      }
    }
  });
  const td = readPages().find((x) => x.id === 'testday');
  try {
    if (reported && td) {
      await step(combo, td, 'Robot check suggestion', async () => {
        await goPage(page, td);
        await page.waitForSelector('.td-suggest', { timeout: 5000 });
        await page.evaluate(() => document.querySelector('.td-suggest')?.scrollIntoView({ block: 'center' }));
        await settle(page, 350);
        await capture(page, combo, td, 'Robot check suggestion', { shotAlways: true });
      });
    }
  } finally {
    await page
      .evaluate(
        (k, title) => {
          sessionStorage.removeItem(k);
          localStorage.removeItem(`kinetic.testday.session.${title}`);
        },
        RC_TD_UNSAVED,
        RC_TD_TITLE,
      )
      .catch(() => {});
    await goPage(page, p).catch(() => {});
    await page.evaluate((card) => document.querySelector(`${card} [data-rc-clear]`)?.click(), RC_CARD).catch(() => {});
    await dismissToasts(page).catch(() => {});
  }
}
