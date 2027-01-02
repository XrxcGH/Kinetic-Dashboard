import { log } from '../run.mjs';

/**
 * The Vision page's tool visits: each tool appends one
 * entry { id, state, run(page, combo, p, kit) }, run by visitVision in the connected, idle combos after the Limelight
 * card, one audit step each (`state` names it).  `kit` holds the helpers a visit needs: { settle, captureHere,
 * closeDialogs, scrollToEl, goPage, sleep }.
 */
export const VISION_TOOL_VISITS = [];

// The tag map and accuracy test visits
VISION_TOOL_VISITS.push(
  { id: 'tagMap', state: 'Tool: Tag map', run: visitVisionTagMapTool },
  { id: 'accuracyTest', state: 'Tool: Accuracy test (made-up results)', run: visitVisionAccuracyTool },
);

/** Clicks the Vision page Tools card button named `label`; throws when the card or the button is missing. */
async function openVisionTool(page, label, kit) {
  const found = await page
    .waitForFunction((l) => [...document.querySelectorAll('main.page section[aria-label="Tools"] .vp-tool button')].some((b) => (b.textContent || '').trim() === l), { timeout: 30000 }, label)
    .then(() => true)
    .catch(() => false);
  if (!found) throw new Error(`The Vision page Tools card has no "${label}" button`);
  await kit.scrollToEl(page, 'main.page section[aria-label="Tools"]');
  await page.evaluate((l) => [...document.querySelectorAll('main.page section[aria-label="Tools"] .vp-tool button')].find((b) => (b.textContent || '').trim() === l)?.click(), label);
  await page.waitForFunction((l) => [...document.querySelectorAll('.modal[aria-modal="true"]')].some((m) => (m.querySelector('.modal-head h2')?.textContent || '').trim() === l), { timeout: 5000 }, label).catch(() => {
    throw new Error(`"${label}" on the Tools card did not open its dialog`);
  });
}

/** Closes the open dialog with its Done button (Escape when there is none) and waits for it to go. */
async function closeVisionTool(page) {
  const done = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.modal[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Done');
    b?.click();
    return !!b;
  });
  if (!done) await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal[aria-modal="true"]'), { timeout: 3000 });
}

/** The tag map: opened from the Tools card, captured, and closed.  Nothing is saved. */
async function visitVisionTagMapTool(page, combo, p, kit) {
  await openVisionTool(page, 'Tag map', kit);
  await page.waitForFunction(() => !!document.querySelector('.modal[aria-modal="true"] canvas[role="img"]'), { timeout: 5000 }).catch(() => {
    throw new Error('The tag map did not draw its field');
  });
  await kit.settle(page, 400);
  const seen = await page.evaluate(() => document.querySelector('.modal[aria-modal="true"] canvas[role="img"]')?.getAttribute('aria-label')?.slice(0, 120) || '');
  log(`Vision: Tag map in ${combo.label}: ${seen}`);
  await kit.captureHere(page, combo, p, 'Tool: Tag map');
  await closeVisionTool(page);
}

/**
 * The accuracy test: opened from the Tools card, then filled with made-up frames by accuracyAuditSeed.dev.ts
 * (window.__kineticAccuracyTestSeed, dev builds while the audit runs) so the results table and the suggestion are laid
 * out; captured and closed.  It never presses Ready, never exports a file, and never moves the simulated robot.
 */
