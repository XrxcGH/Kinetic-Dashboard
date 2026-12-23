import fs from 'node:fs';
import path from 'node:path';
import { results, runNotes, SHOTS } from '../run.mjs';
import { slug } from '../util.mjs';
import { CHECKS } from '../browser.mjs';
import { closeDialogs, dismissToasts, settle, step } from '../screen.mjs';

const STATUS_BAR = 'footer.statusbar';
const FAULT_CHIP = `${STATUS_BAR} .statusbar-fault`;

/**
 * Runs the checks with the status bar in view and keeps only its findings: those of the app frame drawn inside the bar
 * (the rest of the window is checked by the other screens), or with `chipOnly` (a window narrower than Kinetic allows,
 * where the bar's other parts are expected to give way) only those on the fault chip.  On top of the usual checks it
 * measures the bar the way shell/useFitLevel.ts does (no part past its content box) and the fault chip (inside the bar
 * and the window, its text not cut, its accessible name starting with its full text, and a tooltip): each miss is a
 * `statusbar-fault-fit` finding.
 */
async function captureStatusBar(page, combo, pageDef, state, { chipOnly = false } = {}) {
  if (!(await page.evaluate(() => !!window.__uiAudit))) await page.evaluate(CHECKS);
  const base = path.join(SHOTS, combo.id, `${pageDef.id}__${slug(state)}`);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const res = await page.evaluate(
    (barSel, chipSel, chipOnly) => {
      const bar = document.querySelector(barSel);
      if (!bar) return null;
      const b = bar.getBoundingClientRect();
      const run = window.__uiAudit.run({});
      // a finding counts by the center of its box: the status bar's (app frame), or the fault chip's
      const within = (r, box) => {
        if (!r) return false;
        const x = r.x + r.w / 2;
        const y = r.y + r.h / 2;
        return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      };
      const chipBox = document.querySelector(chipSel)?.getBoundingClientRect();
      const area = chipOnly ? chipBox : b;
      const findings = area ? run.findings.filter((f) => f.shell && within(f.rect, area)) : [];
      const plain = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
      const add = (el, text, detail) =>
        findings.push({ check: 'statusbar-fault-fit', sev: 3, sel: el === bar ? barSel : chipSel, ctx: 'Status', text, rect: plain(el.getBoundingClientRect()), detail, data: {}, shell: true });
      // the bar's parts against its content box (useFitLevel overflowPx), and its scroll width
      const z = b.width / (bar.offsetWidth || b.width || 1);
      const cs = getComputedStyle(bar);
      const inLeft = b.left + (parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)) * z;
      const inRight = b.right - (parseFloat(cs.borderRightWidth) + parseFloat(cs.paddingRight)) * z;
      let over = 0;
      for (const part of [...bar.children, ...bar.querySelectorAll('.statusbar-right > *')]) {
        const ps = getComputedStyle(part);
        if (ps.position === 'absolute' || ps.position === 'fixed' || ps.display === 'none') continue;
        const r = part.getBoundingClientRect();
        if (r.width <= 0) continue;
        over = Math.max(over, r.right - inRight, inLeft - r.left);
      }
      if (bar.scrollWidth > bar.clientWidth + 1 || over > 0.5)
        add(bar, (bar.textContent || '').replace(/\s+/g, ' ').trim(), `The status bar's parts do not fit: ${Math.round(over * 10) / 10} px past its content box, scroll width ${bar.scrollWidth} px in ${bar.clientWidth} px`);
      const chip = document.querySelector(chipSel);
      let chipInfo = null;
      if (chip) {
        const r = chip.getBoundingClientRect();
        const span = chip.querySelector('span:not(.sr-only)') || chip;
        const text = (span.textContent || '').trim();
        const label = chip.getAttribute('aria-label') || '';
        const tip = chip.getAttribute('title') || '';
        chipInfo = { text, label, tip, w: Math.round(r.width) };
        if (r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.right > window.innerWidth + 0.5 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5)
          add(chip, text, `The fault chip runs outside the status bar or the window (chip ${Math.round(r.left)} to ${Math.round(r.right)} px, bar ${Math.round(b.left)} to ${Math.round(b.right)} px)`);
        if (span.scrollWidth > span.clientWidth + 1 || chip.scrollWidth > chip.clientWidth + 1)
          add(chip, text, `The fault chip's text is cut: needs ${span.scrollWidth} px, has ${span.clientWidth} px`);
        // The full chip text is the status bar's live announcement ("Fault: Test stopped 14:02"), also while the chip is
        // shortened: the accessible name must start with it, and the tooltip must say what happened.
        const full = (bar.querySelector('.statusbar-right .sr-only[role="status"]')?.textContent || '').trim();
        const want = /^Fault: ./.test(full) ? full : text === 'Fault' ? 'Fault: ' : `Fault: ${text}`;
        if (!label.startsWith(want) || label.length <= 'Fault: '.length || !tip.trim())
          add(chip, text, `The fault chip needs its full text in the accessible name ("${want.slice(0, 60)}…") and a tooltip (name "${label.slice(0, 60)}", tooltip "${tip.slice(0, 60)}")`);
      }
      return { findings, stats: run.stats, chip: chipInfo };
    },
    STATUS_BAR,
    FAULT_CHIP,
    chipOnly,
  );
  if (!res) throw new Error(`No status bar (${STATUS_BAR})`);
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
  return res.chip;
}

