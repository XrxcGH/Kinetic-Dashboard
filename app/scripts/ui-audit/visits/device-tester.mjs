import { sleep } from '../util.mjs';
import { activeName, simOp, simState } from '../sim.mjs';
import { cancelDialog, capture, captureHere, scrollToEl, settle, step } from '../screen.mjs';
import { closeRunView, focusPage, practiceStopIn, RUN_VIEW } from './run-view.mjs';

export const TESTER_CARD = 'section[aria-label="Device Tester"]';

/** The Device Tester part of visitHardware (under the tester lock). */
export async function visitDeviceTester(page, combo, p) {
  const st = await simState();
  const tester = (st?.opmodes || []).find((o) => /device tester/i.test(o.name));
  if (!tester || activeName(st?.state)) return; // an older simulator, or another OpMode runs: left alone
  // a loaded laptop can take several seconds to show the started tester
  const running = () => page.waitForFunction((s) => !!document.querySelector(`${s} .badge.ok`), { timeout: 12000 }, TESTER_CARD);
  // The current limit field: another combo's page that shows the running tester sends its own limit, so the audit sets
  // its 0.1 A again right before a hold (0.2 first, so the field sees a change and sends it).
  const field = `${TESTER_CARD} .sp-limit-input`;
  const setLimit = async (amps) => {
    await page.waitForSelector(field, { timeout: 3000 });
    await page.evaluate((s) => {
      const el = document.querySelector(s);
      el.focus();
      el.select();
    }, field);
    await page.keyboard.type(amps);
    await page.keyboard.press('Enter');
  };
  let started = false;
  try {
    const ok = await step(combo, p, 'Device Tester: running, 0.1 A limit', async () => {
      await simOp('init', tester.name);
      started = true;
      await sleep(400);
      await simOp('start', tester.name);
      await running();
      // a 0.1 A limit: any held motor trips the guard (and the "free-spinning motor" hint shows)
      await setLimit('0.1');
      await sleep(400);
      await scrollToEl(page, TESTER_CARD);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: running, 0.1 A limit');
    });
    if (!ok) return;
    const tripped = await step(combo, p, 'Device Tester: fault latched', async () => {
      // the first timed run of the app session waits for Practice stop (its run view is checked as it shows);
      // the page keeps focus emulated, so the countdown's focus check and blur stop see a focused window
      await focusPage(page);
      await practiceStopIn(page, combo, p, TESTER_CARD, 'Device Tester: Practice stop');
      let latched = false;
      for (let attempt = 0; attempt < 2 && !latched; attempt++) {
        await closeRunView(page);
        await setLimit('0.2');
        await setLimit('0.1');
        await sleep(300);
        const box = await page.evaluate((s) => {
          const b = [...document.querySelectorAll(`${s} .sp-dev .btn.sp-hold`)].find((x) => !x.disabled && x.closest('.sp-dev')?.querySelector('.badge')?.textContent.trim() === 'Motor');
          if (!b) return null;
          b.scrollIntoView({ block: 'center' });
          const r = b.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, TESTER_CARD);
        if (!box) throw new Error('No enabled Run button on a motor card of the Device Tester');
        // the timed run: one click, the 3 s countdown, then the motor runs until the guard trips (no key or
        // click while it runs: either would stop it)
        await page.mouse.click(box.x, box.y);
        await page.waitForSelector(RUN_VIEW, { timeout: 3000 });
        if (attempt === 0 && (await page.$(`${RUN_VIEW}.ro-t-count`))) {
          await settle(page, 300);
          await captureHere(page, combo, p, 'Device Tester: run view, counting');
        }
        latched = await page.waitForSelector(`${TESTER_CARD} .sp-tester-fault`, { timeout: 10000 }).then(
          () => true,
          () => false,
        );
        if (!latched) {
          const why = await page.evaluate((s) => document.querySelector(`${s} .ro-instruction`)?.textContent ?? '', RUN_VIEW);
          if (attempt === 1) throw new Error(`A timed run with a 0.1 A current limit did not latch a fault in the Device Tester${why ? ` (${why})` : ''}`);
          continue;
        }
        if (await page.waitForSelector(`${RUN_VIEW}.ro-t-fault`, { timeout: 2000 }).then(() => true, () => false)) {
          await settle(page, 300);
          await captureHere(page, combo, p, 'Device Tester: run view, fault');
        }
        await closeRunView(page);
      }
      if (!latched) throw new Error('A timed run with a 0.1 A current limit did not latch a fault in the Device Tester');
      await scrollToEl(page, TESTER_CARD);
      await settle(page, 500);
      await captureHere(page, combo, p, 'Device Tester: fault latched');
      // the motor cards: the hold buttons blocked with the reason, and the last hold's statistics
      await scrollToEl(page, `${TESTER_CARD} .sp-dev-grid`);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: fault latched, motor cards');
    });
    if (!tripped) return;
    await step(combo, p, 'Dialog: Turn off the current limit', async () => {
      const ok = await page.evaluate((s) => {
        const sw = document.querySelector(`${s} .sp-limit [role="switch"]`);
        sw?.click();
        return !!sw;
      }, TESTER_CARD);
      if (!ok) throw new Error('No "Current checks" switch in the Device Tester');
      await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Dialog: Turn off the current limit', { shotAlways: true });
      await cancelDialog(page); // the limit stays on
    });
    await step(combo, p, 'Device Tester: fault cleared', async () => {
      const ok = await page.evaluate((s) => {
        const b = [...document.querySelectorAll(`${s} .sp-tester-fault button`)].find((x) => /clear/i.test(x.textContent || ''));
        b?.click();
        return !!b;
      }, TESTER_CARD);
      if (!ok) throw new Error('The fault banner has no Clear button');
      // with the simulator's fault toggles on, another trip can latch again at once: then the banner stays
      await page.waitForFunction((s) => !document.querySelector(`${s} .sp-tester-fault`), { timeout: 3000 }, TESTER_CARD).catch(() => {});
      await scrollToEl(page, TESTER_CARD);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: fault cleared');
      await scrollToEl(page, `${TESTER_CARD} .sp-dev-grid`);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: fault cleared, motor cards');
    });
  } finally {
    if (started) {
      await simOp('stop', tester.name).catch(() => {});
      await page.waitForFunction((s) => !document.querySelector(`${s} .badge.ok`), { timeout: 4000 }, TESTER_CARD).catch(() => {});
    }
  }
}
