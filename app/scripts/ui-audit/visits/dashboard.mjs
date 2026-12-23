import { errors, runNotes } from '../run.mjs';
import { sleep } from '../util.mjs';
import { CHECKS, ensureConnection } from '../browser.mjs';
import { capture, captureHere, clickMenuItem, closeDialogs, dismissToasts, goPage, settle, step } from '../screen.mjs';
import { visitMenus } from './any-page.mjs';

/** Dashboard extras: side panel closed / Widgets / Topics, menus, Shortcuts, About, three widget settings dialogs. */
export async function visitDashboard(page, combo, p) {
  const panelOpen = () => page.evaluate(() => document.querySelector('.dash-panel-toggle')?.getAttribute('aria-pressed') === 'true');
  await step(combo, p, 'Side panel closed', async () => {
    if (await panelOpen()) await page.click('.dash-panel-toggle');
    await settle(page, 300);
    await capture(page, combo, p, 'Side panel closed');
  });
  await step(combo, p, 'Add widget (side panel: Widgets)', async () => {
    await page.click('.titlebar button.tb-action[title="Add a widget (A)"]');
    await settle(page, 400);
    await capture(page, combo, p, 'Add widget (side panel: Widgets)', { shotAlways: true });
  });
  await step(combo, p, 'Side panel: Topics', async () => {
    const ok = await page.evaluate(() => {
      const t = [...document.querySelectorAll('.sd-tabs [role="tab"]')].find((x) => /topic/i.test(x.textContent));
      t?.click();
      return !!t;
    });
    if (!ok) return;
    await settle(page, 400);
    await capture(page, combo, p, 'Side panel: Topics');
  });
  await step(combo, p, 'close panel', async () => {
    if (await panelOpen()) await page.click('.dash-panel-toggle');
    await settle(page, 200);
  });
  await visitMenus(page, combo, p);
  await visitEditMenu(page, combo, p);
  await step(combo, p, 'Dialog: Keyboard shortcuts', async () => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.type('?');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Keyboard shortcuts', { shotAlways: true });
    await closeDialogs(page);
  });
  // Help > About Kinetic (the title bar's app-wide item) opens Settings > About; capture it, then come back.
  await step(combo, p, 'Help: About Kinetic (Settings › About)', async () => {
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('[role="menubar"] [role="menuitem"]')];
      // The Help menu, or the single Menu button of a narrow title bar (every menu under its name).
      (btns.find((m) => /^help$/i.test(m.textContent.trim())) ?? btns.find((m) => /^menu$/i.test(m.textContent.trim())))?.click();
    });
    await sleep(200);
    const ok = await page.evaluate(() => {
      const it = [...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] button')].find((m) => /about kinetic/i.test(m.textContent));
      it?.click();
      return !!it;
    });
    if (!ok) throw new Error('Help › About Kinetic menu item not found');
    await page.waitForSelector('#settings-about', { timeout: 5000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Help: About Kinetic (Settings › About)', { shotAlways: true });
    await closeDialogs(page);
    await goPage(page, p);
    await settle(page, 300);
  });
  // widget settings for three different widgets (a field first when there is one)
  const picks = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('.wf .wf-btn-settings')].filter((b) => b.getBoundingClientRect().width > 0);
    const named = btns.map((b) => ({ id: b.closest('[data-widget-id]')?.getAttribute('data-widget-id'), title: (b.getAttribute('aria-label') || '').replace(/^Settings for /, ''), hasCanvas: !!b.closest('.wf')?.querySelector('canvas') }));
    const out = [];
    const field = named.find((n) => /field/i.test(n.title));
    if (field) out.push(field);
    const canvas = named.find((n) => n.hasCanvas && !out.includes(n));
    if (canvas) out.push(canvas);
    for (const n of named) if (out.length < 3 && !out.includes(n) && !out.some((o) => o.title === n.title)) out.push(n);
    return out.slice(0, 3);
  });
  for (const w of picks) {
    const state = `Dialog: Widget settings (${w.title})`;
    await step(combo, p, state, async () => {
      await page.evaluate((id) => document.querySelector(`[data-widget-id="${id}"] .wf-btn-settings`)?.click(), w.id);
      await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, state, { shotAlways: true });
      await closeDialogs(page);
    });
  }
}

/**
 * Opens the title bar menu with the Dashboard's Edit items: Edit, or the single Menu button at level 4.  Right after a
 * menu closed with Escape, the first click on its button can be taken as "close", so it clicks again when no menu opened.
 */
