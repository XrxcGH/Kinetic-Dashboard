import fs from 'node:fs';
import path from 'node:path';
import { APP, SETTLE_MS } from '../options.mjs';
import { sleep } from '../util.mjs';
import { readPages } from '../combos.mjs';
import { capture, closeDialogs, dismissToasts, goPage, settle, step } from '../screen.mjs';
import { visitAutoBuilderExport } from './png-export.mjs';

// Without the Field settings "No-go areas" check box, the Autos page part of the Auto Builder step is skipped (main()
// adds a note), so a missing control is not reported as an error.
export const HAS_NOGO_SETTING = (() => {
  try {
    return /showKeepOuts/.test(fs.readFileSync(path.join(APP, 'src', 'widgets', 'special', 'fieldConfig.ts'), 'utf8'));
  } catch {
    return false;
  }
})();

/**
 * Auto Builder (every combo, before the generic tabs and view switches, so they see the editor and not the first-run
 * card): "Start with example autos" on the first-run card, then in the deep combos an example path, each tab of
 * Project settings, the File list drawer (narrow windows), and the "No-go areas" overlay on the Autos & Field page,
 * which takes the open Auto Builder project as its source. Each combo is a fresh browser context, so nothing leaks.
 */
export async function visitAutoBuilder(page, combo, p) {
  const started = await step(combo, p, 'Example autos', async () => {
    const firstRun = await page.evaluate(() => !!document.querySelector('.ab-firstrun'));
    if (firstRun) {
      // startUnsaved asks nothing when there is no unsaved work, so no confirmation follows the click.
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.ab-firstrun .ab-option')].find((x) => x.querySelector('.ab-option-title')?.textContent.trim() === 'Start with example autos');
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('"Start with example autos" not found on the Auto Builder first-run card');
    }
    await page.waitForSelector('.ab-page .ab-toolbar', { timeout: 10000 });
    await page.waitForSelector('.ab-page canvas.ab-canvas-surface', { timeout: 10000 });
    await settle(page);
    await capture(page, combo, p, 'Example autos', { shotAlways: true });
    if (await dismissToasts(page)) await settle(page, 250);
  });
  if (!started || !combo.deep) return;

  const narrow = () => page.evaluate(() => !!document.querySelector('.ab-page.ab-narrow'));
  const drawerOpen = () => page.evaluate(() => !!document.querySelector('.ab-page .ab-col-browser'));
  const toggleDrawer = () => page.evaluate(() => document.querySelector('.ab-toolbar button[aria-label="File list"]')?.click());
  // Only the narrow overlay closes: in wider windows the file list is a docked column and Escape would clear the
  // editor's selection instead.
  const closeDrawer = async () => {
    if (!(await narrow()) || !(await drawerOpen())) return;
    await page.keyboard.press('Escape'); // the drawer has the focus and closes on Escape
    await sleep(150);
    if (await drawerOpen()) await page.evaluate(() => document.querySelector('.ab-page .ab-scrim')?.click());
    await sleep(150);
  };

  await step(combo, p, 'Example path', async () => {
    if (!(await drawerOpen())) {
      await toggleDrawer(); // the overlay in narrow windows, or the docked column if it was hidden
      await page.waitForSelector('.ab-page .ab-col-browser', { timeout: 3000 });
    }
    const hasTab = await page.evaluate(() => {
      const tab = [...document.querySelectorAll('#ab-browser [role="tab"]')].find((t) => /^paths/i.test(t.textContent.trim()));
      tab?.click();
      return !!tab;
    });
    if (!hasTab) throw new Error('Paths tab not found in the Auto Builder file list');
    await sleep(150);
    const picked = await page.evaluate(() => {
      const b = document.querySelector('#ab-browser section.ab-group:not(.ab-group-robot):not(.ab-group-errors) li.ab-row > button.ab-row-main');
      b?.click();
      return b ? b.textContent.trim() : null;
    });
    if (!picked) throw new Error('No path in the Auto Builder file list after adding the examples');
    // The row turns active, or (narrow windows) the overlay closes as soon as the file opens.
    await page
      .waitForFunction(() => !document.querySelector('#ab-browser') || !!document.querySelector('#ab-browser li.ab-row.active'), { timeout: 3000 })
      .catch(() => {});
    await closeDrawer(); // opening a file closes the overlay; this covers the case where it did not
    await settle(page);
    await capture(page, combo, p, 'Example path');
  });

  await step(combo, p, 'Project settings', async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar button[aria-label="Project settings"]');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('Project settings button not found in the Auto Builder toolbar');
    await page.waitForSelector('[aria-modal="true"] .ab-ps-tabs [role="tab"]', { timeout: 3000 });
  });
  // Outside step(), so a failure here must not throw: pool() would end the whole run.
  const tabs = await page
    .evaluate(() => [...document.querySelectorAll('[aria-modal="true"] .ab-ps-tabs [role="tab"]')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()))
    .catch(() => []);
  for (let i = 0; i < tabs.length; i++) {
    const state = `Project settings: ${tabs[i]}`;
    await step(combo, p, state, async () => {
      const ok = await page.evaluate((ti) => {
        const t = document.querySelectorAll('[aria-modal="true"] .ab-ps-tabs [role="tab"]')[ti];
        t?.click();
        return !!t;
      }, i);
      if (!ok) throw new Error(`Project settings tab "${tabs[i]}" not found`);
      await settle(page, Math.min(SETTLE_MS, 400));
      await capture(page, combo, p, state, { shotAlways: i === 0 });
    });
  }
  await closeDialogs(page).catch(() => {});

  if (await narrow().catch(() => false)) {
    await step(combo, p, 'File list drawer', async () => {
      if (!(await drawerOpen())) await toggleDrawer();
      await page.waitForSelector('.ab-page .ab-col-browser', { timeout: 3000 });
      await settle(page, Math.min(SETTLE_MS, 400));
      await capture(page, combo, p, 'File list drawer', { shotAlways: true });
      await closeDrawer();
    });
  }

  await visitAutoBuilderExport(page, combo, p);

  // Last: the Autos & Field page with the project's no-go areas. "autos" comes before "autobuilder" in the page
  // order, so the normal visit did not see the overlay. The Autos page field settings persist, so untick it again.
  if (!HAS_NOGO_SETTING) return;
  const autos = readPages().find((x) => x.id === 'autos');
  if (!autos) return;
  const setNoGo = async (on) => {
    await closeDialogs(page);
    const opened = await page.evaluate(() => {
      const b = document.querySelector('main.page button[aria-label="Field settings"], main.page button[title="Field settings"]');
      b?.click();
      return !!b;
    });
    if (!opened) throw new Error('Field settings button not found on the Autos & Field page');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const found = await page.evaluate((want) => {
      const box = [...document.querySelectorAll('[aria-modal="true"] label')]
        .filter((l) => /^no-go areas\b/i.test(l.textContent.replace(/\s+/g, ' ').trim()))
        .map((l) => l.querySelector('input[type="checkbox"]'))
        .find(Boolean);
      if (box && box.checked !== want) box.click();
      return !!box;
    }, on);
    if (!found) throw new Error('"No-go areas" check box not found in the Autos & Field page Field settings');
    await sleep(150);
    await closeDialogs(page);
  };
  await step(combo, autos, 'No-go areas on', async () => {
    await goPage(page, autos);
    await setNoGo(true);
    await settle(page);
    await capture(page, combo, autos, 'No-go areas on', { shotAlways: true });
  });
  await step(combo, autos, 'No-go areas off', async () => {
    await setNoGo(false);
  });
  await step(combo, p, 'back to the Auto Builder', async () => {
    await closeDialogs(page);
    await goPage(page, p);
    await page.waitForSelector('.ab-page .ab-toolbar', { timeout: 10000 });
    await settle(page, 250);
  });
}

