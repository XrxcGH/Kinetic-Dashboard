import { errors } from '../run.mjs';
import { capture, captureHere, closeDialogs, scrollToEl, settle, step } from '../screen.mjs';

/**
 * Practice Match: the page's first capture is Ready; then Setup, AUTO, the transition,
 * TELEOP, the Review (the match ended), and Full window.  The clock moves through the dev-only hook
 * window.__kineticPractice (pages/PracticePage.tsx, only while the audit runs): jumpPracticeClock() puts the running clock
 * in a period with some seconds left, without marks or tones; nothing is sent to the robot.  The clock is reset at the end.
 */
export async function visitPractice(page, combo, p) {
  const has = await page.evaluate(() => typeof window.__kineticPractice?.jump === 'function').catch(() => false);
  if (!has) {
    errors.push({ combo: combo.label, where: `${p.label} › clock`, message: 'window.__kineticPractice is missing (a production build?): AUTO, the transition, TELEOP, Review, and Full window were not laid out' });
    return;
  }
  const periods = await page.evaluate(() => window.__kineticPractice.periods());
  const jump = (id, left) => page.evaluate((a, b) => window.__kineticPractice.jump(a, b), id, left);
  try {
    // Seconds left in each period for its capture: mid-AUTO, mid-transition, and TELEOP after a cue (BIOBUZZ unlocks
    // FLOWERS at 1:00 left, so the stack buttons are enabled there).
    // Setup (the checklist before Ready); nothing is sent to the robot, and it is closed again before the jumps.
    if (await page.evaluate(() => typeof window.__kineticPractice.setup === 'function')) {
      await step(combo, p, 'Setup', async () => {
        if (!(await page.evaluate(() => window.__kineticPractice.setup(true)))) throw new Error('Setup did not open');
        await page.waitForSelector('.pm-setup-list', { timeout: 3000 });
        await settle(page, 300);
        await capture(page, combo, p, 'Setup');
        await page.evaluate(() => window.__kineticPractice.setup(false));
      });
    }
    const shots = [
      ['AUTO', 'auto', 12],
      ['Transition', 'transition', 4],
      ['TELEOP', 'teleop', 45],
    ];
    for (const [state, kind, left] of shots) {
      const per = periods.find((x) => x.kind === kind);
      if (!per) continue;
      await step(combo, p, state, async () => {
        if (!(await jump(per.id, Math.min(left, Math.max(1, per.seconds - 1))))) throw new Error(`The practice clock did not jump to ${per.id}`);
        await settle(page, 350);
        await capture(page, combo, p, state);
      });
    }
    const last = periods[periods.length - 1];
    if (last) {
      await step(combo, p, 'Review', async () => {
        await jump(last.id, 0);
        // With season rules the Review group opens; with none (a plain clock) only the clock shows the end.
        await page.waitForSelector('[data-practice-review], .pm-digits.ended', { timeout: 4000 });
        await settle(page, 350);
        await capture(page, combo, p, 'Review', { shotAlways: true });
      });
    }
    await step(combo, p, 'Full window', async () => {
      await page.evaluate(() => window.__kineticPractice.full(true));
      await page.waitForSelector('[data-practice-full]', { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Full window', { shotAlways: true });
    });
    // The practice log (a sample day of three matches, never saved) and the Robot events card (sample
    // chips and a held count over its limit, never applied).  Both sit low on a tall page, so each is scrolled into
    // view and checked where it is.
    await page.evaluate(() => window.__kineticPractice.full(false));
    // sample(true) is false with no season rules (a plain clock has neither card).
    if (await page.evaluate(() => typeof window.__kineticPractice.sample === 'function' && window.__kineticPractice.sample(true))) {
      for (const [state, sel] of [
        ['Robot events', '[data-practice-robot]'],
        ['Practice log', '[data-practice-session-table]'],
      ]) {
        await step(combo, p, state, async () => {
          await page.waitForSelector(sel, { timeout: 4000 });
          await scrollToEl(page, sel);
          await settle(page, 300);
          await captureHere(page, combo, p, state);
        });
      }
    }
  } finally {
    await page.evaluate(() => window.__kineticPractice?.reset()).catch(() => {});
    await closeDialogs(page);
  }
}
