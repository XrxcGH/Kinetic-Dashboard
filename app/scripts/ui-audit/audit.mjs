// Kinetic UI audit: opens every page of the renderer (the Vite dev server) in headless Edge or Chrome, across window
// sizes, themes, UI scales, team colors, and robot states, and reports clipped text, overflow, overlapping text,
// uneven padding and gaps, small text and targets, low contrast, and colliding canvas labels.
//
//   npm run audit:ui -- [--base http://localhost:5180] [--sim ws://localhost:5810/ws] [--out DIR] [--quick]
//                       [--jobs 3] [--pages dashboard,autos] [--browser PATH] [--no-running] [--headful]
//                       [--matrix] [--sweep] [--app-settings '{"key":value}']
//                       [--states connected,disconnected,competition,teleop,auto] [--colored] [--list]
//                       [--sizes min,s,m,w,l,xl,xxl] [--part 1/4]
//                       [--self-test-lock]
//
// See scripts/ui-audit/README.md.  Writes <out>/<run-id>/report.md, report.json, and shots/.
import path from 'node:path';
import { BASE, COLORED, EXTRA_APP_SETTINGS, JOBS, LIST, ONLY_PAGES, ONLY_STATES, SELF_TEST_LOCK, SIM, SWEEP } from './options.mjs';
import { errors, log, OUT, results, runNotes } from './run.mjs';
import { pool, sleep } from './util.mjs';
import { activeName, simOp, simState, stopDemoGamepad } from './sim.mjs';
import { selfTestLock } from './opmode-lock.mjs';
import { APP_SETTINGS, comboPages, combos, COMPETITION_PAGES, DESKTOP_QUERY, listCombos, notChecked, ONLY_SIZES, presetList, SIZES, wantPages, wantState, whyNotChecked } from './combos.mjs';
import { launch } from './browser.mjs';
import { aggregate, writeReport } from './report.mjs';
import { auditCombo } from './visit-page.mjs';
import { HAS_NOGO_SETTING } from './visits/autobuilder.mjs';
import { HAS_AUTOS_EXPORT, HAS_FIELD_EXPORT } from './visits/png-export.mjs';

