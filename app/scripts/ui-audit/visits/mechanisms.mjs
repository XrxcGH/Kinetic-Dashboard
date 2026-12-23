import fs from 'node:fs';
import path from 'node:path';
import { APP } from '../options.mjs';
import { log } from '../run.mjs';
import { capture, closeDialogs, settle, step } from '../screen.mjs';
import { mechanismWizard } from './mechanism-wizard.mjs';

/**
 * Mechanisms: New mechanism (the Type step with its six type cards), Lift, Create, the Devices step
 * empty and with two motors, then each step of the rail (Type with units and gravity, Calibrate, Check, Tune, Save),
 * and the Remove setup dialog, which removes the lift again so later pages see the project unchanged.  No test is
 * started and nothing is saved: the audit's combos share one simulator.
 */
export async function visitMechanisms(page, combo, p) {
  const { body, click } = mechanismWizard(page);
  const made = await step(combo, p, 'New mechanism', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    await settle(page, 250);
    await capture(page, combo, p, 'New mechanism');
    if (!(await click('[data-mech-type="lift"] input'))) throw new Error('No Lift type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create lift" is missing or disabled after picking Lift');
    await body('devices');
    await settle(page, 250);
    await capture(page, combo, p, 'Lift: Devices');
  });
  if (!made) return;
  await step(combo, p, 'Lift: Devices with two motors', async () => {
    if (!(await click('[data-mech-add-motor]'))) throw new Error('No "Add a motor" button in the Devices step');
    await page.waitForSelector('[data-mech-motor="0"]', { timeout: 3000 });
    await click('[data-mech-add-motor]');
    await page.waitForSelector('[data-mech-motor="1"]', { timeout: 3000 });
    await settle(page, 250);
    await capture(page, combo, p, 'Lift: Devices with two motors');
  });
  for (const id of ['type', 'calibrate', 'check', 'tune', 'save']) {
    await step(combo, p, `Lift: ${id}`, async () => {
      if (!(await click(`[data-mech-step="${id}"]`))) throw new Error(`No "${id}" step in the Mechanisms rail`);
      await body(id);
      await settle(page, 250);
      await capture(page, combo, p, `Lift: ${id}`);
    });
  }
  // Calibrate, Check, and Tune: open each robot test card and the JOG branch.  A card only shows its
  // setup and a hold-to-run control; nothing is started, so the shared simulator stays idle.
  const openCard = async (cardId) => {
    const sel = `[data-mech-open="${cardId}"]`;
    const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
    if (shut && !(await click(sel))) throw new Error(`The "${cardId}" test card cannot be opened`);
    await page.waitForSelector(`[data-mech-test="${cardId}"] .mx-test-body`, { timeout: 3000 });
  };
  const cardSteps = [
    ['calibrate', 'Lift: Calibrate, jog to the ends', async () => {
      if (!(await click('[data-mech-jog]'))) throw new Error('No "Jog" choice in the Calibrate step');
      await openCard('jog');
    }],
    ['check', 'Lift: Check, nudge', () => openCard('nudge')],
    ['check', 'Lift: Check, all checks', () => openCard('checks')],
    ['tune', 'Lift: Tune, step between positions', () => openCard('steps')],
    ['tune', 'Lift: Tune, optional step for kV', () => openCard('stepV')],
  ];
  for (const [id, state, open] of cardSteps) {
    await step(combo, p, state, async () => {
      if (!(await click(`[data-mech-step="${id}"]`))) throw new Error(`No "${id}" step in the Mechanisms rail`);
      await body(id);
      await open();
      await settle(page, 250);
      await capture(page, combo, p, state);
    });
  }
  await step(combo, p, 'Dialog: Remove setup', async () => {
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Remove setup', { shotAlways: true });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
}

/**
 * The Save step's hub velocity guard (pages/mechanisms/HubGuardCard.tsx, mechanisms/hubGuard.ts): a new flywheel
 * with one motor ("flywheel", the simulator's), then two sample runs loaded through the dev-only hook
 * window.__kineticCharacterize on the Tune step (only while the audit runs; never sent to the robot): the Check step's Run
 * mode card with that motor in RUN_USING_ENCODER, as the robot reports it, and the simulator's known-truth MAX SPEED run,
 * so the card has hub PIDF values.  The browser build reads no project code, so the Run mode reading is what raises the
 * card.  The card is captured for both choices: Save the values for the hub's PIDF, then Save the class anyway before and
 * after the confirm box is ticked.  Nothing is written; the flywheel is removed at the end.  One log line per combo names
 * the states reached.
 */
export async function visitHubGuard(page, combo, p) {
  const MOTOR = 'flywheel';
  const { body, click } = mechanismWizard(page);
  const reached = [];
  const shoot = async (state) => {
    await page.evaluate(() => document.querySelector('[data-mech-hub-guard]')?.scrollIntoView({ block: 'start' }));
    await settle(page, 300);
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push(state.replace(/^Flywheel: Save, hub guard, /, ''));
  };
  const made = await step(combo, p, 'Flywheel: Save, hub guard, hub PIDF values', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="flywheel"] input'))) throw new Error('No Flywheel type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create flywheel" is missing or disabled after picking Flywheel');
    await body('devices');
    if (!(await click('[data-mech-add-motor]'))) throw new Error('No "Add a motor" button in the Devices step');
    await page.waitForSelector('[data-mech-motor="0"] input.input', { timeout: 3000 });
    // React listens for input on a text field; set the value through the native setter first
    const named = await page.evaluate((name) => {
      const el = document.querySelector('[data-mech-motor="0"] input.input');
      if (!el) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, name);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }, MOTOR);
    if (!named) throw new Error('No name field for the first motor in the Devices step');
    await page.waitForFunction((name) => document.querySelector('[data-mech-motor="0"] input.input')?.value === name, { timeout: 3000 }, MOTOR);
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    const max = JSON.parse(fs.readFileSync(path.join(APP, 'tests', 'fixtures', 'characterize', 'flywheel-max-speed-dt20.json'), 'utf8'));
    const runs = [
      {
        card: 'runMode',
        test: 'CHECKS',
        columns: [],
        rows: [],
        params: { checks: ['runMode'] },
        values: {
          checks: [
            {
              id: 'runMode',
              result: 'warn',
              message: `Your code left ${MOTOR} (RUN_USING_ENCODER). Kinetic's gains need RUN_WITHOUT_ENCODER: set it in init, or the hub's own loop stacks with Kinetic's.`,
              modes: { [MOTOR]: 'RUN_USING_ENCODER' },
            },
          ],
        },
      },
      { card: 'ftMax', test: max.test, columns: max.columns, rows: max.rows, params: max.params, values: max.result?.values ?? {} },
    ];
    // the hook loads into the mechanism whose Measure automatically panel is mounted
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-char]', { timeout: 3000 });
    const ok = await page.evaluate((r) => globalThis.__kineticCharacterize?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticCharacterize is missing (the audit flag is not set) or no panel is mounted');
    if (!(await click('[data-mech-step="save"]'))) throw new Error('No "save" step in the Mechanisms rail');
    await body('save');
    await page.waitForSelector('[data-mech-body="save"] [data-mech-hub-guard]', { timeout: 3000 }).catch(() => {
      throw new Error('The hub guard card did not show on the Save step after a RUN_USING_ENCODER Run mode reading');
    });
    await page.waitForFunction(() => /Hub PIDF starting values/.test(document.querySelector('[data-mech-hub-guard]')?.textContent ?? ''), { timeout: 3000 }).catch(() => {
      throw new Error('The hub guard card has no hub PIDF values after the MAX SPEED sample run');
    });
    await shoot('Flywheel: Save, hub guard, hub PIDF values');
  });
  if (made) {
    const anyway = await step(combo, p, 'Flywheel: Save, hub guard, save the class anyway', async () => {
      if (!(await click('[data-mech-guard="kinetic"]'))) throw new Error('No "Save the class anyway" choice on the hub guard card');
      await page.waitForSelector('[data-mech-guard-confirm]', { timeout: 3000 });
      await shoot('Flywheel: Save, hub guard, save the class anyway');
    });
    if (anyway) {
      await step(combo, p, 'Flywheel: Save, hub guard, save the class anyway, confirmed', async () => {
        if (!(await click('[data-mech-guard-confirm]'))) throw new Error('No confirm box on the hub guard card');
        await page.waitForFunction(() => document.querySelector('[data-mech-guard-confirm]')?.checked === true, { timeout: 3000 });
        await shoot('Flywheel: Save, hub guard, save the class anyway, confirmed');
      });
    }
  }
  await step(combo, p, 'Flywheel: Save, hub guard, remove', async () => {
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
  const missed = ['hub PIDF values', 'save the class anyway', 'save the class anyway, confirmed'].filter((s) => !reached.includes(s));
  log(`${combo.label}: hub guard card visited: ${reached.join('; ') || 'none'}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * Path C library forms, connected idle combos: on the Save step of a
 * new lift, flywheel, and arm, the "Values only, in your library's form" card with SolversLib's PIDF controller (lift),
 * FTCLib's Motor velocity control with a typed max ticks/s (flywheel: setVeloCoefficients and setFeedforwardCoefficients),
 * and SolversLib's ArmFeedforward in radians with kCos (arm).  Synthetic values only (the new setups' gains and a typed
 * 2800 ticks/s); nothing is previewed or written to a project, and each mechanism is removed again, as visitMechanisms
 * does.  One log line per combo names the forms captured.
 */
export async function visitPathCForms(page, combo, p) {
  if (combo.conn !== 'connected' || combo.run) return;
  const { body, click } = mechanismWizard(page);
  // React listens for change on a select and input on a text field; set the value through the native setter first
  const setValue = (sel, value) =>
    page.evaluate(
      ([s, v]) => {
        const el = document.querySelector(s);
        if (!el || el.disabled) return false;
        const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
        return true;
      },
      [sel, value],
    );
  const sampleHas = (text) =>
    page.waitForFunction((t) => document.querySelector('[data-mech-pathc] [data-pathc-sample]')?.textContent.includes(t), { timeout: 3000 }, text);
  const reached = [];
  const forms = [
    {
      type: 'lift',
      state: 'Path C: lift, SolversLib PIDF',
      pick: async () => {
        if (!(await setValue('[data-pathc-library]', 'solverslib'))) throw new Error('No library picker on the path C card');
        if (!(await setValue('[data-pathc-form]', 'pidf'))) throw new Error('No form picker on the path C card');
        await sampleHas('new PIDFController(');
      },
    },
    {
      type: 'flywheel',
      state: 'Path C: flywheel, FTCLib Motor feedforward',
      pick: async () => {
        if (!(await setValue('[data-pathc-library]', 'ftclib'))) throw new Error('No library picker on the path C card');
        if (!(await setValue('[data-pathc-form]', 'motorVelocity'))) throw new Error('No form picker on the path C card');
        await page.waitForSelector('[data-pathc-maxtps]', { timeout: 3000 });
        if (!(await setValue('[data-pathc-maxtps]', '2800'))) throw new Error('No max ticks/s field for the Motor form');
        await sampleHas('.setFeedforwardCoefficients(');
        await page.waitForFunction(() => document.querySelector('[data-mech-pathc]')?.textContent.includes('Using 2800 ticks/s'), { timeout: 3000 });
      },
    },
    {
      type: 'arm',
      state: 'Path C: arm, ArmFeedforward with kCos',
      pick: async () => {
        if (!(await setValue('[data-pathc-library]', 'solverslib'))) throw new Error('No library picker on the path C card');
        if (!(await setValue('[data-pathc-form]', 'armFF'))) throw new Error('No form picker on the path C card');
        await sampleHas('new ArmFeedforward(');
        await page.waitForFunction(() => document.querySelector('[data-pathc-args]')?.textContent.includes('kCos'), { timeout: 3000 });
      },
    },
  ];
  for (const f of forms) {
    const made = await step(combo, p, `Path C: ${f.type}, Save step`, async () => {
      if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
      await body('type');
      if (!(await click(`[data-mech-type="${f.type}"] input`))) throw new Error(`No ${f.type} type card in the Type step`);
      await settle(page, 150);
      if (!(await click('[data-mech-create]'))) throw new Error(`"Create ${f.type}" is missing or disabled`);
      await body('devices');
      if (!(await click('[data-mech-step="save"]'))) throw new Error('No "save" step in the Mechanisms rail');
      await body('save');
      await page.waitForSelector('[data-mech-body="save"] [data-mech-pathc]', { timeout: 3000 });
    });
    if (made) {
      await step(combo, p, f.state, async () => {
        await f.pick();
        await page.evaluate(() => document.querySelector('[data-mech-pathc]')?.scrollIntoView({ block: 'start' }));
        await settle(page, 300);
        await capture(page, combo, p, f.state, { shotAlways: true });
        reached.push(f.state.replace(/^Path C: /, ''));
      });
      await step(combo, p, `Path C: ${f.type}, remove`, async () => {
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
    }
    await closeDialogs(page);
  }
  const missed = forms.map((f) => f.state.replace(/^Path C: /, '')).filter((s) => !reached.includes(s));
  log(`${combo.label}: Path C forms visited: ${reached.join('; ') || 'none'}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * Mechanisms, a servo wrist on an arm: a new Arm, then a new Servo whose Type step shows
 * "Mounted on" with that arm picked (an error, not a skip, when the arm is not in the picker), its Devices step with
 * "Has position feedback" on, and its Check step.  Nothing starts and nothing is saved; the servo and then the arm are
 * removed with the Remove setup dialog, so later pages see the project unchanged.
 */
export async function visitMechanismsWrist(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      el.click();
      return true;
    }, sel);
  const created = [];
  const newMechanism = async (type) => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click(`[data-mech-type="${type}"] input`))) throw new Error(`No ${type} type card in the Type step`);
    await settle(page, 150);
    const name = await page.$eval('[data-mech-name]', (el) => el.value.trim());
    if (!(await click('[data-mech-create]'))) throw new Error(`"Create ${type}" is missing or disabled`);
    await body('devices');
    created.push(name);
    return name;
  };
  const scrollTo = (sel) => page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), sel);
  let arm = null;
  let servo = null;
  await step(combo, p, 'Wrist: new arm and servo', async () => {
    arm = await newMechanism('arm');
    servo = await newMechanism('servo');
  });
  if (arm && servo) {
    const mounted = await step(combo, p, 'Wrist: Mounted on', async () => {
      if (!(await click('[data-mech-step="type"]'))) throw new Error('No "type" step in the Mechanisms rail');
      await body('type');
      await page.waitForSelector('[data-mech-mount] [data-mech-mounted-on]', { timeout: 3000 }).catch(() => {
        throw new Error(`The servo's Type step has no "Mounted on" card: the new arm ${arm} is not in the Auto Builder project`);
      });
      const options = await page.$$eval('[data-mech-mounted-on] option', (os) => os.map((o) => o.value));
      if (!options.includes(arm)) throw new Error(`The arm ${arm} is not in the "Mounted on" picker (${options.filter(Boolean).join(', ') || 'no arms'})`);
      await page.select('[data-mech-mounted-on]', arm);
      await page.waitForFunction((a) => document.querySelector('[data-mech-mounted-on]')?.value === a, { timeout: 3000 }, arm);
      await scrollTo('[data-mech-mount]');
      await settle(page, 300);
      await capture(page, combo, p, 'Wrist: Mounted on', { shotAlways: true });
    });
    if (mounted) {
      await step(combo, p, 'Wrist: Devices, position feedback', async () => {
        if (!(await click('[data-mech-step="devices"]'))) throw new Error('No "devices" step in the Mechanisms rail');
        await body('devices');
        if (!(await click('[data-mech-feedback] input'))) throw new Error('No "Has position feedback" switch for the servo');
        await page.waitForSelector('[data-mech-feedback-input]', { timeout: 3000 });
        await scrollTo('[data-mech-feedback]');
        await settle(page, 300);
        await capture(page, combo, p, 'Wrist: Devices, position feedback', { shotAlways: true });
      });
      await step(combo, p, 'Wrist: Check', async () => {
        if (!(await click('[data-mech-step="check"]'))) throw new Error('No "check" step in the Mechanisms rail');
        await body('check');
        await settle(page, 300);
        await capture(page, combo, p, 'Wrist: Check');
      });
    }
  }
  // Always clean up what was made (the servo first: it rides on the arm).
  await step(combo, p, 'Wrist: remove the servo and the arm', async () => {
    await closeDialogs(page);
    for (const name of [...created].reverse()) {
      if (!(await click(`[data-mech-card="${name}"]`))) throw new Error(`No card for ${name} to remove`);
      await click('[data-mech-step="type"]');
      await body('type');
      if (!(await click('[data-mech-remove]'))) throw new Error(`No "Remove setup" button for ${name}`);
      await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
      await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
      await page.waitForFunction((n) => !document.querySelector(`[data-mech-card="${n}"]`), { timeout: 3000 }, name);
    }
  });
  await closeDialogs(page);
}