async function visitVisionAccuracyTool(page, combo, p, kit) {
  const state = 'Tool: Accuracy test (made-up results)';
  await openVisionTool(page, 'Accuracy test', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticAccuracyTestSeed === 'function' ? window.__kineticAccuracyTestSeed() : null));
  if (!seeded) throw new Error('window.__kineticAccuracyTestSeed is missing (a production build?): the accuracy test results were not laid out');
  await page.waitForFunction(() => document.querySelectorAll('.modal[aria-modal="true"] [data-vp="accuracy-results"] tbody tr').length > 0, { timeout: 5000 }).catch(() => {
    throw new Error('The accuracy test did not show a results table from the made-up frames');
  });
  await kit.settle(page, 400);
  const seen = await page.evaluate(() => {
    const m = document.querySelector('.modal[aria-modal="true"]');
    return {
      rows: m.querySelectorAll('[data-vp="accuracy-results"] tbody tr').length,
      states: [...m.querySelectorAll('.vp-acc-state .badge')].map((b) => (b.textContent || '').trim()).join('; '),
      code: m.querySelector('.vp-acc-code code')?.textContent || 'no suggestion',
    };
  });
  log(`Vision: Accuracy test in ${combo.label}: ${seen.rows} result rows; ${seen.states}; ${seen.code}`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}

// The frame library visit
VISION_TOOL_VISITS.push({ id: 'frameLibrary', state: 'Tool: Frame library (made-up frames)', run: visitVisionFrameLibraryTool });

/**
 * The frame library: opened from the Tools card, then filled with made-up frames of every source by
 * FrameLibrary.tsx's seed (window.__kineticFrameLibrarySeed, dev builds while the audit runs) so the index, the picture,
 * and the telemetry are laid out; captured and closed.  It never takes a camera picture or a Limelight snapshot, never
 * reads a recording, and never exports a file.
 */
async function visitVisionFrameLibraryTool(page, combo, p, kit) {
  const state = 'Tool: Frame library (made-up frames)';
  await openVisionTool(page, 'Frame library', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticFrameLibrarySeed === 'function' ? window.__kineticFrameLibrarySeed() : null));
  if (!seeded) throw new Error('window.__kineticFrameLibrarySeed is missing (a production build?): the frame library was not laid out');
  await page
    .waitForFunction(
      () =>
        document.querySelectorAll('.modal[aria-modal="true"] [data-vp="frame-index"] .vp-fl-item').length >= 6 &&
        !!document.querySelector('.modal[aria-modal="true"] [data-vp="frame-detail"] .vp-fl-picture img'),
      { timeout: 5000 },
    )
    .catch(() => {
      throw new Error('The frame library did not list the made-up frames with a picture');
    });
  await kit.settle(page, 400);
  const seen = await page.evaluate(() => {
    const m = document.querySelector('.modal[aria-modal="true"]');
    return {
      items: m.querySelectorAll('[data-vp="frame-index"] .vp-fl-item').length,
      kinds: [...new Set([...m.querySelectorAll('.vp-fl-item-kind')].map((k) => (k.textContent || '').trim()))].join(', '),
      values: m.querySelectorAll('[data-vp="frame-detail"] .vp-fl-values .vp-fl-value').length,
    };
  });
  log(`Vision: Frame library in ${combo.label}: ${seen.items} frames (${seen.kinds}); ${seen.values} telemetry values shown`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}

// The color tuner visit
VISION_TOOL_VISITS.push({ id: 'colorTuner', state: 'Tool: Color tuner (made-up frame, red in two ranges)', run: visitVisionColorTunerTool });

/**
 * The color tuner: opened from the Tools card, then filled by ColorTuner.tsx's seed
 * (window.__kineticColorTunerSeed, dev builds while the audit runs) with a made-up picture, made-up tunables, and picks
 * on its red piece, so the picture with its region, the mask preview, and red's two ranges are laid out; captured.  Then
 * Send to robot (the seeded dialog writes its made-up tunables only, and the visit presses it only while the dialog
 * says so) and the YCrCb color space (one range), captured again, and closed.  Nothing is sent to a robot.
 */
