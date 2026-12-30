// What every page visit is made of: moving around the app, running one step, and checking the screen.
import fs from 'node:fs';
import path from 'node:path';
import { SETTLE_MS, STATE_TIMEOUT_MS } from './options.mjs';
import { errors, log, results, runNotes, SHOTS } from './run.mjs';
import { reloadPage } from './reload.mjs';
import { sleep, slug, withTimeout } from './util.mjs';
import { CHECKS } from './browser.mjs';

export async function settle(page, ms = SETTLE_MS) {
  await sleep(ms);
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
}

/** Runs the checks on the current screen, saves screenshots, and records the result. */
export async function capture(page, combo, pageDef, state, { shotAlways = false, scope = null } = {}) {
  // a reload (crash recovery) loses the injected checks
  if (!(await page.evaluate(() => !!window.__uiAudit))) await page.evaluate(CHECKS);
  const base = path.join(SHOTS, combo.id, `${pageDef.id}${state ? '__' + slug(state) : ''}`);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  // The page area scrolls (main.page): the checks only see what is on screen, so step through it (unless a dialog
  // is open, which covers the page anyway).
  const scroll = await page.evaluate(() => {
    document.querySelectorAll('[data-audit-scroller]').forEach((e) => e.removeAttribute('data-audit-scroller'));
    const main = document.querySelector('main.page');
    if (!main || document.querySelector('[aria-modal="true"]')) return null;
    // the page area, or the biggest scrolling region inside it (pages that scroll a column instead)
    const cands = [main, ...main.querySelectorAll('*')].filter((e) => {
      const s = getComputedStyle(e);
      return (s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 24 && e.clientHeight > 150;
    });
    if (!cands.length) return null;
    cands.sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight);
    const m = cands[0];
    m.setAttribute('data-audit-scroller', '');
    return { h: m.scrollHeight, c: m.clientHeight, top: m.scrollTop };
  });
  const positions = [scroll ? scroll.top : 0];
  if (scroll && scroll.h > scroll.c + 24) {
    positions[0] = 0;
    for (let y = scroll.c * 0.85; positions.length < 6; y += scroll.c * 0.85) {
      positions.push(Math.min(Math.round(y), scroll.h - scroll.c));
      if (y >= scroll.h - scroll.c) break;
    }
  }
  const all = [];
  const seen = new Set();
  let shot = null;
  let shotFlagged = null;
  let stats = null;
  for (let i = 0; i < positions.length; i++) {
    if (scroll) {
      await page.evaluate((y) => {
        const m = document.querySelector('[data-audit-scroller]');
        if (m) m.scrollTop = y;
      }, positions[i]);
      if (i > 0 || scroll.top !== positions[0]) await settle(page, 120);
    }
    const res = await page.evaluate((o) => window.__uiAudit.run(o), { scope });
    stats = stats ? { ...stats, ms: stats.ms + res.stats.ms } : res.stats;
    const fresh = res.findings.filter((f) => {
      const k = `${f.check}|${f.sel}|${f.text.slice(0, 60)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    for (const f of fresh) f.scrollY = positions[i];
    all.push(...fresh);
    const suffix = i ? `__s${i + 1}` : '';
    if (shotAlways || fresh.length) {
      const p = `${base}${suffix}.png`;
      await page.screenshot({ path: p });
      shot ??= p;
    }
    if (fresh.length) {
      await page.evaluate((f) => window.__uiAudit.outline(f), fresh);
      const p = `${base}${suffix}__flagged.png`;
      await page.screenshot({ path: p });
      await page.evaluate(() => window.__uiAudit.clearOutline());
      for (const f of fresh) f.shot = p;
      shotFlagged ??= p;
    }
  }
  if (scroll) {
    await page
      .evaluate((y) => {
        const el = document.querySelector('[data-audit-scroller]');
        if (el) el.scrollTop = y;
      }, scroll.top)
      .catch(() => {});
  }
  results.push({ combo: combo.label, comboId: combo.id, page: pageDef.id, pageLabel: pageDef.label, state: state || '', findings: all, stats, shot, shotFlagged });
}

/** Closes toasts and tips (they are audited on the screen where they first appear, then would cover later screens). */
export async function dismissToasts(page) {
  return page
    .evaluate(() => {
      let n = 0;
      for (const b of document.querySelectorAll('.toast button, .toast-stack button, [class*="toast"] button')) {
        const t = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.textContent || ''}`;
        if (/dismiss|close|got it|^\s*[×✕x]\s*$/i.test(t)) {
          b.click();
          n++;
        }
      }
      return n;
    })
    .catch(() => 0);
}

