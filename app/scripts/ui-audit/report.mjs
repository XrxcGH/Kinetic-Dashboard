// Groups the findings of all screens and writes report.md and report.json.
import fs from 'node:fs';
import path from 'node:path';
import { BASE, MATRIX, QUICK, SIM, SWEEP } from './options.mjs';
import { errors, OUT, results, RUN_ID, T0 } from './run.mjs';
import { DESKTOP_QUERY } from './combos.mjs';

const CHECK_INFO = {
  'clip-text': 'Clipped or truncated text',
  'clip-text-allowed': 'Allowed truncation without a tooltip',
  'clip-element': 'Element cut by its container',
  'page-hscroll': 'Sideways page scroll',
  hscroll: 'Box scrolls sideways',
  'viewport-overflow': 'Runs past the window edge',
  'card-overflow': 'Sticks out of its card/panel',
  'text-overlap': 'Overlapping text',
  'toast-covers': 'Toast covers a card, panel, or canvas',
  'toast-lane-tall': 'Toast lane taller than the page area',
  'padding-asym': 'Uneven left/right padding',
  'padding-asym-v': 'Uneven top/bottom padding',
  'padding-small': 'Padding under 8 px',
  'gap-uneven': 'Uneven vertical gaps',
  'icon-misalign': 'Icon and text not centered',
  'chip-overlap': 'Badges, chips, or buttons run into each other',
  'align-inconsistent': 'Row not aligned with its siblings',
  'canvas-label-hidden': 'Canvas label hidden under a box',
  'font-small': 'Text under 11 px',
  'target-small': 'Click target under 24x24',
  contrast: 'Low text contrast',
  'canvas-label-overlap': 'Canvas labels collide',
  'canvas-label-crowded': 'Canvas labels nearly touch (under 3 px)',
  'canvas-label-on-mark': 'Canvas label on a dot/badge',
  'canvas-label-on-line': 'Canvas label crossed by a line',
  'canvas-label-outside': 'Canvas label cut at the canvas edge',
  'canvas-label-small': 'Canvas label under 10 px',
  'focus-ring': 'Drawn focus ring missing or under 3:1',
  'titlebar-drag': 'Title bar control is not no-drag',
  'titlebar-drag-outside': 'Element over the title bar is not no-drag',
  'titlebar-clip': 'Title bar content cut or outside the bar',
  'titlebar-overlap': 'Title bar center runs into a cluster or the reserve',
  'titlebar-height': 'Title bar height is not --titlebar-h (or under 40)',
  'tabstrip-tool-clip': 'Tab-strip tool cut',
  'tabstrip-tool-contrast': 'Tab-strip tool under 4.5:1 text or 3:1 non-text',
  'statusbar-fault-fit': 'Status bar fault chip cut, or the bar overflows',
  'opmode-buttons-move': 'INIT, START, or STOP moves with the OpMode state',
  'opmode-stop-hidden': 'STOP, or the message that it did not work, is not whole in view',
  'connbar-cut': 'Connection bar button cut or covered',
};
const SEV_NAME = { 3: 'high', 2: 'medium', 1: 'low' };
/** Findings in the app frame (menu, connection bar, status bar) are listed once, under this pseudo page. */
const SHELL = { id: '_shell', label: 'App frame (menu, connection bar, status bar)' };

export function aggregate() {
  const map = new Map();
  for (const r of results) {
    for (const f of r.findings) {
      // one finding per element and text on a page, across sizes, themes, and the page's tabs and dialogs; live
      // numbers (latency, battery, timestamps) do not make a new finding
      const pageId = f.shell ? SHELL.id : r.page;
      // Canvas labels are mostly fixed names ("UP 42-45" and "UP 34-37" are different labels): only decimals there.
      const norm = f.check.startsWith('canvas') ? f.text.replace(/\d+[.:]\d+/g, '#') : f.text.replace(/\d+(?:[.:]\d+)*/g, '#');
      const key = [f.check, pageId, f.sel, norm.slice(0, 60)].join('|');
      let g = map.get(key);
      if (!g) {
        g = { key, check: f.check, sev: f.sev, page: pageId, pageLabel: f.shell ? SHELL.label : r.pageLabel, state: r.state, sel: f.sel, ctx: f.ctx, text: f.text, detail: f.detail, data: f.data, rect: f.rect, where: [], states: new Set(), shot: f.shot || r.shotFlagged, details: new Set() };
        map.set(key, g);
      }
      g.where.push(r.combo);
      g.states.add(f.shell ? `${r.pageLabel}${r.state ? ' › ' + r.state : ''}` : r.state || '(page)');
      g.details.add(f.detail);
    }
  }
  const groups = [...map.values()].map((g) => ({ ...g, where: [...new Set(g.where)], states: [...g.states], details: [...g.details] }));
  // contrast below 3:1 is worse than a near miss
  for (const g of groups) if (g.check === 'contrast' && g.data?.ratio < 3) g.sev = 3;
  groups.sort((a, b) => b.sev - a.sev || b.where.length - a.where.length || a.check.localeCompare(b.check));
  return groups;
}

