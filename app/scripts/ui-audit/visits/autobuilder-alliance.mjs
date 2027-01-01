import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep } from '../util.mjs';
import { capture, clickMenuItem, closeDialogs, dismissToasts, settle, step } from '../screen.mjs';

const area = (id, name, cx, cy, more) => ({ id, name, shape: { type: 'rect', cx, cy, w: 20, h: 12, rotationDeg: 0 }, marginIn: 1, autoOnly: false, enabled: true, ...more });
/** A BIOBUZZ project that mirrors, as Kinetic 1.9.39 made them, with a flipped no-go area that is not at its place. */
const PROJECT = {
  version: 1,
  frame: 'pedro',
  fieldPreset: 'biobuzz-2026',
  fieldSizeIn: 141.348,
  fieldTiles: 6,
  allianceFlip: 'mirrorX',
  defaultAlliance: 'red',
  keepOut: [area('corner', 'Our corner', 20, 20, { alliance: 'red' }), area('corner-mirror', 'Our corner (blue)', 60, 110, { alliance: 'blue', mirrorOf: 'corner' })],
};

/**
 * Auto Builder: the warnings about the alliance rule, in the deep combos, as the last Auto Builder step, because it
 * replaces the project settings.  The Issues panel with "Use Rotate 180°" and "Move it", both buttons, and the note in
 * Project settings > Field.
 */
export async function visitAutoBuilderAlliance(page, combo, p) {
  const ROWS = '.ab-col-inspector .ab-issue-group[data-group="project"]';
  const press = (text) =>
    page.evaluate(
      (rows, t) => {
        const b = [...document.querySelectorAll(`${rows} button.ab-issue-act`)].find((x) => x.textContent.trim() === t);
        b?.click();
        return !!b;
      },
      ROWS,
      text,
    );
  const has = (text) => page.evaluate((rows, t) => [...document.querySelectorAll(`${rows} button.ab-issue-act`)].some((x) => x.textContent.trim() === t), ROWS, text);

  const shown = await step(combo, p, 'Alliance rule warnings', async () => {
    await closeDialogs(page);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-audit-'));
    try {
      const file = path.join(dir, 'kinetic.project.json');
      fs.writeFileSync(file, JSON.stringify(PROJECT));
      if (!(await page.evaluate(() => (document.querySelector('.ab-toolbar .ab-loc-btn')?.click(), !!document.querySelector('.ab-toolbar .ab-loc-btn'))))) throw new Error('The Auto Builder Location button was not found');
      await sleep(200);
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 5000 }),
        clickMenuItem(page, /^Import a file/).then((ok) => {
          if (!ok) throw new Error('"Import a file…" not found in the Location menu');
        }),
      ]);
      await chooser.accept([file]);
      const REPLACE = () => [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Replace');
      await page.waitForFunction(REPLACE, { timeout: 5000 });
      await page.evaluate(`(${REPLACE})().click()`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    await page.waitForSelector(ROWS, { timeout: 3000 });
    if (!(await has('Use Rotate 180°')) || !(await has('Move it'))) throw new Error('The Issues panel does not show both alliance warnings');
    // Scrolls the inspector only (scrollIntoView would also scroll the page frame, which hides the toolbar).
    await page.evaluate((rows) => {
      const g = document.querySelector(rows);
      for (let e = g.parentElement; e && !e.classList.contains('ab-page'); e = e.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight) {
          e.scrollTop += g.getBoundingClientRect().top - e.getBoundingClientRect().top - 8;
          break;
        }
      }
    }, ROWS);
    await dismissToasts(page);
    await settle(page, 300);
    await capture(page, combo, p, 'Alliance rule warnings', { shotAlways: true });
  });
  if (!shown) return;
  await step(combo, p, 'Alliance rule in Project settings', async () => {
    await page.evaluate(() => document.querySelector('.ab-toolbar button[aria-label="Project settings"]')?.click());
    await page.waitForSelector('[aria-modal="true"] .ab-ps-tabs [role="tab"]', { timeout: 3000 });
    await page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"] .ab-ps-tabs [role="tab"]')].find((t) => /^field/i.test(t.textContent.trim()))?.click());
    await page.waitForFunction(() => [...document.querySelectorAll('[aria-modal="true"] button')].some((b) => b.textContent.trim() === 'Use Rotate 180°'), { timeout: 3000 });
    await page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"] button')].find((b) => b.textContent.trim() === 'Use Rotate 180°').scrollIntoView({ block: 'center' }));
    await settle(page, 300);
    await capture(page, combo, p, 'Alliance rule in Project settings', { shotAlways: true });
    await closeDialogs(page);
  });
  await step(combo, p, 'Alliance rule: both buttons', async () => {
    if (!(await press('Move it'))) throw new Error('"Move it" not found in the Issues panel');
    await sleep(200);
    if (await has('Move it')) throw new Error('"Move it" did not move the no-go area');
    if (!(await press('Use Rotate 180°'))) throw new Error('"Use Rotate 180°" not found in the Issues panel');
    await sleep(200);
    if (await page.$(ROWS)) throw new Error('A warning about the alliance rule is left after both buttons');
  });
}