async function main() {
  if (LIST) return listCombos();
  if (SELF_TEST_LOCK) return selfTestLock();
  // the app must be up
  try {
    const r = await fetch(BASE);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    console.error(`[ui-audit] The app is not reachable at ${BASE} (${e.message}). Start it with "npx vite --port 5180 --strictPort" (or pass --base).`);
    process.exit(2);
  }
  const pages = wantPages();
  const notes = [];
  if (pages.some((p) => p.id === 'autobuilder') && !HAS_NOGO_SETTING)
    notes.push('The Auto Builder step skipped the "No-go areas on" screen of the Autos & Field page: its Field settings have no No-go areas check box yet.');
  if (pages.some((p) => p.id === 'autos') && !HAS_AUTOS_EXPORT) notes.push('The Autos & Field "Export PNG" dialog step was skipped: the page has no Export PNG button yet.');
  if (pages.some((p) => p.id === 'dashboard') && !HAS_FIELD_EXPORT) notes.push('The Dashboard Field widget "Tools → Export PNG" step was skipped: the widget has no Export PNG yet.');
  if (pages.some((p) => p.id === 'controllers')) notes.push('The Controllers "Scan TeleOp source" dialog step runs only in the desktop app with a project folder; a browser run skips it.');
  if (pages.some((p) => p.id === 'hardware'))
    notes.push(
      'The Hardware step "Hubs card: faults" needs the simulator started with --hubs 4 --faults all (skipped when no fault latches); its Device Tester steps run under the OpMode lock (no other page visit meanwhile; the other connected combos reload the app afterwards), idle combos only, and leave the tester stopped.',
    );

  const before = await simState();
  const simOk = !!before;
  if (!simOk) notes.push(`Simulator not reachable at ${SIM}: every pass that connects ran disconnected (the competition passes never connect) and the OpMode passes were skipped.`);
  const presets = SWEEP ? await presetList() : [];
  if (SWEEP && !presets.length) notes.push('The theme sweep found no presets in src/lib/themePresets.ts.');
  const list = combos(simOk, presets).filter((c) => comboPages(c, pages).length && wantState(c));
  if (ONLY_STATES.length) notes.push(`Only the robot states ${ONLY_STATES.join(', ')} (--states).`);
  if (COLORED) notes.push('Only the combos with theme colors (--colored).');
  if (ONLY_SIZES.length) notes.push(`Only the sizes ${ONLY_SIZES.map((s) => `${s} (${SIZES[s].join('x')})`).join(', ')} (--sizes).`);
  if (list.some((c) => c.conn === 'competition'))
    notes.push(`The competition combos seed competitionMode: true (no robot connection on purpose; the banner and "Off: competition mode" must show) on ${COMPETITION_PAGES.filter((id) => pages.some((p) => p.id === id)).join(', ')}.`);
  notes.push(`Seeded app settings: ${JSON.stringify({ ...APP_SETTINGS, ...EXTRA_APP_SETTINGS })} in every combo (the plain-browser run has no team number); every combo opens ${DESKTOP_QUERY} unless its line below names another URL query.`);
  log(`${list.length} combos × ${pages.length} pages, ${JOBS} at a time → ${OUT}`);

  const { browser, exe } = await launch();
  const running = [];
  let startedByUs = null;
  const cleanup = async () => {
    if (startedByUs) await simOp('stop', startedByUs).catch(() => {});
    startedByUs = null;
    await stopDemoGamepad();
    await browser.close().catch(() => {});
  };
  process.on('SIGINT', () => {
    cleanup().finally(() => process.exit(130));
  });
  try {
    const idle = list.filter((c) => !c.run);
    const already = activeName(before?.state);
    if (already) notes.push(`An OpMode was already active on the simulator (${already} ${before.state.state}); the "idle" passes saw it running.`);
    await pool(idle, JOBS, (c) => auditCombo(browser, c, pages));

    for (const kind of ['teleop', 'auto']) {
      const runs = list.filter((c) => c.run === kind);
      if (!runs.length) continue;
      const st = await simState();
      const ops = st?.opmodes || [];
      const pick =
        kind === 'teleop'
          ? ops.find((o) => o.name === 'Driver TeleOp') || ops.find((o) => o.flavor === 'TELEOP')
          : ops.find((o) => o.flavor === 'AUTONOMOUS');
      if (!pick) {
        notes.push(`No ${kind} OpMode on the simulator; skipped those passes.`);
        continue;
      }
      const cur = activeName(st?.state);
      if (cur && cur !== pick.name) {
        notes.push(`Skipped the ${kind} pass: another OpMode (${cur}) is active on the simulator and was left alone.`);
        continue;
      }
      if (!cur) {
        await simOp('init', pick.name);
        await sleep(600);
        await simOp('start', pick.name);
        startedByUs = pick.name;
        await sleep(800);
      }
      running.push(`${kind}: "${pick.name}"${cur ? ' (already running)' : ''}`);
      log(`OpMode ${pick.name} running`);
      await pool(runs, JOBS, (c) => auditCombo(browser, c, pages));
      if (startedByUs) {
        await simOp('stop', startedByUs);
        startedByUs = null;
        await sleep(500);
      }
    }
  } finally {
    await cleanup();
  }
  notes.push(...runNotes);
  const missed = notChecked({ list, results, allPages: pages, sizes: ONLY_SIZES, pages: ONLY_PAGES, filtered: ONLY_STATES.length > 0 || COLORED });
  const why = missed.map((m) => whyNotChecked(m, { list, allPages: pages, errors }));
  missed.forEach((m, i) => errors.push({ combo: '-', where: m, message: `No screen was checked, so this run says nothing about it: ${why[i]}` }));
  const groups = aggregate();
  writeReport({ combos: list.map((c) => ({ id: c.id, label: c.label, deep: c.deep, pages: c.pages, query: c.query, appSettings: c.appSettings })), simOk, exe, running, notes }, groups, pages);
  const bySev = [3, 2, 1].map((s) => groups.filter((g) => g.sev === s).length);
  log(`${groups.length} unique findings (high ${bySev[0]}, medium ${bySev[1]}, low ${bySev[2]}), ${errors.length} errors`);
  log(`report: ${path.join(OUT, 'report.md')}`);
  // a step that failed left its screen unchecked, so the run fails even without a finding
  for (const e of errors) console.error(`[ui-audit] failed: ${e.where} (${e.combo}): ${e.message}`);
  return errors.length ? 1 : 0;
}

// Puppeteer looks up a file picker's input on its own; when the page has already removed that input, the lookup rejects
// where no step can catch it. Record it and go on (the step waiting for the picker reports its own timeout). Any other
// unhandled rejection still ends the audit.
process.on('unhandledRejection', (e) => {
  const stack = String(e?.stack || e);
  if (!/No node with given id/.test(stack) || !/onFileChooser/.test(stack)) throw e;
  errors.push({ combo: '-', where: 'file picker', message: 'The file input was gone before Puppeteer could read it' });
});

main().then((code) => process.exit(code || 0), (e) => {
  console.error('[ui-audit] failed:', e);
  process.exit(1);
});