export function writeReport(meta, groups, pagesIn) {
  const pages = [SHELL, ...pagesIn];
  const rel = (p) => (p ? path.relative(OUT, p).split(path.sep).join('/') : '');
  const md = [];
  const totals = {};
  for (const g of groups) totals[g.check] = (totals[g.check] || 0) + 1;
  md.push(`# Kinetic UI audit ${RUN_ID}`, '');
  md.push(`- Mode: **${QUICK ? 'quick' : 'full'}${MATRIX ? ' + matrix' : SWEEP ? ' + theme sweep' : ''}**, ${meta.combos.length} combos, ${results.length} screens checked, ${((Date.now() - T0) / 60000).toFixed(1)} min`);
  md.push(`- App: ${BASE}  Simulator: ${SIM} (${meta.simOk ? 'reachable' : 'NOT reachable: connected passes ran disconnected'})`);
  md.push(`- Browser: ${meta.exe}`);
  if (meta.running.length) md.push(`- OpMode passes: ${meta.running.join('; ')}`);
  for (const n of meta.notes) md.push(`- Note: ${n}`);
  md.push(`- Pages: ${pages.map((p) => p.label).join(', ')}`);
  md.push('', '## Totals (unique findings, deduplicated across sizes and themes)', '');
  md.push('| Check | Severity | Unique | ', '|---|---|---|');
  const sevOf = (k) => Math.max(...groups.filter((g) => g.check === k).map((g) => g.sev));
  for (const [k, n] of Object.entries(totals).sort((a, b) => sevOf(b[0]) - sevOf(a[0]) || b[1] - a[1])) md.push(`| ${CHECK_INFO[k] || k} (\`${k}\`) | ${SEV_NAME[sevOf(k)]} | ${n} |`);
  md.push('', '### Page × check', '');
  const checks = Object.keys(totals);
  md.push(`| Page | ${checks.map((c) => `\`${c}\``).join(' | ')} |`, `|---|${checks.map(() => '---').join('|')}|`);
  for (const p of pages) {
    const row = checks.map((c) => groups.filter((g) => g.page === p.id && g.check === c).length || '');
    md.push(`| ${p.label} | ${row.join(' | ')} |`);
  }
  if (errors.length) {
    md.push('', '## Errors while auditing', '');
    const seen = new Set();
    for (const e of errors) {
      const k = e.where + e.message;
      if (seen.has(k)) continue;
      seen.add(k);
      md.push(`- **${e.where}** (${e.combo}): ${e.message}`);
    }
  }
  md.push('', '## Combos', '');
  for (const c of meta.combos)
    md.push(`- \`${c.id}\`: ${c.label}${c.deep ? ' (tabs, panels, menus, and dialogs too)' : ''}${c.pages ? ` (pages: ${c.pages.join(', ')})` : ''}${c.query !== DESKTOP_QUERY ? ` (URL query: ${c.query || 'none'})` : ''}`);
  for (const p of pages) {
    const pg = groups.filter((g) => g.page === p.id);
    md.push('', `## ${p.label} (${pg.length})`, '');
    const shotsForPage = results.filter((r) => r.page === p.id && !r.state && r.shot).slice(0, 4);
    if (shotsForPage.length) md.push(`Screenshots: ${shotsForPage.map((r) => `[${r.comboId}](${rel(r.shot)})`).join(', ')}`, '');
    if (!pg.length) {
      md.push('No findings.');
      continue;
    }
    const byCheck = new Map();
    for (const g of pg) {
      if (!byCheck.has(g.check)) byCheck.set(g.check, []);
      byCheck.get(g.check).push(g);
    }
    for (const [check, list] of [...byCheck.entries()].sort((a, b) => b[1][0].sev - a[1][0].sev)) {
      md.push(`### ${CHECK_INFO[check] || check} (${list.length})`, '');
      list.slice(0, 60).forEach((g, i) => {
        const where = g.where.length === meta.combos.length ? 'every combo' : g.where.length > 6 ? `${g.where.length} of ${meta.combos.length} combos, e.g. ${g.where.slice(0, 4).join('; ')}` : g.where.join('; ');
        const sub = g.states.filter((x) => x !== '(page)');
        const states = sub.length ? `_(${g.states.includes('(page)') ? 'page; ' : ''}${sub.slice(0, 3).join('; ')}${sub.length > 3 ? `; +${sub.length - 3} more` : ''})_ ` : '';
        md.push(`${i + 1}. **[${SEV_NAME[g.sev]}]** ${g.text ? `"${g.text.replace(/\|/g, '\\|')}" ` : ''}${states}${g.ctx ? `in ${g.ctx} ` : ''}`);
        md.push(`   - ${g.details.slice(0, 2).join(' / ')}${g.details.length > 2 ? ` (+${g.details.length - 2} variants)` : ''}`);
        if (g.check === 'gap-uneven' && g.data?.children) md.push(`   - children: ${g.data.children.join(' · ')}`);
        md.push(`   - \`${g.sel}\``);
        md.push(`   - seen in: ${where}${g.shot ? ` · [flagged screenshot](${rel(g.shot)})` : ''}`);
      });
      if (list.length > 60) md.push(`- … and ${list.length - 60} more (see report.json)`);
      md.push('');
    }
  }
  fs.writeFileSync(path.join(OUT, 'report.md'), md.join('\n'));
  fs.writeFileSync(
    path.join(OUT, 'report.json'),
    JSON.stringify({ runId: RUN_ID, quick: QUICK, base: BASE, sim: SIM, ...meta, minutes: (Date.now() - T0) / 60000, totals, errors, findings: groups, screens: results.map((r) => ({ combo: r.combo, page: r.page, state: r.state, count: r.findings.length, shot: r.shot && rel(r.shot), shotFlagged: r.shotFlagged && rel(r.shotFlagged), stats: r.stats })) }, null, 1),
  );
}
