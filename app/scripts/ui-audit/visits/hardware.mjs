import { withOpModeLock } from '../opmode-lock.mjs';
import { readPages } from '../combos.mjs';
import { capture, captureHere, closeDialogs, goPage, scrollToEl, settle, step } from '../screen.mjs';
import { visitDeviceTester } from './device-tester.mjs';
import { visitFaultChip } from './status-bar.mjs';

/**
 * Hardware page, Robot health, in the deep combos: (1) the Hubs card, (2) the "Hub LED
 * codes" dialog, (3) the Hubs card with latched faults (needs the simulator started with --hubs 4 --faults all; skipped
 * when no fault latches), (4) the Loop time card, (5) the Device Tester on the simulator: started, the current limit
 * set to 0.1 A (its "free-spinning motor" hint), Practice stop (its run view counting and stopped), the first motor's
 * timed run until the guard trips (its run view counting and with the fault), the latched fault banner and the motor
 * cards with the Run buttons blocked and the last-run statistics, the "Turn off the current limit?"
 * confirmation (cancelled), and Clear (the card and its motor cards again); then the tester is stopped.  One combo at a time runs the tester, and only in the idle state
 * with no other OpMode active.  (6) Settings > Network > Robot health.
 */
export async function visitHardware(page, combo, p) {
  const hubs = '#hardware-hubs';
  await step(combo, p, 'Hubs card', async () => {
    await closeDialogs(page);
    if (!(await scrollToEl(page, hubs))) throw new Error('The Hubs card (#hardware-hubs) is not on the Hardware page');
    await settle(page, 400);
    await captureHere(page, combo, p, 'Hubs card');
  });
  await step(combo, p, 'Dialog: Hub LED codes', async () => {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('main.page button')].find((x) => x.getBoundingClientRect().width > 0 && (x.getAttribute('aria-label') || x.textContent || '').replace(/\s+/g, ' ').trim() === 'Hub LED codes');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('No button named "Hub LED codes" on the Hardware page');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Hub LED codes', { shotAlways: true });
    await closeDialogs(page);
  });
  await step(combo, p, 'Hubs card: faults', async () => {
    // The fault toggles are on only when the simulator was started with --faults: then a fault latches within seconds.
    const latched = await page.waitForSelector(`${hubs} [aria-label="Latched faults"]`, { timeout: 8000 }).then(
      () => true,
      () => false,
    );
    if (!latched) return;
    await scrollToEl(page, hubs);
    await settle(page, 300);
    await captureHere(page, combo, p, 'Hubs card: faults');
  });
  await step(combo, p, 'Loop time card', async () => {
    if (!(await scrollToEl(page, 'section[aria-label="Loop time"]'))) throw new Error('The Loop time card is not on the Hardware page');
    await settle(page, 300);
    await captureHere(page, combo, p, 'Loop time card');
  });
  if (combo.conn === 'connected' && !combo.run) await withOpModeLock(() => visitDeviceTester(page, combo, p), page);
  await visitFaultChip(page, combo, p);
  const settings = readPages().find((x) => x.id === 'settings');
  if (settings) {
    await step(combo, settings, 'Network: Robot health', async () => {
      await closeDialogs(page);
      await goPage(page, settings);
      const ok = await page.evaluate(() => {
        const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => /network/i.test(x.textContent || ''));
        t?.click();
        return !!t;
      });
      if (!ok) throw new Error('The Settings Network tab was not found');
      await page.waitForSelector('#settings-robothealth', { timeout: 5000 });
      await scrollToEl(page, '#settings-robothealth');
      await settle(page, 300);
      await captureHere(page, combo, settings, 'Network: Robot health');
    });
    await goPage(page, p).catch(() => {});
  }
}
