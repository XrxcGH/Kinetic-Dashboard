import { sleep } from '../util.mjs';
import { captureHere, settle } from '../screen.mjs';

/**
 * The run view and Practice stop in the audit.  Practice stop is
 * done for real (its button, then Esc, the way a person stops it), so the Drive Tuning Safety card and the Device
 * Tester's first timed run need no dev-only path.  Each run view is checked as it shows: while it counts, and as it
 * ended.  Nothing here starts an OpMode; the Device Tester's timed run stays inside visitDeviceTester (the tester lock).
 */
export const RUN_VIEW = '[data-run-overlay]';

/**
 * Emulates a focused page (CDP Emulation.setFocusEmulationEnabled): the combos run side by side, and a run's start gate
 * asks for a focused window and stops on blur.
 */
export async function focusPage(page) {
  try {
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  } catch {
    await page.bringToFront().catch(() => {});
  }
}

/** Closes an ended run view with its Close button (armed a moment after the end); quiet when none shows. */
export async function closeRunView(page) {
  if (!(await page.$(RUN_VIEW))) return;
  await sleep(400);
  await page.evaluate((s) => document.querySelector(`${s} .ro-close`)?.click(), RUN_VIEW);
  await page.waitForFunction((s) => !document.querySelector(s), { timeout: 5000 }, RUN_VIEW).catch(() => {});
}

/**
 * Practice stop for real inside `scope`: its button starts the dry countdown (nothing moves), the run view is checked
 * while it counts, Space stops it (Esc would also end the OpMode the next steps need), and the ended view ("Stopped with
 * Space. You are ready.") is checked and closed.  False when `scope` shows no Practice stop button to press (the Device Tester hides its drill once it passed this session).
 */
export async function practiceStopIn(page, combo, p, scope, label) {
  const btn = `${scope} [data-practice-stop] .ps-start`;
  const ready = await page.evaluate((s) => {
    const b = document.querySelector(s);
    if (!b || b.disabled) return false;
    b.scrollIntoView({ block: 'center' });
    return true;
  }, btn);
  if (!ready) return false;
  await focusPage(page);
  await page.click(btn);
  await page.waitForSelector(`${RUN_VIEW}.ro-t-count`, { timeout: 3000 });
  await settle(page, 300);
  await captureHere(page, combo, p, `${label}: run view, counting`);
  await page.keyboard.press('Space');
  const stopped = () => page.waitForSelector(`${RUN_VIEW}.ro-t-stop`, { timeout: 3000 });
  await stopped().catch(async () => {
    // on a busy computer the capture above can outlast the 5 s countdown: once more, stopped at once
    await closeRunView(page);
    await page.click(btn);
    await page.waitForSelector(`${RUN_VIEW}.ro-t-count`, { timeout: 3000 });
    await page.keyboard.press('Space');
    await stopped();
  });
  await settle(page, 300);
  await captureHere(page, combo, p, `${label}: run view, stopped`);
  await closeRunView(page);
  return true;
}
