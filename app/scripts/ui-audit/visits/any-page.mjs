import { SETTLE_MS } from '../options.mjs';
import { capture, closeDialogs, settle, step } from '../screen.mjs';

/** Every tab of every tab list on the page (not the side menu). */
export async function visitTabs(page, combo, p) {
  const lists = await page.evaluate(() =>
    [...document.querySelectorAll('main.page [role="tablist"]')]
      .filter((l) => l.getBoundingClientRect().width > 0)
      .map((l, i) => {
        l.setAttribute('data-audit-tablist', String(i));
        const tabs = [...l.querySelectorAll('[role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0);
        return { i, label: l.getAttribute('aria-label') || `tabs ${i + 1}`, tabs: tabs.map((t) => (t.getAttribute('aria-label') || t.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)), selected: tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true') };
      }),
  );
  for (const l of lists.slice(0, 3)) {
    for (let t = 0; t < Math.min(l.tabs.length, 12); t++) {
      if (t === l.selected) continue;
      const state = `${l.label}: ${l.tabs[t] || 'tab ' + (t + 1)}`;
      await step(combo, p, state, async () => {
        const ok = await page.evaluate((li, ti) => {
          const l = document.querySelector(`[data-audit-tablist="${li}"]`);
          const tabs = l ? [...l.querySelectorAll('[role="tab"]')].filter((x) => x.getBoundingClientRect().width > 0) : [];
          if (!tabs[ti]) return false;
          tabs[ti].click();
          return true;
        }, l.i, t);
        if (!ok) return;
        await settle(page, Math.min(SETTLE_MS, 400));
        await capture(page, combo, p, state);
      });
    }
    if (l.selected >= 0)
      await page
        .evaluate((li, ti) => {
          const l = document.querySelector(`[data-audit-tablist="${li}"]`);
          const tabs = l ? [...l.querySelectorAll('[role="tab"]')].filter((x) => x.getBoundingClientRect().width > 0) : [];
          tabs[ti]?.click();
        }, l.i, l.selected)
        .catch(() => {});
  }
}

/**
 * Radio-like view switches that are not tab lists (the Field card's "Red side / Blue side / Top"): a parent whose
 * children are 2 to 5 buttons that all carry aria-pressed, exactly one pressed.  Each other choice is visited, then
 * the original one is pressed again.
 */
export async function visitViewSwitches(page, combo, p) {
  const groups = await page.evaluate(() => {
    const out = [];
    const parents = new Set([...document.querySelectorAll('main.page button[aria-pressed]')].map((b) => b.parentElement));
    for (const par of parents) {
      // The tab-strip tools (Lock and the side-panel toggle are independent toggles, not one switch: pressing Lock as
      // the "other choice" would leave the layout locked) and the title bar are not view switches.
      if (!par || par.closest('[aria-modal="true"], .dash-strip-tools, .titlebar')) continue;
      const kids = [...par.children].filter((k) => k.getBoundingClientRect().width > 0);
      const btns = kids.filter((k) => k.tagName === 'BUTTON' && k.hasAttribute('aria-pressed'));
      if (btns.length < 2 || btns.length > 5 || btns.length !== kids.filter((k) => k.tagName === 'BUTTON').length) continue;
      const pressed = btns.filter((b) => b.getAttribute('aria-pressed') === 'true');
      if (pressed.length !== 1) continue;
      const gi = out.length;
      par.setAttribute('data-audit-switch', String(gi));
      out.push({ i: gi, labels: btns.map((b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30)), selected: btns.indexOf(pressed[0]) });
    }
    return out.slice(0, 2);
  });
  const press = (gi, bi) =>
    page.evaluate(
      (g, b) => {
        const par = document.querySelector(`[data-audit-switch="${g}"]`);
        const btns = par ? [...par.children].filter((k) => k.tagName === 'BUTTON' && k.hasAttribute('aria-pressed') && k.getBoundingClientRect().width > 0) : [];
        btns[b]?.click();
        return !!btns[b];
      },
      gi,
      bi,
    );
  for (const g of groups) {
    for (let b = 0; b < g.labels.length; b++) {
      if (b === g.selected) continue;
      const state = `View: ${g.labels[b] || 'option ' + (b + 1)}`;
      await step(combo, p, state, async () => {
        if (!(await press(g.i, b))) return;
        await settle(page, Math.min(SETTLE_MS, 400));
        await capture(page, combo, p, state);
      });
    }
    await press(g.i, g.selected).catch(() => {});
    await settle(page, 150);
  }
}

/** Each menu of the title bar's menu bar (File … Help, or the single Menu button at level 4), opened and checked. */
export async function visitMenus(page, combo, p) {
  const menus = await page
    .evaluate(() => [...document.querySelectorAll('[role="menubar"] > [role="menuitem"], [role="menubar"] [role="menuitem"][aria-haspopup]')].map((m) => m.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean))
    .catch(() => []);
  for (const name of [...new Set(menus)].slice(0, 8)) {
    await step(combo, p, `Menu: ${name}`, async () => {
      await closeDialogs(page);
      await page.evaluate((n) => [...document.querySelectorAll('[role="menubar"] [role="menuitem"]')].find((m) => m.textContent.replace(/\s+/g, ' ').trim() === n)?.click(), name);
      await settle(page, 250);
      await capture(page, combo, p, `Menu: ${name}`);
      await closeDialogs(page);
    });
  }
}

/** The buttons that open a menu or a popover, not a dialog over the page (those have no aria-expanded). */
const POPUP_BUTTONS = ':is(main.page, .connbar) :is(button[aria-haspopup="menu"], button[aria-haspopup="dialog"][aria-expanded])';

/** Each menu and popover that a button on the page (or, on the Dashboard, in the connection bar) opens, once per name. */
export async function visitPopups(page, combo, p) {
  const names = await page
    .evaluate(
      (sel, bar) => {
        const out = [];
        for (const b of document.querySelectorAll(sel)) {
          if (b.disabled || !b.getBoundingClientRect().width || (!bar && b.closest('.connbar'))) continue;
          const name = (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
          if (out.includes(name)) continue;
          b.setAttribute('data-audit-popup', String(out.length));
          out.push(name);
        }
        return out;
      },
      POPUP_BUTTONS,
      p.id === 'dashboard',
    )
    .catch(() => []);
  const click = (i) =>
    page.evaluate((n) => {
      document.querySelector('[data-audit-opener]')?.removeAttribute('data-audit-opener');
      const b = document.querySelector(`[data-audit-popup="${n}"]`);
      b?.setAttribute('data-audit-opener', String(b.getBoundingClientRect().top));
      b?.click();
    }, i);
  const popover = () => page.evaluate(() => !!document.querySelector('[data-audit-popup][aria-haspopup="dialog"][aria-expanded="true"]'));
  for (const [i, name] of names.slice(0, 10).entries()) {
    const state = `Popup: ${name || i + 1}`;
    await step(combo, p, state, async () => {
      await page.evaluate((n) => document.querySelector(`[data-audit-popup="${n}"]`)?.scrollIntoView({ block: 'nearest' }), i);
      await click(i);
      await settle(page, 250);
      if ((await popover()) || (await page.evaluate(() => !!document.querySelector('[role="menu"]')))) await capture(page, combo, p, state);
      // A popover closes with its own button: while an OpMode runs, Escape would also stop the OpMode.
      if (await popover()) await click(i);
      await closeDialogs(page);
    });
  }
}
