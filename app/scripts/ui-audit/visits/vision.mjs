import { errors, log, runNotes } from '../run.mjs';
import { sleep } from '../util.mjs';
import { readPages } from '../combos.mjs';
import { captureHere, closeDialogs, goPage, scrollToEl, settle, step } from '../screen.mjs';
import { VISION_TOOL_VISITS } from './vision-tools.mjs';

/**
 * Vision page.  In the connected, idle combos: the Limelight card with the fake Limelight's status,
 * pipelines, and results (the default simulator runs FakeLimelightApi behind Kinetic's /limelight/api proxy), then the
 * Switch dialog opened and cancelled (never confirmed: every combo shares one simulator), then each VISION_TOOL_VISITS
 * entry.  In the competition combos (called after Settings, because they do not list the page): the card's "proxy is
 * off" line.
 */
export async function visitVision(page, combo, p) {
  const CARD = 'section[aria-label="Limelight"]';
  if (combo.conn === 'competition') {
    const vision = readPages().find((x) => x.id === 'vision');
    if (!vision) return;
    const state = 'Competition mode: Limelight proxy is off';
    await step(combo, vision, state, async () => {
      await closeDialogs(page);
      await goPage(page, vision);
      await page
        .waitForFunction((s) => /proxy is off/i.test(document.querySelector(`${s} [data-ll="off"]`)?.textContent || ''), { timeout: 8000 }, CARD)
        .catch(() => {
          throw new Error('The Limelight card does not say that its proxy is off in competition mode');
        });
      await settle(page, 300);
      await captureHere(page, combo, vision, state);
    });
    return;
  }
  if (combo.conn !== 'connected' || combo.run) return;
  const cardState = 'Limelight: status, pipelines, and results';
  const shown = await step(combo, p, cardState, async () => {
    await closeDialogs(page);
    const ok = await page
      .waitForFunction(
        (s) =>
          !!document.querySelector(`${s} [data-ll="status"]`) &&
          document.querySelectorAll(`${s} .vp-pipe`).length > 0 &&
          !!document.querySelector(`${s} [data-ll="results"] .sp-stats`),
        { timeout: 30000 }, // a GitHub computer draws the 3840 px window slowly
        CARD,
      )
      .then(() => true)
      .catch(() => false);
    if (!ok) {
      const why = await page.evaluate((s) => (document.querySelector(s)?.textContent || 'no Limelight card on the page').replace(/\s+/g, ' ').trim().slice(0, 240), CARD);
      throw new Error(`The Limelight card did not show the fake Limelight's status, pipelines, and results: ${why}`);
    }
    await scrollToEl(page, CARD);
    await settle(page, 300);
    const seen = await page.evaluate((s) => {
      const card = document.querySelector(s);
      const stats = [...card.querySelectorAll('[data-ll="status"] .sp-stat')].map((x) => `${x.querySelector('.k')?.textContent}=${x.querySelector('.v')?.textContent}`);
      return { stats, pipelines: card.querySelectorAll('.vp-pipe').length, tagRows: card.querySelectorAll('.vp-table tbody tr').length };
    }, CARD);
    log(`Vision: Limelight card in ${combo.label}: ${seen.stats.join(', ')}; ${seen.pipelines} pipelines; ${seen.tagRows} tag rows`);
    await captureHere(page, combo, p, cardState);
  });
  if (shown) {
    const dialogState = 'Limelight: Switch dialog (cancelled)';
    await step(combo, p, dialogState, async () => {
      const opened = await page.evaluate((s) => {
        const b = [...document.querySelectorAll(`${s} .vp-pipe button`)].find((x) => !x.disabled);
        b?.click();
        return !!b;
      }, CARD);
      if (!opened) throw new Error('No pipeline on the Limelight card has a Switch button');
      await page.waitForFunction(() => /Robot code may switch it back/.test(document.querySelector('.modal[aria-modal="true"]')?.textContent || ''), { timeout: 5000 });
      await settle(page, 250);
      await captureHere(page, combo, p, dialogState);
      // Cancel, never Switch
      const cancelled = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.modal[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Cancel');
        b?.click();
        return !!b;
      });
      if (!cancelled) await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.modal[aria-modal="true"]'), { timeout: 3000 });
    });
  }
  const kit = { settle, captureHere, closeDialogs, scrollToEl, goPage, sleep };
  for (const t of VISION_TOOL_VISITS) {
    await step(combo, p, t.state, async () => {
      await closeDialogs(page);
      await t.run(page, combo, p, kit);
    });
  }
  await closeDialogs(page);
}

