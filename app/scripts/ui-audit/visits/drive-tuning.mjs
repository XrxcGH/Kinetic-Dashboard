import { errors } from '../run.mjs';
import { capture, closeDialogs, settle, step } from '../screen.mjs';
import { practiceStopIn } from './run-view.mjs';

/**
 * Drive Tuning: Setup with the Kinetic follower profile and the safety card checked (by the
 * real Practice stop, its run view counting and stopped; the checkbox with "Require holding the button"), the Run
 * tests step with the forward ramp's test card and its Space card (before and after "The space is clear"), then, through
 * the dev-only seed (src/pages/drivetuning/auditSeed.dev.ts: a made-up session, nothing sent to the robot), the result
 * card, Apply, and Confirm with its before and after table.  No test is started: the audit's combos share one simulator.
 */
export async function visitDriveTuning(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-step-body="${id}"]`, { timeout: 5000 });
  const ok = await step(combo, p, 'Setup: Kinetic follower', async () => {
    await body('setup');
    const picked = await page.evaluate(() => {
      const r = document.querySelector('[data-step-body="setup"] input[type="radio"][value="kinetic"]');
      r?.click();
      return !!r;
    });
    if (!picked) throw new Error('The Kinetic follower profile is not in the Setup step');
    // the Safety card is checked the way a person checks it: the real Practice stop in click mode (the
    // default), the checkbox only with "Require holding the button"
    await page.waitForSelector('[data-safety-card] [data-practice-stop], [data-safety-check]', { timeout: 3000 });
    if (await page.$('[data-safety-check]')) {
      await page.evaluate(() => {
        const c = document.querySelector('[data-safety-check]');
        if (c && !c.checked) c.click();
      });
    } else if (!(await practiceStopIn(page, combo, p, '[data-safety-card]', 'Setup: Practice stop'))) {
      throw new Error('The Safety card has no Practice stop button to press');
    }
    await settle(page, 250);
    await capture(page, combo, p, 'Setup: Kinetic follower');
  });
  if (!ok) return;
  const run = await step(combo, p, 'Run tests', async () => {
    const cont = await page.evaluate(() => {
      const b = document.querySelector('[data-setup-continue]');
      if (b && !b.disabled) b.click();
      return b ? !b.disabled : null;
    });
    if (!cont) throw new Error(cont === null ? 'No "Next: Run tests" button in Setup' : '"Next: Run tests" is disabled after choosing a profile and checking the safety card');
    await body('run');
    await settle(page, 250);
    await capture(page, combo, p, 'Run tests');
  });
  if (run) {
    await step(combo, p, 'Run tests: Forward ramp', async () => {
      const has = await page.evaluate(() => {
        const b = document.querySelector('[data-step-body="run"] button[data-test="RAMP_FORWARD"]');
        b?.click();
        return !!b;
      });
      if (!has) throw new Error('No Forward ramp test in the Run tests list');
      await page.waitForSelector('[data-test-card="RAMP_FORWARD"]', { timeout: 3000 });
      await settle(page, 250);
      await capture(page, combo, p, 'Run tests: Forward ramp');
      const acked = await page.evaluate(() => {
        const b = document.querySelector('[data-ack-space]');
        b?.click();
        return !!b;
      });
      if (acked) {
        await settle(page, 250);
        await capture(page, combo, p, 'Run tests: space is clear');
      }
    });
  }
  const seeded = await page.evaluate(() => typeof window.__kineticDriveTuningSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › seed`, message: 'window.__kineticDriveTuningSeed is missing (a production build?): the result card, Apply, and Confirm were not laid out' });
    return;
  }
  const screens = [
    ['run', 'Run tests: result card', '[data-result-card]'],
    ['apply', 'Apply', '[data-step-body="apply"]'],
    ['confirm', 'Confirm: before and after', '[data-validation-table]'],
  ];
  for (const [id, state, sel] of screens) {
    await step(combo, p, state, async () => {
      const res = await page.evaluate((s) => window.__kineticDriveTuningSeed(s), id);
      if (res !== 'ok') throw new Error(`The Drive Tuning seed failed: ${res}`);
      await body(id);
      await page.waitForSelector(sel, { timeout: 4000 });
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
    });
  }
  await closeDialogs(page);
}

/**
 * Drive Tuning: the Pedro AutoTune bridge panel.  The browser audit has no IPC, so the dev-only seed
 * (src/pages/drivetuning/bridgeAuditSeed.dev.ts, window.__kineticDriveBridgeSeed) lays out each state from made-up Pedro
 * server messages folded through the app's page model, as a preview that sends nothing: confirm (with the drift warning),
 * inputs with an out-of-bounds value, the red card before a step Kinetic cannot stop, running with STOP, complete with
 * results and Pedro's generated code, error, already connected, and the desktop-app-only line.  It also checks the Run
 * tests offer for Pedro Pathing 3, then closes the bridge again.
 */
