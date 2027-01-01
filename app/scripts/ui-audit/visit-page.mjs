// One combo: its pages in order, and which visits (visits/) each page gets.
import { SETTLE_MS } from './options.mjs';
import { errors } from './run.mjs';
import { sleep, withTimeout } from './util.mjs';
import { opModeLock } from './opmode-lock.mjs';
import { comboPages } from './combos.mjs';
import { CHECKS, ensureConnection, openCombo } from './browser.mjs';
import { capture, closeDialogs, dismissToasts, goPage, settle, step } from './screen.mjs';
import { visitMenus, visitPopups, visitTabs, visitViewSwitches } from './visits/any-page.mjs';
import { visitDashboard, visitSidePanel, visitTextInput, visitTunerOverlay, visitWheelVectors } from './visits/dashboard.mjs';
import { visitCompetitionCard, visitWindowCard } from './visits/settings.mjs';
import { visitAutoBuilder, visitAutoEstimate } from './visits/autobuilder.mjs';
import { visitAutoBuilderAlliance } from './visits/autobuilder-alliance.mjs';
import { visitAutoBuilderOptimize } from './visits/autobuilder-optimize.mjs';
import { visitAutoBuilderChoreo, visitAutoBuilderImport, visitAutoBuilderPathPlannerExport } from './visits/autobuilder-files.mjs';
import { visitAutosExport, visitFieldExport } from './visits/png-export.mjs';
import { visitControllers } from './visits/controllers.mjs';
import { visitDriveBridge, visitDriveImport, visitDriveResults, visitDriveTuning } from './visits/drive-tuning.mjs';
import { visitHubGuard, visitMechanisms, visitMechanismsWrist, visitPathCForms } from './visits/mechanisms.mjs';
import { visitCharacterize, visitFlywheelId, visitFlywheelTools } from './visits/mechanism-tests.mjs';
import { visitMechanismView } from './visits/mechanism-view.mjs';
import { visitShotTable } from './visits/shot-table.mjs';
import { visitPractice } from './visits/practice.mjs';
import { visitCodeDeploy, visitNewProject } from './visits/code.mjs';
import { visitEditor } from './visits/editor.mjs';
import { visitHardware } from './visits/hardware.mjs';
import { visitHardwareQuickWins } from './visits/device-tester-tools.mjs';
import { visitRobotCheck } from './visits/robot-check.mjs';
import { visitFusionReplay, visitModelCheck, visitRecordingEvents, visitRecordingMarks, visitRecordingStatistics, visitStepAnalysis } from './visits/logs.mjs';
import { visitWpilog } from './visits/wpilog.mjs';
import { visitVision, visitVisionCards } from './visits/vision.mjs';
import { visitCameraOverlays } from './visits/camera-overlays.mjs';
import { visitTestDayGone, visitTestDaySuggestions } from './visits/test-day.mjs';
import { visitOpModeButtons } from './visits/opmode-buttons.mjs';
import { FIELD3D_PLAIN, visitField3d } from './visits/field3d.mjs';

