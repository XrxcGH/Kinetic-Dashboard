import { capture, closeDialogs, settle, step } from '../screen.mjs';

/** Settings > Appearance > Window in the browser build: every control is shown disabled ("Needs the Kinetic desktop app"). */
export async function visitWindowCard(page, combo, p) {
  const state = 'Appearance: Window card (browser)';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => /appearance/i.test(x.textContent || ''));
      t?.click();
      return !!t;
    });
    if (!ok) throw new Error('The Settings Appearance tab was not found');
    await page.waitForSelector('#settings-window', { timeout: 5000 });
    await page.evaluate(() => document.getElementById('settings-window')?.scrollIntoView({ block: 'start' }));
    await settle(page, 300);
    const enabled = await page.evaluate(() =>
      [...document.querySelectorAll('#settings-window :is(input, select, textarea, button, [role=switch], [role=radio])')]
        .filter((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && b.getBoundingClientRect().width > 0)
        .map((b) => (b.getAttribute('aria-label') || b.getAttribute('name') || b.textContent || b.tagName).trim().slice(0, 40)),
    );
    await capture(page, combo, p, state, { shotAlways: true });
    if (enabled.length) throw new Error(`The Window card has controls enabled in the browser build: ${enabled.slice(0, 5).join(', ')}`);
  });
}

/**
 * Settings > Network > Competition mode in the competition state: the card with its switch on (the seeded setting),
 * next to the robot address controls that cannot connect. "Network: Competition mode on".
 */
export async function visitCompetitionCard(page, combo, p) {
  const state = 'Network: Competition mode on';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => /network/i.test(x.textContent || ''));
      t?.click();
      return !!t;
    });
    if (!ok) throw new Error('The Settings Network tab was not found');
    await page.waitForSelector('#settings-competition', { timeout: 5000 });
    await page.evaluate(() => document.getElementById('settings-competition')?.scrollIntoView({ block: 'start' }));
    await settle(page, 300);
    const on = await page.evaluate(() => {
      const sw = document.querySelector('#settings-competition :is([role=switch], input[type=checkbox])');
      return sw ? sw.getAttribute('aria-checked') === 'true' || sw.checked === true : null;
    });
    await capture(page, combo, p, state, { shotAlways: true });
    if (on === null) throw new Error('The Competition mode card has no switch');
    if (!on) throw new Error('The Competition mode switch is off although competitionMode was seeded on');
  });
}