export async function visitDriveBridge(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticDriveBridgeSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › bridge seed`, message: 'window.__kineticDriveBridgeSeed is missing (a production build?): the Pedro AutoTune bridge states were not laid out' });
    return;
  }
  const seed = async (s) => {
    const res = await page.evaluate((x) => window.__kineticDriveBridgeSeed(x), s);
    if (res !== 'ok') throw new Error(`The Pedro AutoTune bridge seed failed for ${s}: ${res}`);
  };
  await step(combo, p, 'Run tests: Pedro AutoTune offer', async () => {
    await seed('reset');
    await seed('desktopOnly');
    // The offer: close the bridge the seed opened, so Run tests shows with its offer for Pedro Pathing 3.
    await page.evaluate(() => document.querySelector('[data-bridge-close]')?.click());
    await page.waitForSelector('[data-step-body="run"] [data-bridge-offer]', { timeout: 4000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Run tests: Pedro AutoTune offer', { shotAlways: true });
  });
  const screens = [
    ['desktopOnly', 'Bridge: desktop app only', '[data-bridge-blocked="desktop"]'],
    ['confirm', 'Bridge: step card', '[data-bridge-card="confirm"] [data-bridge-continue]'],
    ['inputs', 'Bridge: inputs with an error', '[data-bridge-card="inputs"] [data-bridge-field-error]'],
    ['noStop', 'Bridge: cannot stop card', '[data-bridge-card="noStop"] [data-bridge-nostop] [data-bridge-ack]'],
    ['running', 'Bridge: running with STOP', '[data-bridge-card="running"]'],
    ['complete', 'Bridge: results and code', '[data-bridge-card="complete"] [data-bridge-code]'],
    ['error', 'Bridge: error', '[data-bridge-card="error"]'],
    ['alreadyConnected', 'Bridge: already connected', '[data-bridge-card="alreadyConnected"]'],
  ];
  for (const [s, state, sel] of screens) {
    await step(combo, p, state, async () => {
      await seed(s);
      await page.waitForSelector('[data-step-body="bridge"]', { timeout: 4000 });
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'running' && !(await page.$('[data-bridge-stop]'))) throw new Error('The running state has no STOP button');
      if (s === 'complete' && !(await page.$('[data-bridge-row="unknown"] [data-bridge-bind]'))) throw new Error('The unknown result key has no "Bind to a field" choice');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
    });
  }
  await page.evaluate(() => window.__kineticDriveBridgeSeed('reset')).catch(() => {});
  await closeDialogs(page);
}

/**
 * Drive Tuning: the Road Runner import panel and the Pedro Pathing 2.x Setup and Run order.  The
 * browser audit has no IPC and no robot files, so the dev-only seed (src/pages/drivetuning/importAuditSeed.dev.ts,
 * window.__kineticDriveImportSeed) builds synthetic Road Runner ramp logs and lays out each state as a preview that sends
 * nothing: the Run tests offer for Road Runner 1.0, the forward ramp's fit, the lateral ramp with kS and kV carried from
 * the forward file, the angular ramp with both encoder groups (the group choice), the failed fetch with Open a file, the
 * Pedro Pathing 2.x Setup in both sub-modes (its profile radio and hint, the mass field, and the mass error), and both
 * Pedro Pathing 2.x Run orders (PIDF loops, or predictive braking in their place).
 */
export async function visitDriveImport(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticDriveImportSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › import seed`, message: 'window.__kineticDriveImportSeed is missing (a production build?): the Road Runner import and Pedro 2.x states were not laid out' });
    return;
  }
  const seed = async (s) => {
    const res = await page.evaluate((x) => window.__kineticDriveImportSeed(x), s);
    if (res !== 'ok') throw new Error(`The Road Runner import seed failed for ${s}: ${res}`);
  };
  const has = (sel) => page.evaluate((x) => !!document.querySelector(x), sel);
  const screens = [
    ['offer', 'Run tests: Road Runner import offer', '[data-step-body="run"] [data-import-offer]'],
    ['forward', 'Import: forward ramp', '[data-import-section="forward-ramp"] [data-import-plot="forward"]'],
    ['lateral', 'Import: lateral ramp with kS and kV carried', '[data-import-section="lateral-ramp"] [data-import-plot="lateral"]'],
    ['angular', 'Import: angular ramp with both groups', '[data-import-section="angular-ramp"] [data-import-group]'],
    ['fetchFailed', 'Import: fetch failed, open a file', '[data-import-fallback="failed"]'],
    ['pedro2-pidf-setup', 'Setup: Pedro Pathing 2.x, PIDF loops', '[data-step-body="setup"] [data-pedro2-setup] [data-pedro2-mass]'],
    ['pedro2-braking-setup', 'Setup: Pedro Pathing 2.x, predictive braking, mass error', '[data-step-body="setup"] [data-pedro2-mass-error]'],
    ['pedro2-pidf-run', 'Run tests: Pedro Pathing 2.x PIDF order', '[data-step-body="run"] button[data-test="PIDF_LOOP"]'],
    ['pedro2-braking-run', 'Run tests: Pedro Pathing 2.x predictive braking order', '[data-step-body="run"] button[data-test="PREDICTIVE_BRAKE"]'],
  ];
  for (const [s, state, sel] of screens) {
    await step(combo, p, state, async () => {
      await seed(s);
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'forward' && !(await has('[data-import-value="kV"]'))) throw new Error('The forward ramp shows no kV value');
      if (s === 'lateral' && !((await has('[data-import-carried]')) && (await has('[data-import-value="lateralInPerTick"]')))) throw new Error('The lateral ramp shows no lateralInPerTick (kS and kV were not carried)');
      if (s === 'angular' && !(await has('[data-import-plot="angular.track"]'))) throw new Error('The angular ramp has no track width plot');
      if (s === 'fetchFailed' && !(await has('[data-import-open-file]'))) throw new Error('The failed fetch offers no "Open a file"');
      if (s.endsWith('-setup') && !(await has('[data-step-body="setup"] input[type="radio"][value="pedro2"]:checked'))) throw new Error('The Pedro Pathing 2.x profile is not picked in Setup');
      if (s === 'pedro2-pidf-run' && (await has('button[data-test="PREDICTIVE_BRAKE"]'))) throw new Error('The PIDF order also lists predictive braking');
      if (s === 'pedro2-braking-run' && (await has('button[data-test="PIDF_LOOP"]'))) throw new Error('The predictive braking order also lists the PIDF loops');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
    });
  }
  await page.evaluate(() => window.__kineticDriveImportSeed('reset')).catch(() => {});
  await closeDialogs(page);
}

