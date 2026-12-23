import { errors } from '../run.mjs';
import { readPages } from '../combos.mjs';
import { capture, closeDialogs, dismissToasts, goPage, settle, step } from '../screen.mjs';

/**
 * Test Day suggestion chips: opens a made-up "Pre-match self-check"
 * checklist whose steps carry indented kinetic-check comments (as an unsaved starter, the way the browser opens one),
 * lays the chips out through the dev-only seed (src/pages/testday/useCheckInput.ts, window.__kineticTestDaySeed) in
 * their pass and unknown states, then their warning state, then clicks "Accept all suggestions" and captures its toast
 * and the accepted steps.  The checklist, its session, and the seed are removed afterward, so Test Day is back on its
 * welcome card.  Generic names and made-up values only.
 */
const TD_UNSAVED = 'kinetic.testday.unsaved';
const TD_UNSAVED_NAME = 'kinetic.testday.unsavedName';
const TD_AUDIT_TITLE = 'Pre-match self-check (audit)';
const TD_AUDIT_MD = [
  `# ${TD_AUDIT_TITLE}`,
  '',
  '## 1. Power and versions',
  '',
  '- [ ] **1.1** The battery reads at least 12.6 V at rest',
  '  <!-- kinetic-check: battery-rest -->',
  '- [ ] **1.2** The SDK and RC app versions are current, and the active configuration is the competition one',
  '  <!-- kinetic-check: versions -->',
  '  <!-- kinetic-check: config-name -->',
  '- [ ] **1.3** The Robot Controller name is the team number followed by -RC',
  '  <!-- kinetic-check: rc-name -->',
  '',
  '## 2. Hubs',
  '',
  '- [ ] **2.1** The hubs report no warnings',
  '  <!-- kinetic-check: hub-warnings -->',
  '- [ ] **2.2** Every hub responds',
  '  <!-- kinetic-check: hubs-responding -->',
  '- [ ] **2.3** A step whose check id has a typo',
  '  <!-- kinetic-check: battery-rset -->',
  '- [ ] **2.4** The grounding strap is fitted (no check: look at the robot)',
  '',
].join('\n');
const TD_SEED_BASE = {
  connected: true,
  opModeRunning: false,
  robot: { name: 'Practice Robot', sdk: '10.1', rcApp: '10.1' },
  team: null,
  minVersions: null,
  minVersionsSource: null,
  configName: 'CompetitionBot',
  faults: [],
};

export async function visitTestDaySuggestions(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticTestDaySeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › suggestions seed`, message: 'window.__kineticTestDaySeed is missing (a production build?): the suggestion chips were not laid out' });
    return;
  }
  const other = readPages().find((x) => x.id === 'dashboard' && x.id !== p.id);
  const reopen = async () => {
    if (other) await goPage(page, other);
    await goPage(page, p);
  };
  const seed = (o) => page.evaluate((x) => window.__kineticTestDaySeed(x), o);
  try {
    await step(combo, p, 'Suggestions: pass and unknown', async () => {
      await closeDialogs(page);
      await page.evaluate(
        (k, n, title, md) => {
          localStorage.removeItem(`kinetic.testday.session.${title}`);
          sessionStorage.setItem(k, md);
          sessionStorage.removeItem(n);
        },
        TD_UNSAVED,
        TD_UNSAVED_NAME,
        TD_AUDIT_TITLE,
        TD_AUDIT_MD,
      );
      await seed({ ...TD_SEED_BASE, batteryV: 12.71, hubWarnings: [] });
      await reopen();
      await page.waitForSelector('.td-suggest.v-pass', { timeout: 5000 });
      if (!(await page.$('.td-suggest.v-unknown'))) throw new Error('No unknown chip (the rc-name step without a team number)');
      if (!(await page.$('.td-accept-all'))) throw new Error('No "Accept all suggestions" button');
      await dismissToasts(page);
      await settle(page, 350);
      await capture(page, combo, p, 'Suggestions: pass and unknown', { shotAlways: true });
    });
    await step(combo, p, 'Suggestions: warning', async () => {
      await seed({ ...TD_SEED_BASE, batteryV: 12.31, hubWarnings: ['Expansion Hub 2 saw low battery voltage'] });
      await page.waitForSelector('.td-suggest.v-warn', { timeout: 4000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Suggestions: warning', { shotAlways: true });
    });
    await step(combo, p, 'Accept all suggestions: toast', async () => {
      await page.click('.td-accept-all');
      await page.waitForSelector('[class*="toast"]', { timeout: 3000 });
      await page.waitForFunction(() => !document.querySelector('.td-accept-all'), { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Accept all suggestions: toast', { shotAlways: true });
      if (await dismissToasts(page)) await settle(page, 250);
      await page.evaluate(() => document.querySelector('.testday-list')?.scrollIntoView({ block: 'start' }));
      await settle(page, 250);
      await capture(page, combo, p, 'Accept all suggestions: accepted steps');
    });
  } finally {
    await seed('reset').catch(() => {});
    await page
      .evaluate(
        (k, n, title) => {
          sessionStorage.removeItem(k);
          sessionStorage.removeItem(n);
          localStorage.removeItem(`kinetic.testday.session.${title}`);
        },
        TD_UNSAVED,
        TD_UNSAVED_NAME,
        TD_AUDIT_TITLE,
      )
      .catch(() => {});
    await dismissToasts(page);
    await reopen().catch(() => {});
  }
}
