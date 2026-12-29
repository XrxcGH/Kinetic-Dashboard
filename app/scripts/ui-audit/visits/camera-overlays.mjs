import { sleep } from '../util.mjs';
import { CHECKS, ensureConnection } from '../browser.mjs';
import { captureHere, closeDialogs, goPage, reload, scrollToEl, settle, step } from '../screen.mjs';

/**
 * The Camera widget's overlays, in the deep combos, on the Dashboard (the
 * first Camera card on any tab) and on Shooter & Vision (its camera panel): the camera settings with the overlay rows,
 * then the tag outline, color box, crosshair, and region of interest toggles all on (the settings, then the camera),
 * then each toggle back as it was.  On the Dashboard the settings dialog saves a draft, so it is saved both times; on
 * Shooter & Vision the settings apply at once, and "kinetic.shooter.camera" is seeded with {"showRoi": true} (merged
 * into the saved value) before the page loads, so the region of interest shows from the start; the saved value is put
 * back afterwards.  The "No new detections" chip and a color-box source need forced states the simulator cannot give, so
 * they are not checked.
 */
export async function visitCameraOverlays(page, combo, p) {
  const TOGGLES = ['Tag outlines', 'Color boxes', 'Crosshair', 'Region of interest'];
  const MODAL = '[aria-modal="true"]';
  /** The four toggles' states in the open dialog (null when a toggle is missing). */
  const readToggles = () =>
    page.evaluate(
      (m, names) => {
        const labels = [...document.querySelectorAll(`${m} label.checkbox`)];
        return names.map((n) => {
          const l = labels.find((x) => (x.textContent || '').trim() === n);
          const box = l?.querySelector('input[type="checkbox"]');
          return box ? box.checked : null;
        });
      },
      MODAL,
      TOGGLES,
    );
  /** Sets the toggles in the open dialog to `want` (true/false per toggle; null leaves it). */
  const setToggles = async (want) => {
    for (let i = 0; i < TOGGLES.length; i++) {
      if (want[i] == null) continue;
      await page.evaluate(
        (m, n, v) => {
          const l = [...document.querySelectorAll(`${m} label.checkbox`)].find((x) => (x.textContent || '').trim() === n);
          const box = l?.querySelector('input[type="checkbox"]');
          if (box && box.checked !== v) box.click();
        },
        MODAL,
        TOGGLES[i],
        want[i],
      );
      await sleep(80);
    }
  };
  const clickModalButton = (text) =>
    page.evaluate(
      (m, t) => {
        const b = [...document.querySelectorAll(`${m} button`)].find((x) => (x.textContent || '').trim() === t);
        b?.click();
        return !!b;
      },
      MODAL,
      text,
    );
  const waitModal = () => page.waitForFunction((m) => [...document.querySelectorAll(`${m} label.checkbox`)].some((x) => (x.textContent || '').trim() === 'Crosshair'), { timeout: 5000 }, MODAL);
  const waitClosed = () => page.waitForFunction((m) => !document.querySelector(m), { timeout: 3000 }, MODAL).catch(() => {});

  if (p.id === 'dashboard') {
    // The first Camera card on any dashboard tab (an earlier visit may have left another tab open).
    const findCamera = () =>
      page.evaluate(() => {
        const btn = [...document.querySelectorAll('main.page .wf .wf-btn-settings')].find(
          (b) => b.getBoundingClientRect().width > 0 && !!b.closest('.wf')?.querySelector('.sp-cam-frame'),
        );
        return btn?.closest('[data-widget-id]')?.getAttribute('data-widget-id') || null;
      });
    let id = null;
    const ok = await step(combo, p, 'Camera card: find it', async () => {
      await closeDialogs(page);
      id = await findCamera();
      const tabs = await page.evaluate(() => [...document.querySelectorAll('main.page [role="tab"]')].map((t) => (t.textContent || '').replace(/\s+/g, ' ').trim()));
      for (let i = 0; !id && i < tabs.length; i++) {
        await page.evaluate((k) => document.querySelectorAll('main.page [role="tab"]')[k]?.click(), i);
        await settle(page, 300);
        id = await findCamera();
      }
      if (!id) throw new Error('No dashboard tab has a Camera card');
    });
    if (!ok || !id) return;
    const card = `[data-widget-id="${id}"]`;
    const openSettings = async () => {
      await page.evaluate((c) => document.querySelector(`${c} .wf-btn-settings`)?.click(), card);
      await waitModal();
    };
    let before = null;
    const shown = await step(combo, p, 'Camera settings: every overlay on', async () => {
      await openSettings();
      before = await readToggles();
      if (before.some((v) => v == null)) throw new Error(`The Camera settings lack an overlay toggle: ${TOGGLES.filter((_, i) => before[i] == null).join(', ')}`);
      await setToggles(TOGGLES.map(() => true));
      await settle(page, 300);
      await captureHere(page, combo, p, 'Camera settings: every overlay on');
      if (!(await clickModalButton('Save'))) throw new Error('The widget settings dialog has no Save button');
      await waitClosed();
    });
    if (shown) {
      await step(combo, p, 'Camera: every overlay on', async () => {
        await scrollToEl(page, card);
        await settle(page, 600);
        await captureHere(page, combo, p, 'Camera: every overlay on');
      });
    }
    if (before) {
      await step(combo, p, 'Camera settings: overlays put back', async () => {
        await closeDialogs(page);
        await openSettings();
        await setToggles(before);
        if (!(await clickModalButton('Save'))) await page.keyboard.press('Escape');
        await waitClosed();
      });
    }
    await closeDialogs(page);
    return;
  }

  // Shooter & Vision
  const KEY = 'kinetic.shooter.camera';
  const OPEN = 'main.page button[aria-label="Camera settings"]';
  const saved = await page.evaluate((k) => localStorage.getItem(k), KEY).catch(() => null);
  let seededOk = false;
  try {
    seededOk = await step(combo, p, 'Camera: region of interest (seeded)', async () => {
      await closeDialogs(page);
      await page.evaluate((k) => {
        let v = {};
        try {
          v = JSON.parse(localStorage.getItem(k) || '{}') || {};
        } catch {
          v = {};
        }
        localStorage.setItem(k, JSON.stringify({ ...v, showRoi: true }));
      }, KEY);
      await reload(page, combo, p, 'Camera: region of interest (seeded)');
      await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
      await page.evaluate(CHECKS);
      await ensureConnection(page, combo);
      await goPage(page, p);
      await page.waitForSelector(OPEN, { timeout: 10000 }).catch(() => {
        throw new Error('The Shooter & Vision page shows no camera panel (no "Camera settings" button)');
      });
      await page.evaluate(() => document.querySelector('main.page .sp-ll-cam')?.scrollIntoView({ block: 'start' }));
      await settle(page, 600);
      await captureHere(page, combo, p, 'Camera: region of interest (seeded)');
    });
    if (!seededOk) return;
    let before = null;
    await step(combo, p, 'Camera settings: every overlay on', async () => {
      await page.click(OPEN);
      await waitModal();
      before = await readToggles();
      if (before.some((v) => v == null)) throw new Error(`The Camera settings lack an overlay toggle: ${TOGGLES.filter((_, i) => before[i] == null).join(', ')}`);
      await setToggles(TOGGLES.map(() => true));
      await settle(page, 300);
      await captureHere(page, combo, p, 'Camera settings: every overlay on');
      await closeDialogs(page);
      await waitClosed();
      await page.evaluate(() => document.querySelector('main.page .sp-ll-cam')?.scrollIntoView({ block: 'start' }));
      await settle(page, 600);
      await captureHere(page, combo, p, 'Camera: every overlay on');
    });
    if (before) {
      // The region of interest goes back to what was saved before the seed (default off).
      let roi = false;
      try {
        roi = JSON.parse(saved || '{}')?.showRoi === true;
      } catch {
        roi = false;
      }
      await step(combo, p, 'Camera settings: overlays put back', async () => {
        await closeDialogs(page);
        await page.click(OPEN);
        await waitModal();
        await setToggles([before[0], before[1], before[2], roi]);
        await closeDialogs(page);
        await waitClosed();
      });
    }
  } finally {
    await page
      .evaluate(
        (k, v) => {
          if (v == null) localStorage.removeItem(k);
          else localStorage.setItem(k, v);
        },
        KEY,
        saved,
      )
      .catch(() => {});
    await closeDialogs(page);
  }
}
