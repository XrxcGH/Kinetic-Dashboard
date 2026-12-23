import fs from 'node:fs';
import path from 'node:path';
import { APP } from '../options.mjs';
import { sleep } from '../util.mjs';
import { capture, clickMain, clickMenuItem, closeDialogs, settle, step } from '../screen.mjs';

// The PNG export entry points of the Autos & Field page and the Dashboard Field widget; a step whose button the source
// does not have is skipped (main() adds a note).
const srcHas = (rel, re) => {
  try {
    const p = path.join(APP, 'src', rel);
    const files = fs.statSync(p).isDirectory() ? fs.readdirSync(p, { recursive: true }).map((f) => path.join(p, String(f))).filter((f) => /\.tsx?$/.test(f)) : [p];
    return files.some((f) => re.test(fs.readFileSync(f, 'utf8')));
  } catch {
    return false;
  }
};
export const HAS_AUTOS_EXPORT = srcHas('pages/AutosPage.tsx', /ExportPngButton|Export PNG/) || srcHas('pages/autos', /ExportPngButton|Export PNG/);
export const HAS_FIELD_EXPORT = srcHas('widgets', /Export PNG/);

/** Opens the PNG export options (the split button's "Export choices" → "Options…") and audits the dialog. */
export async function exportDialog(page, combo, p, state) {
  await step(combo, p, state, async () => {
    if (!(await clickMain(page, /^Export choices/))) return; // no Export PNG on this screen
    await sleep(200);
    if (!(await clickMenuItem(page, /^Options/))) throw new Error('"Options…" not found in the Export PNG menu');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 700); // the preview canvas renders after the fonts
    await capture(page, combo, p, state, { shotAlways: true });
    await closeDialogs(page);
  });
}

/** Opens "Export all … as PNG" from the menu `openMenu` opens (its item matching `item`) and audits it once the routes are listed. */
async function exportAllDialog(page, combo, p, state, openMenu, item) {
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    if (!(await openMenu())) throw new Error(`The menu with "${item.source}" was not found`);
    await sleep(200);
    if (!(await clickMenuItem(page, item))) throw new Error(`"${item.source}" not found in the menu`);
    await page.waitForSelector('[aria-modal="true"] .xp-all', { timeout: 3000 });
    // the list loads when the dialog opens ("Looking for routes…" until then)
    await page.waitForFunction(() => !/Looking for routes/.test(document.querySelector('[aria-modal="true"] .xp-all')?.textContent || ''), { timeout: 5000 }).catch(() => {});
    await settle(page, 400);
    await capture(page, combo, p, state, { shotAlways: true });
    await closeDialogs(page);
  });
}

/** Autos & Field: the Export PNG options dialog and "All routes…" (skipped while the page has none). */
export async function visitAutosExport(page, combo, p) {
  if (!HAS_AUTOS_EXPORT) return;
  await exportDialog(page, combo, p, 'Dialog: Export PNG');
  await exportAllDialog(page, combo, p, 'Dialog: Export all routes as PNG', () => clickMain(page, /^Export choices/), /^All routes/);
}

/** Auto Builder: the Location menu's "Export <file> as PNG…" and "Export all autos as PNG…" (deep combos). */
export async function visitAutoBuilderExport(page, combo, p) {
  const openLoc = () =>
    page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
  await step(combo, p, 'Dialog: Export the open file as PNG', async () => {
    await closeDialogs(page);
    if (!(await openLoc())) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    if (!(await clickMenuItem(page, /^Export (?!all autos|the project).+ as PNG/))) throw new Error('"Export <file> as PNG…" not found in the Location menu');
    await page.waitForSelector('[aria-modal="true"] canvas[data-export-preview]', { timeout: 3000 });
    await settle(page, 700); // the preview canvas renders after the fonts
    await capture(page, combo, p, 'Dialog: Export the open file as PNG', { shotAlways: true });
    await closeDialogs(page);
  });
  await exportAllDialog(page, combo, p, 'Dialog: Export all autos as PNG', openLoc, /^Export all autos as PNG/);
}

/** Dashboard: the Field widget's Export PNG, in its "Tools" (or "More tools") menu (skipped while the widget has none). */
export async function visitFieldExport(page, combo, p) {
  if (!HAS_FIELD_EXPORT) return;
  const state = 'Dialog: Field widget Export PNG';
  await step(combo, p, state, async () => {
    // in the Tools menu; a card that always shows its tools has a button for it, or More tools when it is small
    const how = await page.evaluate(() => {
      const fields = [...document.querySelectorAll('[data-widget-id]')].filter((w) => w.querySelector('canvas') && /field/i.test(w.getAttribute('aria-label') || w.textContent || ''));
      const named = (x, re) => re.test(`${x.getAttribute('aria-label') || ''} ${x.getAttribute('title') || ''} ${x.textContent || ''}`);
      for (const w of fields) {
        const buttons = [...w.querySelectorAll('button')].filter((x) => x.getBoundingClientRect().width > 0);
        const direct = buttons.find((x) => named(x, /export png/i));
        if (direct) {
          direct.click();
          return 'direct';
        }
        const more = buttons.find((x) => named(x, /more tools|field tools/i));
        if (more) {
          more.click();
          return 'more';
        }
      }
      return null;
    });
    if (!how) return; // no Field widget on this layout
    await sleep(200);
    if (how === 'more' && !(await clickMenuItem(page, /Export PNG/))) {
      await closeDialogs(page);
      return;
    }
    // a split button opens its menu first; its "Options…" opens the dialog
    if (!(await page.$('[aria-modal="true"]')) && !(await clickMenuItem(page, /^Options/))) {
      await closeDialogs(page);
      return;
    }
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 700);
    await capture(page, combo, p, state, { shotAlways: true });
    await closeDialogs(page);
  });
}