export async function auditCombo(browser, combo, allPages) {
  const pages = comboPages(combo, allPages);
  if (!pages.length) return;
  let ctxPage;
  let opened = null;
  // A connected, idle combo sees the simulator's OpMode: each page visit holds the OpMode lock's shared hold, and after
  // another combo's OpMode run (a new generation) the app is reloaded first (see createOpModeLock).  The generation is
  // read before the app opens: an OpMode run that ends while it loads and connects (outside the lock) counts too.
  const live = combo.conn === 'connected' && !combo.run;
  const holder = { generation: opModeLock.generation, pages: 0 };
  try {
    ctxPage = await withTimeout(
      openCombo(browser, combo, pages, (c) => (opened = c)),
      60000,
      `open ${combo.label}`,
    );
  } catch (e) {
    errors.push({ combo: combo.label, where: 'start', message: String(e?.message || e).slice(0, 300) });
    // a combo that failed or timed out while opening leaves no app behind (it would load and connect later, slowing
    // every other combo down)
    await opened?.close().catch(() => {});
    return;
  }
  const { context, page } = ctxPage;
  try {
    for (const p of pages) {
      if (live) await opModeLock.shared(holder, () => visitPage(page, combo, p, holder));
      else await visitPage(page, combo, p, null);
    }
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * Reloads the app on the combo's URL (the injected checks and the robot state come back too).  The toasts of the new
 * connection (the simulator's hub warnings, one per warning and connection) were already checked on the combo's first
 * page: they are closed as they come, until none came for a second (at most 5 seconds), so they do not shorten the
 * page area of whichever page is next.  Before the first page (firstPage) they are left open, to be checked there.
 */
async function reloadApp(page, combo, { firstPage = false } = {}) {
  await page.goto(combo.url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
  await page.evaluate(CHECKS);
  await ensureConnection(page, combo);
  if (firstPage) return;
  for (let quiet = 0, t = Date.now(); quiet < 2 && Date.now() - t < 5000; ) {
    await sleep(500);
    quiet = (await dismissToasts(page)) ? 0 : quiet + 1;
  }
}

/** Pages whose visit function goes through their tabs and panels itself, so the generic tab and view-switch visits skip them. */
const OWN_TABS = new Set(['code', 'editor']);

/** One page of a combo: the page, then its extras.  `holder` (connected, idle combos) is its OpMode lock holder. */
async function visitPage(page, combo, p, holder) {
  if (holder && holder.generation !== opModeLock.generation) {
    // Another combo ran an OpMode since this app last loaded: start from a fresh app, as the first page did.
    holder.generation = opModeLock.generation;
    await reloadApp(page, combo, { firstPage: !holder.pages }).catch((e) => errors.push({ combo: combo.label, where: `${p.label} › reload after an OpMode run`, message: String(e?.message || e).slice(0, 300) }));
  }
  if (holder) holder.pages++;
  const ok = await step(combo, p, '', async () => {
    await closeDialogs(page);
    await goPage(page, p);
    await settle(page, combo.run ? SETTLE_MS + 300 : SETTLE_MS);
    await capture(page, combo, p, '', { shotAlways: true });
    // Toasts are audited where they first appear; the page under them is audited again once they are closed
    // (otherwise the first page's content under a toast is only seen in the deep combos).
    if (await dismissToasts(page)) {
      await settle(page, 250);
      await capture(page, combo, p, 'Toasts closed');
    }
  });
  if (!ok) {
    // recover: reload the app on this page
    await page.goto(combo.url, { waitUntil: 'load' }).catch(() => {});
    await page.evaluate(CHECKS).catch(() => {});
    await ensureConnection(page, combo).catch(() => {});
    return;
  }
  if (combo.plain) {
    if (p.id === 'field3d') await visitField3d(page, combo, p, FIELD3D_PLAIN);
    return;
  }
  if (p.id === 'autobuilder') await visitAutoBuilder(page, combo, p);
  if (p.id === 'autobuilder' && combo.deep) await visitAutoEstimate(page, combo, p);
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderOptimize(page, combo, p);
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderImport(page, combo, p);
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderChoreo(page, combo, p);
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderPathPlannerExport(page, combo, p);
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderAlliance(page, combo, p);
  if (p.id === 'controllers') await visitControllers(page, combo, p);
  if (p.id === 'drivetuning') await visitDriveTuning(page, combo, p);
  if (p.id === 'drivetuning') await visitDriveBridge(page, combo, p);
  if (p.id === 'drivetuning') await visitDriveImport(page, combo, p);
  if (p.id === 'drivetuning') await visitDriveResults(page, combo, p);
  if (p.id === 'mechanisms') await visitMechanisms(page, combo, p);
  if (p.id === 'mechanisms') await visitCharacterize(page, combo, p);
  if (p.id === 'mechanisms') await visitFlywheelId(page, combo, p);
  if (p.id === 'mechanisms') await visitFlywheelTools(page, combo, p);
  if (p.id === 'mechanisms') await visitHubGuard(page, combo, p);
  if (p.id === 'mechanisms') await visitPathCForms(page, combo, p);
  if (p.id === 'mechanisms') await visitMechanismsWrist(page, combo, p);
  if (p.id === 'shooter' || p.id === 'dashboard') await visitShotTable(page, combo, p);
  if (p.id === 'practice') await visitPractice(page, combo, p);
  if (p.id === 'code') await visitCodeDeploy(page, combo, p);
  if (p.id === 'code') await visitNewProject(page, combo, p);
  if (p.id === 'editor') await visitEditor(page, combo, p);
  if (p.id === 'field3d') await visitField3d(page, combo, p);
  if (p.id === 'dashboard' && combo.sidePanel) await visitSidePanel(page, combo, p);
  if (combo.shellMenus) await visitMenus(page, combo, p);
  if (combo.deep) {
    // Code & Deploy and the Code Editor visit their own tabs and panels (above, in every combo).
    if (!OWN_TABS.has(p.id)) {
      await visitTabs(page, combo, p);
      await visitViewSwitches(page, combo, p);
    }
    await visitPopups(page, combo, p);
    if (p.id !== 'testday') await visitOpModeButtons(page, combo, p); // Test Day: with its checklist open, below
    if (p.id === 'dashboard') await visitDashboard(page, combo, p);
    if (p.id === 'dashboard') await visitFieldExport(page, combo, p);
    if (p.id === 'autos') await visitAutosExport(page, combo, p);
    if (p.id === 'settings') await visitWindowCard(page, combo, p);
    if (p.id === 'hardware') await visitHardware(page, combo, p);
    if (p.id === 'hardware') await visitHardwareQuickWins(page, combo, p);
    if (p.id === 'hardware') await visitRobotCheck(page, combo, p);
    if (p.id === 'logs') await visitRecordingEvents(page, combo, p);
    if (p.id === 'logs') await visitRecordingMarks(page, combo, p);
    if (p.id === 'logs') await visitModelCheck(page, combo, p);
    if (p.id === 'logs') await visitStepAnalysis(page, combo, p);
    if (p.id === 'logs') await visitFusionReplay(page, combo, p);
    if (p.id === 'logs') await visitRecordingStatistics(page, combo, p);
    if (p.id === 'dashboard') await visitTunerOverlay(page, combo, p);
    if (p.id === 'dashboard') await visitWheelVectors(page, combo, p); // reloads with its tab, before the Text input visit
    if (p.id === 'logs') await visitWpilog(page, combo, p);
    // last on the Dashboard: it reloads the app with the extra tab
    if (p.id === 'dashboard' && combo.textInput) await visitTextInput(page, combo, p);
    if (p.id === 'dashboard' || p.id === 'mechanisms') await visitMechanismView(page, combo, p);
    await closeDialogs(page);
  }
  if (p.id === 'settings' && combo.conn === 'competition') await visitCompetitionCard(page, combo, p);
  // the Vision page; the competition combos do not list it, so they check its "proxy is off" line after Settings
  if (p.id === 'vision' || (p.id === 'settings' && combo.conn === 'competition')) await visitVision(page, combo, p);
  if (p.id === 'vision') await visitVisionCards(page, combo, p);
  if (combo.deep && (p.id === 'dashboard' || p.id === 'shooter')) await visitCameraOverlays(page, combo, p);
  if (p.id === 'testday') await visitTestDaySuggestions(page, combo, p);
  if (p.id === 'testday') await visitTestDayGone(page, combo, p);
}