/**
 * The status bar with its fault chip (combos with `faultChip`): a latched robot health fault shows as the right
 * side's first item ("Test stopped 14:02 (+2)").  On the Hardware page after the Device Tester, whose trip latched a
 * fault in this app (or with any fault the simulator's --faults toggles latched).  (1) "Status bar: fault chip" at the
 * combo's size; (2) 'narrow' combos: the window is narrowed 10 px at a time until the bar's last fit level shortens the
 * chip to "Fault" ("Status bar: fault chip, shortened to Fault"), checked there, and the window size is restored.
 * Skipped, with a note in the report, when no fault latches within 8 seconds.
 */
export async function visitFaultChip(page, combo, p) {
  if (!combo.faultChip) return;
  const has = await page.waitForSelector(FAULT_CHIP, { timeout: 8000 }).then(
    () => true,
    () => false,
  );
  if (!has) {
    runNotes.add('The status bar fault chip steps were skipped where no fault latched: start the simulator with --hubs 4 --faults all, or let the Device Tester run (connected, idle combos).');
    return;
  }
  const ok = await step(combo, p, 'Status bar: fault chip', async () => {
    await closeDialogs(page);
    await dismissToasts(page);
    await settle(page, 300);
    const chip = await captureStatusBar(page, combo, p, 'Status bar: fault chip');
    if (!chip) throw new Error('The fault chip left the status bar before it was checked');
  });
  if (!ok || combo.faultChip !== 'narrow') return;
  await step(combo, p, 'Status bar: fault chip, shortened to Fault', async () => {
    const size = { width: combo.vw, height: combo.vh, deviceScaleFactor: 1 };
    const short = () => page.evaluate((s) => (document.querySelector(s)?.textContent || '').trim() === 'Fault', FAULT_CHIP);
    try {
      // `width` is always the window's current width
      let width = combo.vw;
      while (width > 400 && !(await short())) {
        width -= 10;
        await page.setViewport({ ...size, width });
        await settle(page, 60);
      }
      if (!(await short())) {
        // The full chip may fit even at the narrowest window. That is fine as long as nothing in the bar is cut off.
        const fits = await page.evaluate((s) => {
          const chip = document.querySelector(s);
          const bar = chip?.closest('.statusbar') || chip?.parentElement;
          return !!chip && !!bar && chip.scrollWidth <= chip.clientWidth + 1 && bar.scrollWidth <= bar.clientWidth + 1;
        }, FAULT_CHIP);
        if (!fits) throw new Error(`The fault chip did not shorten to "Fault" in a window down to ${width} px wide`);
        runNotes.add(`The full fault chip fits the status bar even at ${width} px wide (${combo.label}).`);
        return;
      }
      await settle(page, 200);
      const chip = await captureStatusBar(page, combo, p, 'Status bar: fault chip, shortened to Fault', { chipOnly: true });
      if (chip?.text !== 'Fault') throw new Error(`The shortened fault chip says "${chip?.text}"`);
      runNotes.add(`The fault chip says only "Fault" in a window ${width} px wide or narrower (${combo.label}).`);
    } finally {
      await page.setViewport(size);
      await settle(page, 200);
    }
  });
}
