import { results } from '../run.mjs';
import { demoGamepad } from '../sim.mjs';
import { capture, clickMain, closeDialogs, settle, step } from '../screen.mjs';
import { exportDialog } from './png-export.mjs';

/** WCAG contrast of two computed 'rgb(…)' / 'rgba(…)' colors (alpha ignored: both are opaque here). */
const contrastOf = (a, b) => {
  const lum = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return null;
    const [r, g, bl] = m[1].split(/[ ,/]+/).map(Number);
    const ch = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl);
  };
  const la = lum(a);
  const lb = lum(b);
  if (la == null || lb == null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

/**
 * Controllers.  Every connected, idle combo: the robot source with the simulator's demo
 * gamepad lighting controls.  Deep combos: the label editor, the drawn focus ring of a callout (reached with Tab; it
 * must show on :focus-visible with a stroke of 3:1 or more against the card), the PNG export dialog, and the scan
 * dialog when it is available (desktop app with a project folder only, so a browser run skips it).
 */
export async function visitControllers(page, combo, p) {
  if (combo.conn === 'connected' && !combo.run) {
    await step(combo, p, 'Robot source: demo gamepad', async () => {
      await demoGamepad(true);
      try {
        const robotOn = await page.evaluate(() => {
          const b = [...document.querySelectorAll('.ctl-source button')].find((x) => /robot|replay/i.test(x.textContent || ''));
          if (b && b.getAttribute('aria-pressed') !== 'true') b.click();
          return !!b;
        });
        if (!robotOn) throw new Error('The Controllers source switch has no Robot button');
        await settle(page, 1400); // the monitor starts and the demo walks a few controls
        await capture(page, combo, p, 'Robot source: demo gamepad', { shotAlways: true });
      } finally {
        await demoGamepad(false);
      }
    });
  }
  if (!combo.deep) return;
  await step(combo, p, 'Dialog: Label editor', async () => {
    // a callout, else a compact list row, else (compact mode with no labels yet) "Add binding"
    const ok = await page.evaluate(() => {
      const t =
        [...document.querySelectorAll('main.page .ctl-callout, main.page .ctl-compact-row')].find((x) => x.getBoundingClientRect().width > 0) ||
        [...document.querySelectorAll('main.page .ctl-bind-actions button')].find((x) => /add binding/i.test(x.textContent || ''));
      t?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return !!t;
    });
    if (!ok) throw new Error('No callout, compact row, or Add binding button to open the label editor from');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Label editor', { shotAlways: true });
    await closeDialogs(page);
  });
  await step(combo, p, 'Callout focus ring', async () => {
    // Tab into the first drawn diagram from its card's last header button (the Test toggle)
    const ready = await page.evaluate(() => {
      const pad = [...document.querySelectorAll('main.page .ctl-pad')].find((c) => c.querySelector('.ctl-callout'));
      const head = pad ? [...pad.querySelectorAll('.panel-head button')].pop() : null;
      head?.focus();
      return !!head;
    });
    if (!ready) return; // compact mode on every card: the list rows are the targets (no drawn ring)
    await page.keyboard.press('Tab');
    await settle(page, 150);
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || !el.matches('.ctl-callout')) return { focused: false };
      const ring = el.querySelector('.ctl-focus');
      const cs = ring ? getComputedStyle(ring) : null;
      let bg = '';
      for (let e = el.closest('.panel') || document.body; e; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) {
          bg = c;
          break;
        }
      }
      const b = (ring || el).getBoundingClientRect();
      return { focused: true, visible: !!cs && cs.visibility === 'visible' && cs.display !== 'none', stroke: cs?.stroke || '', bg, label: el.getAttribute('aria-label') || '', rect: { x: b.left, y: b.top, w: b.width, h: b.height } };
    });
    if (!r.focused) throw new Error('Tab from the gamepad card header did not reach a diagram callout');
    await capture(page, combo, p, 'Callout focus ring', { shotAlways: true });
    const ratio = contrastOf(r.stroke, r.bg);
    if (!r.visible || ratio == null || ratio < 3) {
      results.push({
        combo: combo.label,
        comboId: combo.id,
        page: p.id,
        pageLabel: p.label,
        state: 'Callout focus ring',
        findings: [
          {
            check: 'focus-ring',
            sev: 3,
            sel: '.ctl-callout .ctl-focus',
            ctx: 'Controllers diagram',
            text: r.label.slice(0, 120),
            rect: r.rect,
            detail: !r.visible ? 'The drawn focus ring of a focused callout is not visible.' : `The callout focus ring is ${ratio == null ? 'an unknown color' : `${ratio.toFixed(2)}:1`} against the card (under 3:1).`,
            data: { ratio, stroke: r.stroke, bg: r.bg },
            shell: false,
          },
        ],
        stats: null,
        shot: null,
        shotFlagged: null,
      });
    }
    await page.evaluate(() => document.activeElement?.blur?.());
  });
  await exportDialog(page, combo, p, 'Dialog: Export PNG');
  await step(combo, p, 'Dialog: Scan TeleOp source', async () => {
    if (!(await clickMain(page, /^Scan TeleOp source/))) return; // browser build, or no project folder
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 800);
    await capture(page, combo, p, 'Dialog: Scan TeleOp source', { shotAlways: true });
    await closeDialogs(page);
  });
}
