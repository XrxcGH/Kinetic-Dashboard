import fs from 'node:fs';
import path from 'node:path';
import { APP } from '../options.mjs';
import { sleep } from '../util.mjs';
import { capture, clickMenuItem, closeDialogs, dismissToasts, settle, step } from '../screen.mjs';

/**
 * Auto Builder: Import from PathPlanner, in the deep combos after the example autos.
 * The Location menu's "Import a file…" gets Kinetic's own synthetic PathPlanner files (tests/fixtures/interop/
 * pathplanner, nothing copied from PathPlanner) through the file chooser: the field step, then the report with every
 * kind of file (a path, an auto, settings.json, navgrid.json, and a refused Choreo auto), canceled so the project stays
 * as it was.  Then the path and auto files alone are imported, and the imported auto is captured on the field (its
 * preview).  The imported files stay unsaved, as the examples do.
 */
export async function visitAutoBuilderImport(page, combo, p) {
  const FIX = path.join(APP, 'tests', 'fixtures', 'interop', 'pathplanner');
  const files = ['paths/Sample Curve.path', 'paths/Old Style.path', 'autos/Two Piece.auto', 'settings.json', 'navgrid.json', 'autos/Choreo Run.auto'].map((f) => path.join(FIX, f));
  if (!files.every((f) => fs.existsSync(f))) return;
  const DIALOG = '[aria-modal="true"] .ab-import';
  const pick = async (list) => {
    await closeDialogs(page);
    const opened = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
    if (!opened) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      clickMenuItem(page, /^Import a file/).then((ok) => {
        if (!ok) throw new Error('"Import a file…" not found in the Location menu');
      }),
    ]);
    await chooser.accept(list);
    await page.waitForSelector(`${DIALOG}[data-import-stage="field"]`, { timeout: 8000 });
  };
  const toReport = async () => {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => /^\s*continue\s*$/i.test(x.textContent || ''));
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('"Continue" not found in the import dialog');
    await page.waitForSelector(`${DIALOG}[data-import-stage="report"]`, { timeout: 3000 });
  };
  const opened = await step(combo, p, 'Dialog: Import from PathPlanner, field', async () => {
    await pick(files);
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from PathPlanner, field', { shotAlways: true });
  });
  if (!opened) return;
  await step(combo, p, 'Dialog: Import from PathPlanner, report', async () => {
    await toReport();
    await page.evaluate(() => document.querySelector('[aria-modal="true"] .ab-import-converted')?.setAttribute('open', ''));
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from PathPlanner, report', { shotAlways: true });
    await closeDialogs(page);
  });
  await step(combo, p, 'Imported from PathPlanner', async () => {
    await pick(files.slice(0, 3));
    await toReport();
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => /^\s*import\s*$/i.test(x.textContent || ''));
      if (b && !b.disabled) b.click();
      return !!b && !b.disabled;
    });
    if (!ok) throw new Error('"Import" is missing or off in the import dialog');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"] .ab-import'), { timeout: 3000 });
    await page.waitForSelector('.ab-page canvas.ab-canvas-surface', { timeout: 5000 });
    await settle(page);
    await capture(page, combo, p, 'Imported from PathPlanner', { shotAlways: true });
    if (await dismissToasts(page)) await settle(page, 250);
  });
  await closeDialogs(page).catch(() => {});
}

// Import from Choreo: a .chor and two .traj files (one split), the report with "Sampled, read-only" and
// "Re-fit to editable anchors", then one sampled trajectory imported, with the Inspector's read-only card.
export async function visitAutoBuilderChoreo(page, combo, p) {
  const FIX = path.join(APP, 'tests', 'fixtures', 'interop', 'choreo');
  const files = ['S Curve.traj', 'Two Parts.traj', 'Swerve Project.chor'].map((f) => path.join(FIX, f));
  if (!files.every((f) => fs.existsSync(f))) return;
  const DIALOG = '[aria-modal="true"] .ab-import';
  const clickButton = (re) =>
    page.evaluate((src) => {
      const rx = new RegExp(src, 'i');
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => rx.test((x.textContent || '').trim()));
      if (b && !b.disabled) b.click();
      return !!b && !b.disabled;
    }, re.source);
  const toReport = async (list) => {
    await closeDialogs(page);
    const menu = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
    if (!menu) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      clickMenuItem(page, /^Import a file/).then((ok) => {
        if (!ok) throw new Error('"Import a file…" not found in the Location menu');
      }),
    ]);
    await chooser.accept(list);
    await page.waitForSelector(`${DIALOG}[data-import-stage="field"]`, { timeout: 8000 });
    if (!(await clickButton(/^continue$/))) throw new Error('"Continue" not found in the import dialog');
    await page.waitForSelector(`${DIALOG}[data-import-stage="report"] .ab-import-mode`, { timeout: 3000 });
  };
  const opened = await step(combo, p, 'Dialog: Import from Choreo, report', async () => {
    await toReport(files);
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from Choreo, report', { shotAlways: true });
  });
  if (!opened) return;
  await step(combo, p, 'Dialog: Import from Choreo, re-fit', async () => {
    if (!(await clickButton(/^re-fit to editable anchors$/))) throw new Error('"Re-fit to editable anchors" not found');
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from Choreo, re-fit', { shotAlways: true });
    if (!(await clickButton(/^sampled, read-only$/))) throw new Error('"Sampled, read-only" not found');
    await closeDialogs(page);
  });
  await step(combo, p, 'Imported from Choreo, read-only path', async () => {
    await toReport(files.slice(0, 1));
    if (!(await clickButton(/^import$/))) throw new Error('"Import" is missing or off in the import dialog');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"] .ab-import'), { timeout: 3000 });
    await page.waitForSelector('.ab-inspector .ab-sampled', { timeout: 5000 });
    await settle(page);
    await capture(page, combo, p, 'Imported from Choreo, read-only path', { shotAlways: true });
    if (await dismissToasts(page)) await settle(page, 250);
  });
  await closeDialogs(page).catch(() => {});
}

// Export for PathPlanner: the field step with the three file switches, then the report (after the Choreo
// visit, so a read-only sampled path shows its refusal).  The folder step needs the desktop app, so it is not opened.
export async function visitAutoBuilderPathPlannerExport(page, combo, p) {
  const DIALOG = '[aria-modal="true"] .ab-import';
  const clickButton = (re) =>
    page.evaluate((src) => {
      const rx = new RegExp(src, 'i');
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => rx.test((x.textContent || '').trim()));
      if (b && !b.disabled) b.click();
      return !!b && !b.disabled;
    }, re.source);
  const opened = await step(combo, p, 'Dialog: Export for PathPlanner, field', async () => {
    await closeDialogs(page);
    const menu = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
    if (!menu) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    if (!(await clickMenuItem(page, /^Export for PathPlanner/))) throw new Error('"Export for PathPlanner…" not found in the Location menu');
    await page.waitForSelector(`${DIALOG}[data-export-stage="field"]`, { timeout: 8000 });
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Export for PathPlanner, field', { shotAlways: true });
  });
  if (!opened) return;
  await step(combo, p, 'Dialog: Export for PathPlanner, report', async () => {
    if (!(await clickButton(/^continue$/))) throw new Error('"Continue" is missing or off in the export dialog');
    await page.waitForSelector(`${DIALOG}[data-export-stage="report"]`, { timeout: 3000 });
    await page.evaluate(() => document.querySelector('[aria-modal="true"] .ab-import-converted')?.setAttribute('open', ''));
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Export for PathPlanner, report', { shotAlways: true });
  });
  await closeDialogs(page).catch(() => {});
}