/**
 * Drive Tuning: the FEEDBACK and Pedro Pathing 2.x result cards and the gain history.  The
 * dev-only seed (src/pages/drivetuning/auditSeed.dev.ts, window.__kineticDriveResultsSeed) lays out made-up runs on Run
 * tests, sending nothing: Road Runner 1.0's FEEDBACK result through the team's drive with three trials in the gain
 * history and the refine's proposal (then every trial opened), the Kinetic follower's gain history before the refine
 * starts, and a Pedro Pathing 2.x PIDF_LOOP result (read-only).
 */
export async function visitDriveResults(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticDriveResultsSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › results seed`, message: 'window.__kineticDriveResultsSeed is missing (a production build?): the feedback results and the gain history were not laid out' });
    return;
  }
  const has = (sel) => page.evaluate((x) => !!document.querySelector(x), sel);
  const screens = [
    ['rr1-feedback', 'Run tests: Road Runner feedback result, gain history, and refine proposal', '[data-test-card="FEEDBACK"] [data-result-card="FEEDBACK"]'],
    ['kinetic-feedback', 'Run tests: Kinetic follower gain history', '[data-test-card="FEEDBACK"] [data-gain-history] [data-gain-trial="3"]'],
    ['pedro2-loop', 'Run tests: Pedro Pathing 2.x PIDF loop result', '[data-test-card="PIDF_LOOP"] [data-result-card="PIDF_LOOP"]'],
  ];
  for (const [s, state, sel] of screens) {
    await step(combo, p, state, async () => {
      const res = await page.evaluate((x) => window.__kineticDriveResultsSeed(x), s);
      if (res !== 'ok') throw new Error(`The Drive Tuning results seed failed for ${s}: ${res}`);
      await page.waitForSelector('[data-step-body="run"]', { timeout: 4000 });
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'rr1-feedback') {
        if (!(await has('[data-gain-history] [data-gain-trial="3"]'))) throw new Error('The gain history does not list three trials');
        if (!(await has('[data-gain-history] [data-refine-proposal]'))) throw new Error('The gain history shows no refine proposal');
      }
      if (s === 'kinetic-feedback' && !(await has('[data-gain-history] [data-refine-start]'))) throw new Error('The gain history has no Start refining button');
      if (s === 'pedro2-loop' && (await has('[data-gain-history]'))) throw new Error('The PIDF loop result shows a gain history (FEEDBACK only)');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
      if (s === 'rr1-feedback') {
        await page.evaluate(() => document.querySelectorAll('[data-gain-history] details').forEach((d) => (d.open = true)));
        await settle(page, 250);
        await capture(page, combo, p, 'Run tests: gain history, every trial open');
      }
    });
  }
  await closeDialogs(page);
}