/**
 * The Vision page's cards after the Limelight card, in the connected, idle combos: each .vp-cell card
 * (MegaTag, Cameras, Detections, Health, and any later card) scrolled to the top and captured, so the cards and what they
 * show are audited at every size; then the Link and power card's "Open vision health" on the Hardware page, which must
 * open the Vision page with the Health card focused.  The Detections card shows only while the robot publishes det/
 * arrays (the simulator with --sim-camera); without it the run notes say so.
 */
export async function visitVisionCards(page, combo, p) {
  if (combo.conn !== 'connected' || combo.run) return;
  const cells = await page
    .waitForFunction(() => !!document.querySelector('main.page .vp-cell section[aria-label="Cameras"]'), { timeout: 10000 })
    .then(() => page.evaluate(() => [...document.querySelectorAll('main.page .vp-cell')].map((c) => c.querySelector('section.panel')?.getAttribute('aria-label') || '')))
    .catch(() => null);
  if (!cells) {
    errors.push({ combo: combo.label, where: `${p.label} › Vision cards`, message: 'The Cameras card did not show on the Vision page of a connected robot' });
    return;
  }
  if (!cells.includes('Detections')) runNotes.add('The Vision page Detections card was not audited: the robot published no det/ arrays (the simulator needs --sim-camera and a tag in view; with --tag-layout the idle robot sees none).');
  for (let i = 0; i < cells.length; i++) {
    const title = cells[i];
    if (!title || title === 'Limelight') continue; // visitVision captures the Limelight card
    const state = `Card: ${title}`;
    await step(combo, p, state, async () => {
      await closeDialogs(page);
      const found = await page.evaluate((k) => {
        const el = document.querySelectorAll('main.page .vp-cell')[k];
        el?.scrollIntoView({ block: 'start' });
        return !!el;
      }, i);
      if (!found) throw new Error(`The Vision page card ${title} is gone`);
      await settle(page, 400);
      const seen = await page.evaluate((k) => {
        const el = document.querySelectorAll('main.page .vp-cell')[k];
        const stats = [...el.querySelectorAll('.sp-stat')].slice(0, 6).map((x) => `${x.querySelector('.k')?.textContent}=${x.querySelector('.v')?.textContent}`);
        return { stats, rows: el.querySelectorAll('tbody tr').length, items: el.querySelectorAll('li').length, state: el.querySelector('[data-vp="det-state"]')?.textContent || '' };
      }, i);
      log(`Vision: ${title} card in ${combo.label}: ${seen.stats.join(', ') || 'no stats'}; ${seen.rows} table rows; ${seen.items} list items${seen.state ? `; ${seen.state}` : ''}`);
      await captureHere(page, combo, p, state);
    });
  }
  const hardware = readPages().find((x) => x.id === 'hardware');
  if (!hardware) return;
  const state = 'Health card: opened from Link and power';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    await goPage(page, hardware);
    const clicked = await page
      .waitForFunction(() => [...document.querySelectorAll('main.page button')].some((b) => (b.textContent || '').trim() === 'Open vision health'), { timeout: 8000 })
      .then(() => page.evaluate(() => [...document.querySelectorAll('main.page button')].find((b) => (b.textContent || '').trim() === 'Open vision health')?.click()))
      .then(() => true)
      .catch(() => false);
    if (!clicked) {
      runNotes.add('The "Open vision health" step was skipped where the Link and power card showed no Vision link row (no camera publishes fps, latency, or capture age).');
      await goPage(page, p);
      return;
    }
    await page.waitForFunction((label) => document.querySelector('main.page')?.getAttribute('aria-label') === label, { timeout: 8000 }, p.label);
    await page.waitForFunction(() => document.activeElement?.id === 'vision-health', { timeout: 5000 }).catch(() => {
      throw new Error('"Open vision health" opened the Vision page but did not focus its Health card');
    });
    await settle(page, 400);
    await captureHere(page, combo, p, state);
  });
  await closeDialogs(page);
}