async function openEditMenu(page) {
  for (let i = 0; i < 2; i++) {
    const found = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.titlebar [role="menubar"] [role="menuitem"]')];
      const name = (m) => m.textContent.replace(/\s+/g, ' ').trim();
      const b = btns.find((m) => /^edit$/i.test(name(m))) ?? btns.find((m) => /^menu$/i.test(name(m)));
      b?.click();
      return !!b;
    });
    if (!found) return false;
    if (await page.waitForSelector('[role="menu"]', { timeout: 600 }).then(() => true, () => false)) return true;
  }
  return false;
}

/**
 * The Dashboard's Edit menu: with the layout locked through "Lock layout", the item
 * shows the closed padlock and the ✓ (checked, then unlocked again); then "Clear layout…" opens its confirmation,
 * which is checked and cancelled, and the layout keeps its widgets.
 */
async function visitEditMenu(page, combo, p) {
  const lockItem = () =>
    page.evaluate(() => {
      const it = [...document.querySelectorAll('[role="menu"] [role="menuitemcheckbox"]')].find((m) => /lock layout/i.test(m.textContent || ''));
      return it ? { checked: it.getAttribute('aria-checked') === 'true', icon: !!it.querySelector('.menu-icon svg'), check: (it.querySelector('.menu-check')?.textContent || '').trim() } : null;
    });
  const toggleLock = async () => {
    await closeDialogs(page);
    if (!(await openEditMenu(page))) throw new Error('The Edit menu was not found in the title bar');
    await sleep(200);
    if (!(await clickMenuItem(page, /^\s*Lock layout/))) throw new Error('"Lock layout" not found in the Edit menu');
    await sleep(250);
    if (await dismissToasts(page)) await sleep(150);
  };
  await step(combo, p, 'Menu: Edit (layout locked)', async () => {
    // start unlocked (the tab-strip Lock tool), so the menu's toggle locks
    if (await page.evaluate(() => document.querySelector('.dash-lock')?.getAttribute('aria-pressed') === 'true')) {
      await page.click('.dash-lock');
      await sleep(200);
      await dismissToasts(page);
    }
    await toggleLock();
    try {
      await closeDialogs(page);
      await openEditMenu(page);
      await settle(page, 250);
      const it = await lockItem();
      if (!it) throw new Error('"Lock layout" not found in the Edit menu');
      await capture(page, combo, p, 'Menu: Edit (layout locked)', { shotAlways: true });
      if (!it.checked || !it.icon || it.check !== '✓')
        throw new Error(`With the layout locked, "Lock layout" shows ${it.icon ? 'its padlock' : 'no padlock'} and ${it.check === '✓' ? 'the ✓' : 'no ✓'} (aria-checked ${it.checked})`);
    } finally {
      // unlock through the menu again; the tab-strip Lock tool is the fallback
      const locked = () => page.evaluate(() => document.querySelector('.dash-lock')?.getAttribute('aria-pressed') === 'true').catch(() => false);
      await toggleLock().catch((e) => errors.push({ combo: combo.label, where: `${p.label} › unlock`, message: String(e?.message || e).slice(0, 300) }));
      await closeDialogs(page);
      if (await locked()) {
        errors.push({ combo: combo.label, where: `${p.label} › unlock`, message: '"Lock layout" in the Edit menu did not unlock the layout; used the tab-strip Lock tool' });
        await page.click('.dash-lock').catch(() => {});
        await sleep(200);
        await dismissToasts(page);
      }
    }
  });
  await step(combo, p, 'Dialog: Clear layout', async () => {
    await closeDialogs(page);
    const count = () => page.evaluate(() => document.querySelectorAll('main.page [data-widget-id]').length);
    const before = await count();
    if (!(await openEditMenu(page))) throw new Error('The Edit menu was not found in the title bar');
    await sleep(200);
    if (!(await clickMenuItem(page, /^\s*Clear layout/))) throw new Error('"Clear layout…" not found in the Edit menu');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 }).catch(async () => {
      const why = await page.evaluate(() => ({ locked: document.querySelector('.dash-lock')?.getAttribute('aria-pressed'), toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent.slice(0, 80)) })).catch(() => ({}));
      throw new Error(`"Clear layout…" opened no confirmation (lock pressed: ${why.locked}; toasts: ${(why.toasts || []).join(' | ') || 'none'})`);
    });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Clear layout', { shotAlways: true });
    const cancelled = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Cancel');
      b?.click();
      return !!b;
    });
    if (!cancelled) await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
    await settle(page, 200);
    const after = await count();
    if (after < before) throw new Error(`Cancel on "Clear layout…" removed widgets (${before} before, ${after} after)`);
  });
}