/**
 * The AUTO estimate of the Auto Builder, in the deep combos after
 * visitAutoBuilder added the example autos: the example named commands get pieces and a score in Project settings >
 * Controller and commands ("intake" takes in 5 pieces, more than the season allows, and "score" scores the season's
 * first counted achievement), the "Two cycle" example auto opens (the held-count line with a step above the limit,
 * and the "Estimated AUTO" chip), the chip's popover opens, and the Issues panel's Rules group shows.  The commands are
 * put back afterward.  With no season pack the chip's empty state is captured instead and the Rules group is skipped.
 */
export async function visitAutoEstimate(page, combo, p) {
  const openCommands = async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar button[aria-label="Project settings"]');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('Project settings button not found in the Auto Builder toolbar');
    await page.waitForSelector('[aria-modal="true"] .ab-ps-tabs [role="tab"]', { timeout: 3000 });
    const tab = await page.evaluate(() => {
      const t = [...document.querySelectorAll('[aria-modal="true"] .ab-ps-tabs [role="tab"]')].find((x) => /^controller and commands/i.test(x.textContent.trim()));
      t?.click();
      return !!t;
    });
    if (!tab) throw new Error('"Controller and commands" tab not found in Project settings');
    await page.waitForSelector('[aria-modal="true"] .ab-named-list', { timeout: 3000 });
  };
  /** Sets a field of a named command's editor by its label: a select (by value) or a text field. */
  const setNamed = async (name, label, value) => {
    const res = await page.evaluate(
      (n, l, v) => {
        const item = [...document.querySelectorAll('[aria-modal="true"] .ab-named-list li.ab-mech')].find((li) => li.querySelector('.ab-named-name')?.textContent.trim() === n);
        if (!item) return `command "${n}" not listed`;
        const lab = [...item.querySelectorAll('label')].find((x) => x.textContent.trim() === l);
        const el = lab && document.getElementById(lab.htmlFor);
        if (!el) return `field "${l}" of "${n}" not found`;
        if (el.tagName === 'SELECT') {
          if (v && ![...el.options].some((o) => o.value === v)) v = [...el.options].find((o) => o.value && !/not in the season/.test(o.textContent))?.value ?? v;
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v);
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('blur', { bubbles: true }));
        }
        return '';
      },
      name,
      label,
      value,
    );
    if (res) throw new Error(`Project settings: ${res}`);
    await sleep(150);
  };
  const narrow = () => page.evaluate(() => !!document.querySelector('.ab-page.ab-narrow'));
  const openAuto = async (name) => {
    if (!(await page.evaluate(() => !!document.querySelector('.ab-page .ab-col-browser')))) {
      await page.evaluate(() => document.querySelector('.ab-toolbar button[aria-label="File list"]')?.click());
      await page.waitForSelector('.ab-page .ab-col-browser', { timeout: 3000 });
    }
    const tab = await page.evaluate(() => {
      const t = [...document.querySelectorAll('#ab-browser [role="tab"]')].find((x) => /^autos/i.test(x.textContent.trim()));
      t?.click();
      return !!t;
    });
    if (!tab) throw new Error('Autos tab not found in the Auto Builder file list');
    await sleep(150);
    const picked = await page.evaluate((n) => {
      const b = [...document.querySelectorAll('#ab-browser li.ab-row > button.ab-row-main')].find((x) => x.textContent.trim().startsWith(n));
      b?.click();
      return !!b;
    }, name);
    if (!picked) throw new Error(`Auto "${name}" not found in the Auto Builder file list`);
    await sleep(200);
    if ((await narrow()) && (await page.evaluate(() => !!document.querySelector('.ab-page .ab-col-browser')))) {
      await page.keyboard.press('Escape');
      await sleep(150);
    }
  };

  let edited = false;
  const ok = await step(combo, p, 'AUTO estimate', async () => {
    await openCommands();
    // set before the first edit, so a step that fails halfway still puts the commands back
    edited = true;
    await setNamed('intake', 'Takes in', 'count');
    await setNamed('intake', 'Pieces in', '5');
    await setNamed('score', 'Scores', 'hiveTip');
    await closeDialogs(page);
    await openAuto('Two cycle');
    await page.waitForSelector('.ab-timeline .ab-est-chip', { timeout: 5000 });
    await settle(page);
    await capture(page, combo, p, 'AUTO estimate', { shotAlways: true });
  });
  if (ok) {
    await step(combo, p, 'AUTO estimate popover', async () => {
      await page.evaluate(() => document.querySelector('.ab-timeline .ab-est-chip')?.click());
      await page.waitForFunction(() => {
        const pop = document.querySelector('.ab-est-pop');
        return !!pop && getComputedStyle(pop).visibility !== 'hidden';
      }, { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'AUTO estimate popover', { shotAlways: true });
      await page.keyboard.press('Escape');
      await sleep(150);
      if (await page.evaluate(() => !!document.querySelector('.ab-est-pop'))) throw new Error('Escape did not close the AUTO estimate popover');
    });
    await step(combo, p, 'Rules rows', async () => {
      const hasPack = await page.evaluate(() => !document.querySelector('.ab-timeline .ab-est-chip.ab-est-empty'));
      if (!hasPack) return; // no season pack: no Rules rows to show beyond the AUTO length
      // Scroll the inspector only (scrollIntoView would also scroll the page frame, which hides the toolbar).
      const found = await page.evaluate(() => {
        const g = document.querySelector('.ab-col-inspector .ab-issue-group[data-group="rules"]');
        if (!g) return false;
        for (let e = g.parentElement; e && !e.classList.contains('ab-page'); e = e.parentElement) {
          const s = getComputedStyle(e).overflowY;
          if ((s === 'auto' || s === 'scroll') && e.scrollHeight > e.clientHeight) {
            e.scrollTop += g.getBoundingClientRect().top - e.getBoundingClientRect().top - 8;
            break;
          }
        }
        return true;
      });
      if (!found) throw new Error('The Rules group is not in the Issues panel of the "Two cycle" auto');
      await settle(page, 300);
      await capture(page, combo, p, 'Rules rows', { shotAlways: true });
    });
  }
  await step(combo, p, 'AUTO estimate: commands put back', async () => {
    if (!edited) return;
    await openCommands();
    await setNamed('intake', 'Takes in', 'none');
    await setNamed('score', 'Scores', '');
    await closeDialogs(page);
  });
}
