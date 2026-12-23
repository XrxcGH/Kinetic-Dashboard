import { SETTLE_MS } from '../options.mjs';
import { errors, runNotes } from '../run.mjs';
import { sleep } from '../util.mjs';
import { capture, closeDialogs, desktopOnly, settle, step } from '../screen.mjs';

/**
 * Code & Deploy, every combo: each tab of the Project card (Overview, History, Folder, GitHub, Robot; History also with
 * the changes of its newest commit shown) and of the Build & Deploy card (Build, Deploy, Commit), read from the cards'
 * tab strips (`#proj-tab-*`, `#ship-tab-*`), so a tab added later is visited too.  The tabs the page had are chosen
 * again afterwards.  The page needs the desktop bridge: in a plain browser it shows its desktop-only fallback, and the
 * steps are skipped, with a note.
 */
export async function visitCodeDeploy(page, combo, p) {
  if (!(await page.$('[role="tab"][id^="proj-tab-"]'))) {
    runNotes.add(
      (await desktopOnly(page))
        ? 'The Code & Deploy tab steps were skipped: the page showed its desktop-only fallback (a plain browser has no desktop bridge).'
        : 'The Code & Deploy tab steps were skipped: the Project card has no tab strip (#proj-tab-*).',
    );
    return;
  }
  const tabsOf = (prefix) =>
    page.evaluate(
      (pre) =>
        [...document.querySelectorAll(`[role="tab"][id^="${pre}"]`)].map((t) => ({
          id: t.id,
          // the label without a count badge ("Commit 2")
          label: (t.textContent || '').replace(/\s*\d+\s*$/, '').replace(/\s+/g, ' ').trim(),
          selected: t.getAttribute('aria-selected') === 'true',
        })),
      prefix,
    );
  const choose = (id) =>
    page.evaluate((i) => {
      const t = document.getElementById(i);
      t?.click();
      return !!t;
    }, id);
  for (const [prefix, card] of [
    ['proj-tab-', 'Project'],
    ['ship-tab-', 'Build & Deploy'],
  ]) {
    const tabs = await tabsOf(prefix);
    const was = tabs.find((t) => t.selected);
    for (const t of tabs) {
      const state = `${card}: ${t.label}`;
      await step(combo, p, state, async () => {
        if (!(await choose(t.id))) throw new Error(`The ${t.label} tab (#${t.id}) went away`);
        await page.waitForFunction((i) => document.getElementById(i)?.getAttribute('aria-selected') === 'true', { timeout: 3000 }, t.id);
        await settle(page, Math.min(SETTLE_MS, 400));
        await capture(page, combo, p, state, { shotAlways: true });
      });
      if (t.id !== 'proj-tab-history') continue;
      // The newest commit's changes (a diff under the commit), then hidden again.  Skipped when the project has no
      // commits (no "Changes of …" button).
      const changes = `${card}: History, changes of a commit`;
      await step(combo, p, changes, async () => {
        const panel = '#proj-panel-history';
        await page.waitForSelector(`${panel} .cd-commits, ${panel} .hint`, { timeout: 5000 }).catch(() => {});
        const opened = await page.evaluate((sel) => {
          const b = document.querySelector(`${sel} button[aria-label^="Changes of "]`);
          b?.click();
          return !!b;
        }, panel);
        if (!opened) return;
        await page.waitForSelector(`${panel} .cd-diff`, { timeout: 5000 });
        await settle(page, 300);
        await capture(page, combo, p, changes, { shotAlways: true });
        await page.evaluate((sel) => document.querySelector(`${sel} button[aria-label^="Hide changes of "]`)?.click(), panel);
      });
    }
    if (was) await choose(was.id).catch(() => {});
    await settle(page, 150);
  }
}

/**
 * Code & Deploy, New robot project from the Kinetic template.  With the desktop bridge (#proj-tab-template
 * is there): the Template tab, then New project when this copy has the template (the dialog opens and is closed with
 * Escape; nothing is created).  In a plain browser the page shows its desktop-only fallback, so the dev seed
 * window.__kineticNewProjectSeed (code/newProjectAuditSeed.dev.ts, only while the audit runs) lays out each state as a
 * preview that makes no native call: the tab without a template, the form, Advanced, problems, creating, created
 * (committed, and init only), and an error.  It also checks that Escape waits while the project is being created and
 * closes the idle dialog.  One note per combo names the states reached.
 */
