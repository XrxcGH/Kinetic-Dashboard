import { SETTLE_MS } from '../options.mjs';
import { sleep } from '../util.mjs';
import { capture, closeDialogs, dismissToasts, settle, step } from '../screen.mjs';

/**
 * The Optimize panel of the Auto Builder, in the deep combos after visitAutoBuilder added the example autos: for an
 * example path and an example auto, the panel before a search (also with a pose that may move), while the real search
 * runs, and with its answer (a faster route or none; the state's name says which).  Nothing is applied, and the panel
 * closes at the end.
 */
export async function visitAutoBuilderOptimize(page, combo, p) {
  const narrow = () => page.evaluate(() => !!document.querySelector('.ab-page.ab-narrow'));
  const listOpen = () => page.evaluate(() => !!document.querySelector('.ab-page .ab-col-browser'));
  const openFile = async (kind, name) => {
    if (!(await listOpen())) {
      await page.evaluate(() => document.querySelector('.ab-toolbar button[aria-label="File list"]')?.click());
      await page.waitForSelector('.ab-page .ab-col-browser', { timeout: 3000 });
    }
    await page.evaluate((k) => [...document.querySelectorAll('#ab-browser [role="tab"]')].find((t) => t.textContent.trim().toLowerCase().startsWith(k))?.click(), kind);
    await sleep(150);
    const found = await page.evaluate((n) => {
      const b = [...document.querySelectorAll('#ab-browser li.ab-row > button.ab-row-main')].find((x) => x.textContent.trim().startsWith(n));
      b?.click();
      return !!b;
    }, name);
    if (!found) throw new Error(`"${name}" not found in the Auto Builder file list`);
    await sleep(200);
    if ((await narrow()) && (await listOpen())) {
      await page.keyboard.press('Escape');
      await sleep(150);
    }
  };
  const foot = (text) =>
    page.evaluate((t) => {
      const b = [...document.querySelectorAll('.ab-opt .ab-opt-foot button')].find((x) => x.textContent.trim() === t);
      b?.click();
      return !!b;
    }, text);
  const hasButton = (text) => page.evaluate((t) => [...document.querySelectorAll('.ab-opt .ab-opt-foot button')].some((x) => x.textContent.trim() === t), text);

  await closeDialogs(page);
  for (const [kind, name] of [['path', 'To pickup'], ['auto', 'Two cycle']]) {
    const ok = await step(combo, p, `Optimize ${kind}`, async () => {
      await openFile(kind, name);
      await page.evaluate(() => document.querySelector('.ab-toolbar .ab-optimize-btn')?.click());
      await page.waitForSelector('.ab-opt .ab-opt-foot button', { timeout: 5000 });
      await dismissToasts(page);
      await settle(page, Math.min(SETTLE_MS, 400));
      await capture(page, combo, p, `Optimize ${kind}`, { shotAlways: true });
    });
    if (!ok) continue;
    await step(combo, p, `Optimize ${kind}: a pose that may move`, async () => {
      await page.evaluate(() => {
        const head = [...document.querySelectorAll('.ab-opt .ab-sec-title button')].find((b) => /^Poses that may move/.test(b.textContent.trim()));
        if (head?.getAttribute('aria-expanded') === 'false') head.click();
      });
      await sleep(150);
      const on = await page.evaluate(() => {
        const box = document.querySelector('.ab-opt-poses input[type="checkbox"]:not(:disabled)');
        if (box && !box.checked) box.click();
        return !!box;
      });
      // In the sample, an intake runs beside this path in an auto, so its poses are fixed: that list, with the reasons, is
      // measured instead.  The auto has poses that may move.
      if (on) await page.waitForSelector('.ab-opt-pose', { timeout: 3000 });
      else if (kind === 'auto' || !(await page.$('.ab-opt-poses input[type="checkbox"]:disabled'))) throw new Error('No pose that may move in the Optimize panel');
      await page.evaluate(() => {
        const body = document.querySelector('.ab-opt-body');
        body.scrollTop += document.querySelector('.ab-opt-poses').getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
      });
      await settle(page, 300);
      await capture(page, combo, p, `Optimize ${kind}: a pose that may move`, { shotAlways: true });
    });
    await step(combo, p, `Optimize ${kind}: searching`, async () => {
      await sleep(600); // the panel ignores a click right after its buttons changed
      if (!(await foot('Start'))) throw new Error('No Start button in the Optimize panel');
      await page.waitForSelector('.ab-opt [role="progressbar"]', { timeout: 3000 });
      await settle(page, 700);
      if (!(await hasButton('Cancel'))) return; // the search was faster than the screenshot
      await capture(page, combo, p, `Optimize ${kind}: searching`, { shotAlways: true });
    });
    await step(combo, p, `Optimize ${kind}: answer`, async () => {
      await foot('Stop and show the best');
      await page.waitForFunction(() => !document.querySelector('.ab-opt [role="progressbar"]'), { timeout: 20000 });
      if (await page.evaluate(() => !!document.querySelector('.ab-opt .ab-msg.error'))) throw new Error('The search ended with an error');
      await settle(page, Math.min(SETTLE_MS, 400));
      await capture(page, combo, p, `Optimize ${kind}: ${(await hasButton('Use this route')) ? 'a faster route' : 'no faster route'}`, { shotAlways: true });
    });
    await step(combo, p, `Optimize ${kind}: closed`, async () => {
      await page.evaluate(() => document.querySelector('.ab-opt button[aria-label="Close"]')?.click());
      await sleep(200);
      if (await page.evaluate(() => !!document.querySelector('.ab-opt'))) throw new Error('The Optimize panel did not close');
    });
  }
}
