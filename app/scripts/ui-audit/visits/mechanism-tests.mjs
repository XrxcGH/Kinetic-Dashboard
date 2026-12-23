import { log } from '../run.mjs';
import { capture, closeDialogs, settle, step } from '../screen.mjs';
import { fixtureRun, mechanismWizard } from './mechanism-wizard.mjs';

/**
 * Measure automatically: a new lift's Tune step with the panel, its slow
 * ramp card open (setup and the hold-to-run control only; nothing starts), then the results part with two of the
 * simulator's known-truth fixtures (lift ramp and step) loaded through the dev-only hook window.__kineticCharacterize
 * (pages/mechanisms/CharacterizePanel.tsx, only while the audit runs; never sent to the robot): the scatter, the verdicts,
 * and the table of fitted values, then again with a box of points excluded (dragged on the plot, then E), and Reset (the
 * keyboard must land on the panel's title).  Every state keeps a screenshot, and one log line per combo names the states
 * reached, so a run shows the panel was visited.  The lift is removed at the end, as visitMechanisms does.
 */
export async function visitCharacterize(page, combo, p) {
  const { body, click, putBack } = mechanismWizard(page);
  const reached = [];
  const shoot = async (state, note = '') => {
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push((state.replace(/^Lift: Tune, Measure automatically,? ?/, '') || 'panel') + note);
  };
  const made = await step(combo, p, 'Lift: Tune, Measure automatically', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="lift"] input'))) throw new Error('No Lift type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create lift" is missing or disabled after picking Lift');
    await body('devices');
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-char]', { timeout: 3000 });
    await settle(page, 250);
    await shoot('Lift: Tune, Measure automatically');
  });
  if (!made) {
    log(`${combo.label}: Measure automatically panel NOT reached (see the errors)`);
    return;
  }
  await step(combo, p, 'Lift: Tune, Measure automatically, slow ramp', async () => {
    const sel = '[data-mech-open="charQs"]';
    const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
    if (shut && !(await click(sel))) throw new Error('The slow ramp card cannot be opened');
    await page.waitForSelector('[data-mech-test="charQs"] .mx-test-body', { timeout: 3000 });
    await settle(page, 250);
    await shoot('Lift: Tune, Measure automatically, slow ramp');
  });
  // The measured values, before and after a box exclusion.  A capture checks at most six screens from the top: the
  // cards above the measured values are set aside (inline style, put back in finally) so every size reaches the
  // scatter, the verdicts, the table, and the buttons.
  const aside = () =>
    page.evaluate(() => {
      const result = document.querySelector('[data-mech-char-result]');
      const body = document.querySelector('[data-mech-body="tune"]');
      for (let el = result?.previousElementSibling; el; el = el.previousElementSibling) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      const panel = result?.closest('[data-mech-char]');
      for (let el = panel?.previousElementSibling; el && body?.contains(el); el = el.previousElementSibling) {
        if (!el.matches('.mx-body-head')) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      }
      document.querySelectorAll('[data-audit-aside]').forEach((el) => (el.style.display = 'none'));
    });
  const loaded = await step(combo, p, 'Lift: Tune, Measure automatically, measured values', async () => {
    const runs = [fixtureRun('lift-ramp-dt20.json', 'charQs'), fixtureRun('lift-step-dt20.json', 'charDynF')];
    const ok = await page.evaluate((r) => globalThis.__kineticCharacterize?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticCharacterize is missing (the audit flag is not set) or no panel is mounted');
    await page.waitForSelector('[data-mech-char-result] [data-mech-char-table]', { timeout: 3000 });
    try {
      await aside();
      await settle(page, 400);
      await shoot('Lift: Tune, Measure automatically, measured values');
    } finally {
      await putBack();
    }
  });
  if (loaded) {
    await step(combo, p, 'Lift: Tune, Measure automatically, box excluded', async () => {
      try {
        await aside();
        await page.waitForSelector('[data-mech-char-result] .sf-plot .u-over', { timeout: 3000 });
        const tableText = () => page.evaluate(() => document.querySelector('[data-mech-char-table]')?.textContent ?? '');
        const before = await tableText();
        // Drag a box over a slice of the plot (full height), then press E with the plot focused; try three slices in
        // turn until one holds points.
        let excluded = 0;
        for (const [a, b] of [[0.04, 0.22], [0.3, 0.55], [0.6, 0.96]]) {
          await page.evaluate(() => document.querySelector('[data-mech-char-result] .sf-plot')?.scrollIntoView({ block: 'center' }));
          await settle(page, 150);
          const r = await page.evaluate(() => {
            const o = document.querySelector('[data-mech-char-result] .sf-plot .u-over')?.getBoundingClientRect();
            return o && o.width > 20 && o.height > 20 ? { x: o.x, y: o.y, w: o.width, h: o.height } : null;
          });
          if (!r) throw new Error('The scatter plot has no drawing area to drag a box on');
          await page.mouse.move(r.x + r.w * a, r.y + 3);
          await page.mouse.down();
          await page.mouse.move(r.x + r.w * ((a + b) / 2), r.y + r.h / 2, { steps: 4 });
          await page.mouse.move(r.x + r.w * b, r.y + r.h - 3, { steps: 4 });
          await page.mouse.up();
          await settle(page, 150);
          await page.evaluate(() => document.querySelector('[data-mech-char-result] .sf-plot')?.focus());
          await page.keyboard.press('e');
          await settle(page, 200);
          excluded = await page.evaluate(() => {
            const m = /(\d+) excluded\./.exec(document.querySelector('[data-mech-char-result] .sf-summary')?.textContent ?? '');
            return m ? Number(m[1]) : 0;
          });
          if (excluded > 0) break;
        }
        if (!excluded) throw new Error('A box dragged over the scatter and E excluded no points');
        if ((await tableText()) === before) throw new Error(`${excluded} points were excluded, but the table of fitted values did not change`);
        await settle(page, 300);
        await shoot('Lift: Tune, Measure automatically, box excluded', ` (${excluded} points)`);
      } finally {
        await putBack();
      }
    });
    await step(combo, p, 'Lift: Tune, Measure automatically, after Reset', async () => {
      if (!(await click('[data-mech-char-reset]'))) throw new Error('No Reset button in the panel after loading runs');
      await page.waitForFunction(() => !document.querySelector('[data-mech-char-result]'), { timeout: 3000 });
      const focus = await page.evaluate(() => {
        const a = document.activeElement;
        return a?.closest('[data-mech-char]') && a.matches('h3') ? 'title' : `${a?.tagName ?? 'nothing'}${a?.className ? '.' + String(a.className).split(' ')[0] : ''}`;
      });
      if (focus !== 'title') throw new Error(`After Reset the keyboard is on ${focus}, not the panel's title`);
      await settle(page, 250);
      await shoot('Lift: Tune, Measure automatically, after Reset');
    });
  }
  await step(combo, p, 'Lift: Tune, Measure automatically, remove', async () => {
    await click('[data-mech-char-reset]');
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
  // Name any state a failed step skipped, so a partial visit does not read as a full one.
  const missed = ['slow ramp', 'measured values', 'box excluded', 'after Reset'].filter((s) => !reached.some((r) => r.startsWith(s)));
  log(`${combo.label}: Measure automatically panel visited: ${reached.join('; ')}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * Flywheel speed-up and spin-down: a new flywheel's Tune step, where the
 * Measure automatically panel ends with the flywheel card (pages/mechanisms/FlywheelIdCard.tsx).  Two of the simulator's
 * known-truth fixtures (the 5 s first-order STEP as the panel's quick step forward, and the COAST spin-down) are loaded
 * through the panel's dev-only hook window.__kineticCharacterize (only while the audit runs; never sent to the robot), so
 * the card shows K, tau, kV, kA, the verdicts, the heuristic kP card, and the spin-down readout; then the COAST card is
 * opened (setup and the hold-to-run control only; nothing starts).  The cards above the flywheel card are set aside
 * (inline style, put back in finally) so every size reaches it.  One log line per combo names the states reached, and the
 * flywheel is removed at the end.
 */
export async function visitFlywheelId(page, combo, p) {
  const { body, click, putBack } = mechanismWizard(page);
  const reached = [];
  const shoot = async (state, note = '') => {
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push((state.replace(/^Flywheel: Tune, speed-up and spin-down,? ?/, '') || 'card') + note);
  };
  const aside = () =>
    page.evaluate(() => {
      const card = document.querySelector('[data-mech-flyid]');
      const tune = document.querySelector('[data-mech-body="tune"]');
      for (let el = card?.previousElementSibling; el; el = el.previousElementSibling) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      const panel = card?.closest('[data-mech-char]');
      for (let el = panel?.previousElementSibling; el && tune?.contains(el); el = el.previousElementSibling) {
        if (!el.matches('.mx-body-head')) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      }
      document.querySelectorAll('[data-audit-aside]').forEach((el) => (el.style.display = 'none'));
    });
  const made = await step(combo, p, 'Flywheel: Tune, speed-up and spin-down', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="flywheel"] input'))) throw new Error('No Flywheel type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create flywheel" is missing or disabled after picking Flywheel');
    await body('devices');
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-flyid]', { timeout: 3000 });
    const runs = [fixtureRun('flywheel-step-first-order-dt20.json', 'charDynF'), fixtureRun('flywheel-coast-dt20.json', 'flyCoast')];
    const ok = await page.evaluate((r) => globalThis.__kineticCharacterize?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticCharacterize is missing (the audit flag is not set) or no panel is mounted');
    await page.waitForSelector('[data-mech-flyid-values]', { timeout: 3000 });
    await page.waitForSelector('[data-mech-flyid-kp]', { timeout: 3000 });
    await page.waitForSelector('[data-mech-flyid-readout]', { timeout: 3000 });
    try {
      await aside();
      await settle(page, 400);
      await shoot('Flywheel: Tune, speed-up and spin-down');
    } finally {
      await putBack();
    }
  });
  if (made) {
    await step(combo, p, 'Flywheel: Tune, speed-up and spin-down, coast card', async () => {
      const sel = '[data-mech-open="flyCoast"]';
      const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
      if (shut && !(await click(sel))) throw new Error('The spin-down card cannot be opened');
      await page.waitForSelector('[data-mech-test="flyCoast"] .mx-test-body', { timeout: 3000 });
      try {
        await aside();
        await settle(page, 300);
        await shoot('Flywheel: Tune, speed-up and spin-down, coast card');
      } finally {
        await putBack();
        await click(sel);
      }
    });
  }
  await step(combo, p, 'Flywheel: Tune, speed-up and spin-down, remove', async () => {
    await click('[data-mech-char-reset]');
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
  const missed = ['card', 'coast card'].filter((s) => !reached.some((r) => r.startsWith(s)));
  log(`${combo.label}: flywheel speed-up and spin-down visited: ${reached.join('; ')}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * Flywheel tools: a new flywheel's Tune step with the tools, the burst card
 * open (setup and the hold-to-run control only; nothing starts), then the results parts with the simulator's known-truth
 * fixtures (a BURST at 5 ms, where the raw dip count reads 5 for 3 fed and the dip calibration counts 3; MAX SPEED;
 * EXERCISE) and a Counted versus fed check line loaded through the dev-only hook window.__kineticFlywheelTools
 * (pages/mechanisms/FlywheelTools.tsx, only while the audit runs; never sent to the robot): the burst results, the
 * suggested band, and the dip calibration; Counted versus fed; the exercise table; and the hub PIDF card.  The cards
 * above the open one are set aside while it is captured (put back after), so every size reaches the result.  One log
 * line per combo names the states reached.  The flywheel is removed at the end, as visitMechanisms does.
 */
export async function visitFlywheelTools(page, combo, p) {
  const { body, click, putBack } = mechanismWizard(page);
  const reached = [];
  const shoot = async (state) => {
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push(state.replace(/^Flywheel: Tune, tools,? ?/, '') || 'tools');
  };
  const openCard = async (cardId) => {
    const sel = `[data-mech-open="${cardId}"]`;
    const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
    if (shut && !(await click(sel))) throw new Error(`The "${cardId}" card cannot be opened`);
    await page.waitForSelector(`[data-mech-test="${cardId}"] .mx-test-body`, { timeout: 3000 });
  };
  const aside = (cardId) =>
    page.evaluate((id) => {
      const card = document.querySelector(`[data-mech-test="${id}"]`);
      const tools = card?.closest('[data-mech-flytools]');
      const tune = document.querySelector('[data-mech-body="tune"]');
      const hide = (el) => el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      for (let el = card?.previousElementSibling; el; el = el.previousElementSibling) hide(el);
      for (let el = tools?.previousElementSibling; el && tune?.contains(el); el = el.previousElementSibling) if (!el.matches('.mx-body-head')) hide(el);
      document.querySelectorAll('[data-audit-aside]').forEach((el) => (el.style.display = 'none'));
    }, cardId);
  const made = await step(combo, p, 'Flywheel: Tune, tools', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="flywheel"] input'))) throw new Error('No Flywheel type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create flywheel" is missing or disabled after picking Flywheel');
    await body('devices');
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-flytools]', { timeout: 3000 });
    await page.evaluate(() => document.querySelector('[data-mech-flytools]')?.scrollIntoView({ block: 'start' }));
    await settle(page, 250);
    await shoot('Flywheel: Tune, tools');
  });
  if (!made) {
    log(`${combo.label}: Flywheel tools NOT reached (see the errors)`);
    return;
  }
  await step(combo, p, 'Flywheel: Tune, tools, burst setup', async () => {
    await openCard('ftBurst');
    try {
      await aside('ftBurst');
      await settle(page, 250);
      await shoot('Flywheel: Tune, tools, burst setup');
    } finally {
      await putBack();
    }
  });
  const loaded = await step(combo, p, 'Flywheel: Tune, tools, load sample runs', async () => {
    const burst = fixtureRun('flywheel-burst-dt5.json', 'ftBurst');
    const counted = {
      card: 'ftCounted',
      test: 'CHECKS',
      columns: burst.columns,
      rows: [],
      params: { checks: ['countedVsFed'] },
      values: {
        checks: [
          {
            id: 'countedVsFed',
            result: 'fail',
            message: "Your shot counter Launcher/Shots did not count up during the BURST (it may count only in your own OpMode), so Kinetic's encoder dips stand in: 5 counted for 3 fed. Look for a feed jam, or pieces fed too close together.",
          },
        ],
      },
    };
    const runs = [burst, counted, fixtureRun('flywheel-exercise-dt20.json', 'ftExercise'), fixtureRun('flywheel-max-speed-dt20.json', 'ftMax')];
    const ok = await page.evaluate((r) => globalThis.__kineticFlywheelTools?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticFlywheelTools is missing (the audit flag is not set) or no flywheel tools are mounted');
  });
  if (loaded) {
    const results = [
      ['ftBurst', '[data-ft-burst-result] [data-ft-dipcal]', 'Flywheel: Tune, tools, burst results'],
      ['ftCounted', '[data-mech-test="ftCounted"] [data-mech-checks]', 'Flywheel: Tune, tools, counted versus fed'],
      ['ftExercise', '[data-mech-test="ftExercise"] [data-ft-moves]', 'Flywheel: Tune, tools, exercise'],
      ['ftMax', '[data-ft-pidf]', 'Flywheel: Tune, tools, hub PIDF'],
    ];
    for (const [cardId, sel, state] of results) {
      await step(combo, p, state, async () => {
        await openCard(cardId);
        await page.waitForSelector(sel, { timeout: 3000 });
        try {
          await aside(cardId);
          await settle(page, 400);
          await shoot(state);
        } finally {
          await putBack();
        }
      });
    }
  }
  await step(combo, p, 'Flywheel: Tune, tools, remove', async () => {
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
  const missed = ['burst setup', 'burst results', 'counted versus fed', 'exercise', 'hub PIDF'].filter((s) => !reached.some((r) => r.startsWith(s)));
  log(`${combo.label}: Flywheel tools visited: ${reached.join('; ')}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}