export async function step(combo, pageDef, state, fn) {
  const run = Promise.resolve().then(fn);
  try {
    await withTimeout(run, STATE_TIMEOUT_MS, `${pageDef.id} ${state}`);
    return true;
  } catch (e) {
    errors.push({ combo: combo.label, where: `${pageDef.label}${state ? ' › ' + state : ''}`, message: String(e?.message || e).slice(0, 300) });
    // A step that timed out is still running (a promise cannot be stopped): let it end (for at most another
    // STATE_TIMEOUT_MS) before the next step starts.  Otherwise two steps drive the page at once, each slows the
    // other, and one slow step makes every later step of the combo time out too (and capture the other's screen).
    await withTimeout(run.catch(() => {}), STATE_TIMEOUT_MS, 'drain').catch(() => {});
    return false;
  }
}

/** Reloads the app in a step; a load that needed a second try is in the log and in the report's notes. */
export const reload = (page, combo, pageDef, state) =>
  reloadPage(page, `${pageDef.label} › ${state} (${combo.label})`, (text) => {
    log(text);
    runNotes.add(text);
  });

export async function goPage(page, p) {
  const ok = await page.evaluate((label) => {
    const b = [...document.querySelectorAll('nav.nav button.nav-item')].find((x) => (x.getAttribute('title') || '').startsWith(label + ':'));
    if (b) b.click();
    return !!b;
  }, p.label);
  if (!ok) {
    // not in the menu (an optional page): open it the way the app restores the last page
    await page.evaluate((id) => localStorage.setItem('kinetic.page', id), p.id);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
    await page.evaluate(CHECKS);
  }
  await page.waitForFunction((label) => document.querySelector('main.page')?.getAttribute('aria-label') === label, { timeout: 8000 }, p.label);
}

export const closeDialogs = async (page) => {
  for (let i = 0; i < 3; i++) {
    const open = await page.evaluate(() => !!document.querySelector('[aria-modal="true"], [role="menu"]'));
    if (!open) return;
    await page.keyboard.press('Escape');
    await sleep(150);
  }
};

/** Closes a confirmation with its Cancel button: while an OpMode runs, Escape would also stop the OpMode. */
export async function cancelDialog(page) {
  const ok = await page.evaluate(() => {
    const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Cancel');
    b?.click();
    return !!b;
  });
  if (!ok) throw new Error('The dialog has no Cancel button');
  await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
}

/** Clicks a visible, enabled button in main.page whose aria-label or text matches. */
export const clickMain = (page, re) =>
  page.evaluate((src) => {
    const rx = new RegExp(src, 'i');
    const b = [...document.querySelectorAll('main.page button')].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled && rx.test(`${x.getAttribute('aria-label') || ''} ${x.textContent || ''}`.trim()));
    b?.click();
    return !!b;
  }, re.source);
/** Clicks an item of the open menu whose text matches. */
export const clickMenuItem = (page, re) =>
  page.evaluate((src) => {
    const rx = new RegExp(src, 'i');
    const it = [...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] [role="menuitemcheckbox"]')].find((m) => rx.test(m.textContent || ''));
    it?.click();
    return !!it;
  }, re.source);

/** The page area says so when Code & Deploy or the Code Editor shows its desktop-only fallback. */
export const desktopOnly = (page) => page.evaluate(() => /Desktop app only/.test(document.querySelector('main.page')?.textContent || '')).catch(() => false);

/**
 * Runs the checks on the screen as it is (no stepping through the page from its top, which capture() does and which
 * stops after six screens, short of the Device Tester at the bottom of a tall Hardware page) and records the result.
 */
export async function captureHere(page, combo, pageDef, state) {
  if (!(await page.evaluate(() => !!window.__uiAudit))) await page.evaluate(CHECKS);
  const base = path.join(SHOTS, combo.id, `${pageDef.id}__${slug(state)}`);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const res = await page.evaluate(() => window.__uiAudit.run({}));
  const shot = `${base}.png`;
  await page.screenshot({ path: shot });
  let shotFlagged = null;
  if (res.findings.length) {
    await page.evaluate((f) => window.__uiAudit.outline(f), res.findings);
    shotFlagged = `${base}__flagged.png`;
    await page.screenshot({ path: shotFlagged });
    await page.evaluate(() => window.__uiAudit.clearOutline());
    for (const f of res.findings) f.shot = shotFlagged;
  }
  results.push({ combo: combo.label, comboId: combo.id, page: pageDef.id, pageLabel: pageDef.label, state, findings: res.findings, stats: res.stats, shot, shotFlagged });
}

/** Scrolls the element at `sel` to the top of its scroller; false when it is not on the page. */
export const scrollToEl = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    el?.scrollIntoView({ block: 'start' });
    return !!el;
  }, sel);