export async function visitNewProject(page, combo, p) {
  if (await page.$('#proj-tab-template')) {
    const was = await page.evaluate(() => document.querySelector('[role="tab"][id^="proj-tab-"][aria-selected="true"]')?.id ?? null);
    await step(combo, p, 'Project: Template, New project', async () => {
      await page.evaluate(() => document.getElementById('proj-tab-template')?.click());
      await page.waitForFunction(() => document.getElementById('proj-tab-template')?.getAttribute('aria-selected') === 'true', { timeout: 3000 });
      // template.info() answers: the New project button stops waiting (aria-busy) either way.
      await page.waitForFunction(() => document.querySelector('#proj-panel-template [data-np-new]')?.getAttribute('aria-busy') === 'false', { timeout: 8000 });
      const opened = await page.evaluate(() => {
        const b = document.querySelector('#proj-panel-template [data-np-new]');
        if (!b || b.disabled) return false;
        b.click();
        return true;
      });
      if (!opened) {
        runNotes.add('The New project dialog was not opened on the desktop: this copy of Kinetic has no robot template yet (the Template tab says so).');
        return;
      }
      await page.waitForSelector('[data-np-dialog="form"] [data-np-plan]', { timeout: 4000 });
      await settle(page, 350);
      await capture(page, combo, p, 'New project: form', { shotAlways: true });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-np-dialog]'), { timeout: 3000 });
    });
    if (was) await page.evaluate((id) => document.getElementById(id)?.click(), was).catch(() => {});
    await settle(page, 150);
    return;
  }
  const seeded = await page
    .waitForFunction(() => typeof window.__kineticNewProjectSeed === 'function', { timeout: 5000 })
    .then(() => true, () => false);
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › New project seed`, message: 'window.__kineticNewProjectSeed is missing (a production build?): the New project states were not laid out' });
    return;
  }
  const seed = async (s) => {
    const res = await page.evaluate((x) => window.__kineticNewProjectSeed(x), s);
    if (res !== 'ok') throw new Error(`The New project seed failed for ${s}: ${res}`);
  };
  const count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
  const screens = [
    ['unavailable', 'New project: Template tab without a template', '[data-np-preview="tab"] [data-np-new]:disabled'],
    ['form', 'New project: form', '[data-np-dialog="form"] [data-np-plan]'],
    ['kit', 'New project: kit', '[data-np-localizer]'],
    ['advanced', 'New project: Advanced', '[data-np-advanced][open] input'],
    ['problems', 'New project: problems', '[data-np-dialog="form"] [data-np-problem]'],
    ['running', 'New project: creating', '.modal:has([data-np-dialog="running"]) [data-np-create].busy'],
    ['success', 'New project: created', '[data-np-result="committed"]'],
    ['successInitOnly', 'New project: created, no first commit', '[data-np-result="initOnly"]'],
    ['error', 'New project: error', '[data-np-error]'],
  ];
  const reached = [];
  for (const [s, state, sel] of screens) {
    const ok = await step(combo, p, state, async () => {
      await seed(s);
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'problems' && (await count('[data-np-problem]')) < 3) throw new Error('The problems state shows fewer than three fields with problems (folder, team number, and package)');
      if (s === 'success' && (await count('[data-np-open], [data-np-doc], [data-np-studio]')) !== 3) {
        throw new Error('The created state needs Open as project, Open START_HERE.md, and Open in Android Studio');
      }
      if (s === 'kit') await page.evaluate(() => document.querySelector('[data-np-localizer]').scrollIntoView({ block: 'center' }));
      if (s === 'successInitOnly' && (await count('[data-np-studio]'))) throw new Error('Open in Android Studio shows without Android Studio');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
      if (s === 'running') {
        // Escape waits: the call cannot be canceled.
        await page.keyboard.press('Escape');
        await sleep(250);
        if (!(await page.$('[data-np-dialog="running"]'))) throw new Error('Escape closed the New project dialog while the project was being created');
      }
    });
    if (ok) reached.push(s);
  }
  await step(combo, p, 'New project: Escape closes the idle dialog', async () => {
    await seed('form');
    await page.waitForSelector('[data-np-dialog="form"]', { timeout: 4000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-np-dialog]'), { timeout: 3000 });
  });
  await page.evaluate(() => window.__kineticNewProjectSeed('reset')).catch(() => {});
  await closeDialogs(page);
  runNotes.add(`New project (dev seed, ${combo.label}): ${reached.length ? reached.join(', ') : 'no state'} laid out.`);
}