async function visitVisionColorTunerTool(page, combo, p, kit) {
  const state = 'Tool: Color tuner (made-up frame, red in two ranges)';
  await openVisionTool(page, 'Color tuner', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticColorTunerSeed === 'function' ? window.__kineticColorTunerSeed() : null));
  if (!seeded) throw new Error('window.__kineticColorTunerSeed is missing (a production build?): the color tuner was not laid out');
  const M = '.modal[aria-modal="true"] [data-vp="color-tuner"]';
  await page
    .waitForFunction(
      (m) =>
        !!document.querySelector(`${m} canvas[role="application"]`) &&
        !!document.querySelector(`${m} canvas[role="img"]`) &&
        document.querySelectorAll(`${m} [data-vp="color-range"]`).length === 2 &&
        /Made-up picture and tunables/.test(document.querySelector(m)?.textContent || ''),
      { timeout: 5000 },
      M,
    )
    .catch(() => {
      throw new Error('The color tuner did not show the made-up picture, its mask, and two red ranges');
    });
  await kit.settle(page, 400);
  const seen = () =>
    page.evaluate((m) => {
      const el = document.querySelector(m);
      const text = (s) => (el.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
      return { ranges: el.querySelectorAll('[data-vp="color-range"]').length, picks: text('[data-vp="color-picks"]'), pass: text('[data-vp="color-pass"]'), roi: text('[data-vp="color-roi"]'), approx: text('[data-vp="color-approx"]') };
    }, M);
  const a = await seen();
  log(`Vision: Color tuner in ${combo.label}: ${a.ranges} ranges; ${a.picks}; ${a.pass} region ${a.roi}; "${a.approx}"`);
  await kit.captureHere(page, combo, p, state);
  // Send to robot, only while the dialog shows its made-up tunables (the seeded dialog never calls the robot)
  const sent = await page.evaluate((m) => {
    const el = document.querySelector(m);
    if (!/Made-up picture and tunables/.test(el?.textContent || '')) return false;
    const b = [...document.querySelectorAll('.modal[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Send to robot' && !x.disabled);
    b?.click();
    return !!b;
  }, M);
  if (!sent) throw new Error('The seeded color tuner has no enabled Send to robot button');
  await page.evaluate((m) => [...document.querySelectorAll(`${m} [role="radio"]`)].find((b) => (b.textContent || '').trim() === 'YCrCb')?.click(), M);
  await page
    .waitForFunction((m) => document.querySelectorAll(`${m} [data-vp="color-range"]`).length === 1 && /Sent /.test(document.querySelector(m)?.textContent || ''), { timeout: 5000 }, M)
    .catch(() => {
      throw new Error('The color tuner did not switch to YCrCb with one range, or did not say what it sent');
    });
  await kit.settle(page, 400);
  const b = await seen();
  log(`Vision: Color tuner (YCrCb) in ${combo.label}: ${b.ranges} range; ${b.pass}`);
  await kit.captureHere(page, combo, p, 'Tool: Color tuner (YCrCb, made-up frame, sent)');
  await closeVisionTool(page);
}

// The frame runs visit
VISION_TOOL_VISITS.push({ id: 'frameRuns', state: 'Tool: Frame runs (made-up frames)', run: visitVisionFrameRunsTool });

/**
 * Frame runs: opened from the Tools card, then filled by FrameRuns.tsx's seed (window.__kineticFrameRunsSeed,
 * dev builds while the audit runs) with three made-up frames, made-up tunables, and settings, so the frame with its
 * outlined blobs, the mask, the blob table (with an "n/a" aspect for a line one pixel high), the frame list, and the
 * settings are laid out; captured and closed.  It never reads a robot or a recording and never exports.
 */
async function visitVisionFrameRunsTool(page, combo, p, kit) {
  const state = 'Tool: Frame runs (made-up frames)';
  await openVisionTool(page, 'Frame runs', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticFrameRunsSeed === 'function' ? window.__kineticFrameRunsSeed() : null));
  if (!seeded) throw new Error('window.__kineticFrameRunsSeed is missing (a production build?): frame runs were not laid out');
  const M = '.modal[aria-modal="true"] [data-vp="frame-runs"]';
  await page
    .waitForFunction(
      (m) =>
        document.querySelectorAll(`${m} [data-vp="frame-run-list"] .vp-fl-item`).length === 3 &&
        document.querySelectorAll(`${m} [data-vp="blob-table"] tbody tr`).length > 0 &&
        document.querySelectorAll(`${m} canvas[role="img"]`).length === 2 &&
        !!document.querySelector(`${m} [data-vp="frame-run-progress"][data-done="true"]`),
      { timeout: 8000 },
      M,
    )
    .catch(() => {
      throw new Error('Frame runs did not show the made-up frames, their blob table, and both pictures');
    });
  await kit.settle(page, 400);
  const seen = await page.evaluate((m) => {
    const el = document.querySelector(m);
    const text = (s) => (el.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      rows: el.querySelectorAll('[data-vp="blob-table"] tbody tr').length,
      na: [...el.querySelectorAll('[data-vp="blob-table"] tbody td')].some((td) => (td.textContent || '').trim() === 'n/a'),
      count: text('[data-vp="frame-run-count"]'),
      pass: text('[data-vp="frame-run-pass"]'),
      tunables: text('[data-vp="frame-run-tunables"]'),
    };
  }, M);
  if (!seen.na) throw new Error('Frame runs did not show "n/a" for the aspect of the line one pixel high');
  log(`Vision: Frame runs in ${combo.label}: ${seen.rows} blob rows (${seen.count}); ${seen.pass} ${seen.tunables}`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}

// The calibration check visit
VISION_TOOL_VISITS.push({ id: 'calibrationCheck', state: 'Tool: Calibration check (made-up file)', run: visitVisionCalibrationCheckTool });

/**
 * Calibration check: opened from the Tools card, then filled by CalibrationCheck.tsx's seed
 * (window.__kineticCalibrationCheckSeed, dev builds while the audit runs) with a made-up SDK file of two entries, a typed
 * reprojection error, and a datasheet field of view, so the file text, the entry picker, the six checks (warnings among
 * them, each with its words), the values, and the SDK entry are laid out; captured and closed.  It never opens or saves
 * a file and never reads a robot.
 */
async function visitVisionCalibrationCheckTool(page, combo, p, kit) {
  const state = 'Tool: Calibration check (made-up file)';
  await openVisionTool(page, 'Calibration check', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticCalibrationCheckSeed === 'function' ? window.__kineticCalibrationCheckSeed() : null));
  if (!seeded) throw new Error('window.__kineticCalibrationCheckSeed is missing (a production build?): the calibration check was not laid out');
  const M = '.modal[aria-modal="true"] [data-vp="calibration-check"]';
  await page
    .waitForFunction(
      (m) =>
        document.querySelectorAll(`${m} [data-vp="calibration-checks"] .vp-cc-check`).length === 6 &&
        !!document.querySelector(`${m} [data-vp="calibration-entry"]`),
      { timeout: 8000 },
      M,
    )
    .catch(() => {
      throw new Error('The calibration check did not show the made-up file’s six checks and its SDK entry');
    });
  await kit.settle(page, 300);
  const seen = await page.evaluate((m) => {
    const el = document.querySelector(m);
    return {
      worst: el.querySelector('[data-vp="calibration-checks"]')?.getAttribute('data-worst') || '',
      warns: el.querySelectorAll('.vp-cc-check[data-status="warn"]').length,
      words: [...el.querySelectorAll('.vp-cc-check .badge')].every((b) => (b.textContent || '').trim().length > 0),
      entries: el.querySelectorAll('select option').length,
      verdict: (el.querySelector('[data-vp="calibration-verdict"]')?.textContent || '').trim(),
    };
  }, M);
  if (seen.worst !== 'warn' || !seen.warns) throw new Error(`The made-up calibration should warn, but its worst check is "${seen.worst}"`);
  if (!seen.words) throw new Error('A calibration check status has no words (color alone)');
  if (seen.entries !== 2) throw new Error(`The entry picker should list the made-up file’s 2 entries, not ${seen.entries}`);
  log(`Vision: Calibration check in ${combo.label}: ${seen.warns} warnings; ${seen.verdict}`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}