/** The Dashboard with the side panel open (the plain-browser run and the theme sweep). */
export async function visitSidePanel(page, combo, p) {
  await step(combo, p, 'Side panel open', async () => {
    await closeDialogs(page);
    const pressed = () => page.evaluate(() => document.querySelector('.dash-panel-toggle')?.getAttribute('aria-pressed') === 'true');
    if (!(await pressed())) await page.click('.dash-panel-toggle');
    await page.waitForFunction(() => document.querySelector('.dash-panel-toggle')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 });
    await settle(page, 400);
    await capture(page, combo, p, 'Side panel open', { shotAlways: true });
  });
}

/**
 * A "Text input" tab for the deep combos (no default tab has one): Text inputs at their default size, compact (under
 * 176 px, Send becomes ↵), and wide, bound to the simulator's Auto/Route (a chooser, its only writable string topic).
 * prelude.js adds the tab to the saved layout on the next load (so a layout save on unload cannot undo it).  With
 * textInputSendButton false (the dark combos) Send shows only while there is text to send, so the tab is also checked
 * while typing (then Escape).
 */
const TEXT_INPUT_BINDING = { kind: 'topic', name: 'Auto/Route' };
const TEXT_INPUT_TAB = {
  id: 'audit-text-input',
  name: 'Text input',
  widgets: [
    { id: 'audit-ti-default', type: 'text-input', title: 'Route', x: 0, y: 0, w: 4, h: 2, config: { binding: TEXT_INPUT_BINDING } },
    { id: 'audit-ti-compact', type: 'text-input', title: 'Route', x: 4, y: 0, w: 2, h: 2, config: { binding: TEXT_INPUT_BINDING } },
    { id: 'audit-ti-wide', type: 'text-input', title: 'Route name for this match', x: 0, y: 2, w: 8, h: 2, config: { binding: TEXT_INPUT_BINDING } },
  ],
};
export async function visitTextInput(page, combo, p) {
  const sendOff = combo.appSettings?.textInputSendButton === false;
  const state = `Text input tab (Send ${sendOff ? 'while there is text' : 'always'})`;
  const selectTab = () =>
    page.evaluate((name) => {
      const t = [...document.querySelectorAll('main.page [role="tab"]')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith(name));
      t?.click();
      return !!t;
    }, TEXT_INPUT_TAB.name);
  const ok = await step(combo, p, state, async () => {
    await closeDialogs(page);
    await page.evaluate((tab) => sessionStorage.setItem('kinetic.__auditAddTab', JSON.stringify(tab)), TEXT_INPUT_TAB);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
    await page.evaluate(CHECKS);
    await ensureConnection(page, combo);
    await goPage(page, p);
    await page.waitForFunction((name) => [...document.querySelectorAll('main.page [role="tab"]')].some((x) => (x.textContent || '').trim().startsWith(name)), { timeout: 8000 }, TEXT_INPUT_TAB.name);
    if (!(await selectTab())) throw new Error('The Text input tab was not found after the reload');
    await page.waitForSelector('[data-widget-id="audit-ti-default"]', { timeout: 5000 });
    if (combo.conn === 'connected') await page.waitForSelector('[data-widget-id="audit-ti-default"] .bw-textin input', { timeout: 8000 });
    await settle(page, 400);
    await capture(page, combo, p, state, { shotAlways: true });
    if (combo.conn !== 'connected') return;
    const sends = await page.evaluate(() => document.querySelectorAll('main.page [data-widget-id^="audit-ti-"] .bw-send').length);
    if (sendOff ? sends !== 0 : sends !== TEXT_INPUT_TAB.widgets.length)
      throw new Error(`With textInputSendButton ${sendOff ? 'false' : 'true'}, ${sends} of ${TEXT_INPUT_TAB.widgets.length} Text inputs show Send before anything is typed`);
  });
  if (!ok || !sendOff || combo.conn !== 'connected') return;
  await step(combo, p, `${state}: typing`, async () => {
    await page.click('[data-widget-id="audit-ti-default"] .bw-textin input');
    await page.keyboard.type(' (edited)');
    await page.click('[data-widget-id="audit-ti-compact"] .bw-textin input');
    await page.keyboard.type('x');
    await settle(page, 300);
    const sends = await page.evaluate(() => document.querySelectorAll('main.page [data-widget-id^="audit-ti-"] .bw-send').length);
    await capture(page, combo, p, `${state}: typing`, { shotAlways: true });
    // Escape cancels each edit (nothing is sent)
    for (const id of ['audit-ti-compact', 'audit-ti-default']) {
      await page.focus(`[data-widget-id="${id}"] .bw-textin input`);
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => document.activeElement?.blur?.());
    if (sends !== 2) throw new Error(`After typing in two Text inputs, ${sends} show Send (2 expected)`);
  });
}

