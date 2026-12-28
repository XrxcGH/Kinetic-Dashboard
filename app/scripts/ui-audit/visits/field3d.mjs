import { errors } from '../run.mjs';
import { capture, settle, step } from '../screen.mjs';

/** The states of a plain combo (combos.mjs): the view, and one of each kind of panel and dialog. */
export const FIELD3D_PLAIN = [
  'Box robot',
  'Demo robot',
  'Layers panel: only the field',
  'Points of interest: editor',
  'Measure: manual pose',
  'Components: editor',
  'Objects: robot, ghost, and trajectory',
  'Import CAD: choose a file',
  'Official field: dialog',
  'Pose source: idle',
];

/**
 * 3D Field: walks the states the page registers on window.__kinetic3d (pages/field3d/
 * auditStates.ts) in their order, enters each, and captures it. A new state is added in the page's own files,
 * never here. A state counts only once a rendered frame is confirmed (sample() reads back a grid of pixels from a frame
 * drawn right then: one color means a blank canvas); if the view could not start, the page's message is reported.
 * `only`: just these states, in the page's order.
 */
export async function visitField3d(page, combo, p, only = null) {
  const ready = await page
    .waitForFunction(() => !!window.__kinetic3d || !!document.querySelector('[data-f3-missing]'), { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (!ready) {
    errors.push({ combo: combo.label, where: `${p.label} › states`, message: 'window.__kinetic3d is missing (a production build, or the 3D view did not load): no 3D state was laid out' });
    return;
  }
  // The panels register their states before the view does: the first load of the 3D code can take a while.
  await page.waitForFunction(() => window.__kinetic3d?.sample().status !== 'none' || !!document.querySelector('[data-f3-missing]'), { timeout: 60000 }).catch(() => {});
  const missing = await page.evaluate(() => document.querySelector('[data-f3-missing]')?.textContent?.trim() || '');
  if (missing) {
    errors.push({ combo: combo.label, where: `${p.label} › 3D view`, message: `The 3D view did not start in this browser; the page showed: ${missing.slice(0, 240)}` });
    return;
  }
  const all = await page.evaluate(() => window.__kinetic3d.listStates());
  const names = only ? all.filter((n) => only.includes(n)) : all;
  for (const n of only ?? []) if (!all.includes(n)) errors.push({ combo: combo.label, where: `${p.label} › ${n}`, message: 'The page has no such state any more: change FIELD3D_PLAIN (visits/field3d.mjs)' });
  // Each state needs a frame WebGL drew in; one flat color is fine for a single view (a Robot camera can sit against a
  // wall), but at least one state has to show more than one color, or the canvas is blank.
  let colorful = false;
  for (const name of names) {
    await step(combo, p, name, async () => {
      if (!(await page.evaluate((n) => window.__kinetic3d.enter(n), name))) throw new Error(`The 3D Field state "${name}" could not be entered`);
      await settle(page, 250);
      const s = await page.evaluate(() => window.__kinetic3d.sample());
      if (!(s.calls > 0)) throw new Error(`No rendered 3D frame in "${name}" (status ${s.status}, ${s.calls} draw calls): is SwiftShader available?`);
      if (s.distinct > 1) colorful = true;
      await capture(page, combo, p, name, { shotAlways: true });
    });
  }
  if (names.length && !colorful) errors.push({ combo: combo.label, where: `${p.label} › 3D view`, message: 'Every 3D state showed one flat color: the canvas looks blank (is SwiftShader available?)' });
}