/**
 * Dashboard: a "Wheel vectors" tab for the deep combos (no default tab has one), laid out
 * like the Text input tab: prelude.js adds the tab to the saved layout on the next load.  One Wheel vectors card at its
 * default size, so its robot outline, legend, and resultant table are checked for clipping in every deep combo.
 */
const WHEEL_VECTORS_TAB = {
  id: 'audit-wheel-vectors',
  name: 'Wheel vectors',
  widgets: [{ id: 'audit-wv', type: 'wheelVectors', title: 'Wheel vectors', x: 0, y: 0, w: 4, h: 7, config: {} }],
};
export async function visitWheelVectors(page, combo, p) {
  const state = 'Wheel vectors tab';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    await page.evaluate((tab) => sessionStorage.setItem('kinetic.__auditAddTab', JSON.stringify(tab)), WHEEL_VECTORS_TAB);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
    await page.evaluate(CHECKS);
    await ensureConnection(page, combo);
    await goPage(page, p);
    await page.waitForFunction((name) => [...document.querySelectorAll('main.page [role="tab"]')].some((x) => (x.textContent || '').trim().startsWith(name)), { timeout: 8000 }, WHEEL_VECTORS_TAB.name);
    const picked = await page.evaluate((name) => {
      const t = [...document.querySelectorAll('main.page [role="tab"]')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith(name));
      t?.click();
      return !!t;
    }, WHEEL_VECTORS_TAB.name);
    if (!picked) throw new Error('The Wheel vectors tab was not found after the reload');
    await page.waitForSelector('[data-widget-id="audit-wv"]', { timeout: 5000 });
    await settle(page, 400);
    await capture(page, combo, p, state, { shotAlways: true });
  });
}

/**
 * Dashboard, the Flywheel tuner's "More stats" and its feedforward overlay, in the deep combos: finds
 * the tuner on any of the Dashboard's tabs, opens More stats, and presses Remember and "Suggest kV and kA" when they are
 * enabled (the suggestion card over the graph), then closes what it opened.
 */
export async function visitTunerOverlay(page, combo, p) {
  const tabsOf = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      return { n: all.length, selected: all.findIndex((t) => t.getAttribute('aria-selected') === 'true') };
    });
  const clickTab = (ti) =>
    page.evaluate((i) => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      all[i]?.click();
    }, ti);
  const findMore = () =>
    page.evaluate(() => [...document.querySelectorAll('main.page button[aria-expanded]')].some((b) => /More stats/.test(b.textContent || '') && b.getBoundingClientRect().width > 0));
  const tabs = await tabsOf();
  let found = await findMore();
  for (let t = 0; t < Math.min(tabs.n, 12) && !found; t++) {
    if (t === tabs.selected) continue;
    await clickTab(t);
    await settle(page, 400);
    found = await findMore();
  }
  if (!found) {
    if (tabs.selected >= 0) await clickTab(tabs.selected).catch(() => {});
    runNotes.add('The tuner overlay steps (S29) ran only where the Dashboard has a Flywheel tuner.');
    return;
  }
  const press = (re) =>
    page.evaluate((src) => {
      const r = new RegExp(src);
      const b = [...document.querySelectorAll('main.page button')].find((x) => r.test((x.textContent || '').trim()) && x.getBoundingClientRect().width > 0 && !x.disabled);
      b?.scrollIntoView({ block: 'center' });
      b?.click();
      return !!b;
    }, re.source);
  try {
    await step(combo, p, 'Flywheel tuner: More stats', async () => {
      await press(/More stats$/);
      await settle(page, 400);
      await press(/Remember$/);
      await settle(page, 600);
      await captureHere(page, combo, p, 'Flywheel tuner: More stats');
    });
    await step(combo, p, 'Flywheel tuner: Suggest kV and kA', async () => {
      if (!(await press(/Suggest kV and kA$/))) {
        runNotes.add('"Suggest kV and kA" was not enabled (no samples or no applied volts), so its card was not checked.');
        return;
      }
      await settle(page, 800);
      await captureHere(page, combo, p, 'Flywheel tuner: Suggest kV and kA');
    });
  } finally {
    await press(/Dismiss$/).catch(() => {});
    await press(/Fewer stats$/).catch(() => {});
    if (tabs.selected >= 0) await clickTab(tabs.selected).catch(() => {});
  }
}
