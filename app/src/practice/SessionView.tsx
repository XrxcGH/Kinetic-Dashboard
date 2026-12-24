// The practice log on the Practice Match page: saving the match, its
// exports, the Test Day link, and the session view.  The record, its Markdown, CSV, and JSON, and the session numbers
// are pure (practice/record.ts); this file keeps the log and draws it.
//
//   Save        "Save to log" writes the match: the desktop app to userData/practice/<yyyy-mm-dd>/<id>.practice.json
//               (practice.* IPC), a plain browser to localStorage (the last 50).  Saving again replaces the same file.
//               "Save to project" writes the match's Markdown to <project>/docs/practice/<id>.md, only when asked.
//   Export      Markdown, CSV, or JSON of this match through saveTextFile (lib/files.ts); the session view exports the
//               day as Markdown or CSV.
//   Test Day    Opened from Test Day's Practice match button (navigate('practice', { testday })), the page passes
//               `onSaved`, which attaches the match summary to that checklist step (testday/session.ts appendCapture;
//               the page does it, because a feature module never imports a page).
//   Session     The chosen day's matches in a table, averages in the pack's tiebreak order, best and worst, and ranking
//               point hit rates.  Delete moves a match to the trash (desktop) after a confirmation.
//
// Nothing here talks to the robot, so it works the same in competition mode.
import { useEffect, useId, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { SeasonPack } from '@shared/season';
import type { PracticeFileInfo } from '@shared/ipc';
import { isElectron, ipcErrorText, native } from '../lib/ipc';
import { saveTextFile } from '../lib/files';
import { useProjectDir } from '../lib/appSettings';
import { plural } from '../lib/text';
import { notify, notifyError } from '../components/toast';
import { askConfirm } from '../components/Modal';
import { Icon } from '../components/icons';
import { useRecorder } from '../robot/recorder';
import { onPracticeClockEvent, usePracticeClock } from './clockStore';
import { usePracticeMatch } from './matchStore';
import { applyChange, emptyDoc, sheetIsEmpty, type MatchChange } from './match';
import { practiceMatchId } from './clock';
import {
  buildPracticeMatch,
  deleteLocalPractice,
  numText,
  parsePracticeMatch,
  practiceCsv,
  practiceDay,
  practiceJson,
  practiceMarkdown,
  practiceTime,
  rateText,
  readLocalPractice,
  rpMetWords,
  sessionMarkdown,
  sessionSummary,
  sortMatches,
  startFromId,
  writeLocalPractice,
  type PracticeMatch,
} from './record';

// ------------------------------------------------------------------------------------------------ the match's facts

/** What the clock knew about the running (or last) match: its start time, recording, and whether it was aborted. */
interface MatchMeta {
  matchId: string;
  startedAt: string;
  recording: string | null;
  aborted: boolean;
}

let meta: MatchMeta | null = null;

onPracticeClockEvent((ev) => {
  if (ev.type === 'start') {
    const ago = Math.max(0, (typeof performance !== 'undefined' ? performance.now() : ev.lt) - ev.lt);
    // matchStore's listener ran first and named the recording it opens (if any).
    meta = { matchId: ev.matchId, startedAt: new Date(Date.now() - ago).toISOString(), recording: usePracticeMatch.getState().recordingName, aborted: false };
  } else if (ev.type === 'end' && meta) {
    meta = { ...meta, aborted: ev.aborted };
  }
});

// ------------------------------------------------------------------------------------------------ store

/** A Test Day step that opened the page (Test Day's Practice match button). */
export interface TestDayLink {
  /** Test Day's session key (the checklist file, or its title). */
  file: string;
  itemId: string;
  /** The step's number or text, for the words on the page. */
  step: string;
}

interface PracticeLogStore {
  /** Days that have saved matches, newest first. */
  days: string[];
  /** Desktop: the files of every day. */
  files: PracticeFileInfo[];
  /** Matches read so far, by day. */
  byDay: Record<string, PracticeMatch[]>;
  day: string | null;
  loading: boolean;
  error: string | null;
  /** The match id a sheet filled in without a clock is saved under. */
  draftId: string | null;
  /** What was saved last (so the page can say "Saved" until something changes). */
  saved: { id: string; sheet: unknown; notes: string } | null;
  /** The UI audit's sample matches are showing (nothing is saved). */
  sample: boolean;
}

export const usePracticeLog = create<PracticeLogStore>(() => ({
  days: [],
  files: [],
  byDay: {},
  day: null,
  loading: false,
  error: null,
  draftId: null,
  saved: null,
  sample: false,
}));

// A sheet that is emptied (Clear, or undone to the start) begins a new match: the next save without a clock gets a new
// id instead of replacing the match saved under the old draft id.
usePracticeMatch.subscribe((s, prev) => {
  if (s.doc === prev.doc || !sheetIsEmpty(s.doc.sheet) || s.notes.trim()) return;
  if (usePracticeLog.getState().draftId) usePracticeLog.setState({ draftId: null });
});

function groupByDay(list: readonly PracticeMatch[]): Record<string, PracticeMatch[]> {
  const out: Record<string, PracticeMatch[]> = {};
  for (const m of list) (out[practiceDay(m.startedAt)] ??= []).push(m);
  for (const d of Object.keys(out)) out[d] = sortMatches(out[d]);
  return out;
}

/** Reads the list of saved matches again (desktop: the file list; browser: the stored log). */
export async function refreshPracticeLog(prefer?: string): Promise<void> {
  if (usePracticeLog.getState().sample) return;
  usePracticeLog.setState({ loading: true, error: null });
  try {
    if (isElectron) {
      const files = await native.practice.list();
      const days = [...new Set(files.map((f) => f.day))].sort().reverse();
      const cur = usePracticeLog.getState().day;
      const day = prefer && days.includes(prefer) ? prefer : cur && days.includes(cur) ? cur : (days[0] ?? null);
      usePracticeLog.setState({ files, days, day, byDay: {}, loading: false });
      if (day) await loadPracticeDay(day);
    } else {
      const byDay = groupByDay(readLocalPractice());
      const days = Object.keys(byDay).sort().reverse();
      const cur = usePracticeLog.getState().day;
      const day = prefer && days.includes(prefer) ? prefer : cur && days.includes(cur) ? cur : (days[0] ?? null);
      usePracticeLog.setState({ files: [], days, day, byDay, loading: false });
    }
  } catch (e) {
    usePracticeLog.setState({ loading: false, error: ipcErrorText(e) });
  }
}

/** Reads the matches of one day (desktop); unreadable files are skipped and counted in the error line. */
export async function loadPracticeDay(day: string): Promise<void> {
  usePracticeLog.setState({ day });
  if (!isElectron || usePracticeLog.getState().sample) return;
  const files = usePracticeLog.getState().files.filter((f) => f.day === day);
  const out: PracticeMatch[] = [];
  let bad = 0;
  for (const f of files) {
    try {
      const p = parsePracticeMatch(await native.practice.read(f.day, f.name));
      if (p.ok) out.push(p.match);
      else bad++;
    } catch {
      bad++;
    }
  }
  usePracticeLog.setState((s) => ({
    byDay: { ...s.byDay, [day]: sortMatches(out) },
    error: bad ? `${bad} saved match${bad === 1 ? ' could' : 'es could'} not be read.` : null,
  }));
}

/** Saves a match to the practice log (replacing a saved match with the same id). Throws when it could not. */
export async function savePracticeRecord(rec: PracticeMatch): Promise<void> {
  const day = practiceDay(rec.startedAt);
  if (isElectron) await native.practice.write(day, rec.id, practiceJson(rec));
  else if (!writeLocalPractice(rec)) throw new Error('The browser storage is full or blocked.');
  await refreshPracticeLog(day);
}

/** Deletes a saved match (desktop: to the trash), after the user confirmed. */
export async function deletePracticeRecord(rec: PracticeMatch): Promise<void> {
  if (isElectron) await native.practice.delete(practiceDay(rec.startedAt), rec.id);
  else if (!deleteLocalPractice(rec.id)) throw new Error('The browser storage is full or blocked.');
  // The page's "Saved" badge no longer applies once that match is gone.
  if (usePracticeLog.getState().saved?.id === rec.id) usePracticeLog.setState({ saved: null });
  await refreshPracticeLog();
}

// ------------------------------------------------------------------------------------------------ the record now

/** The match on the page as a record (scored as final once the match ended or when the sheet has no clock). */
export function currentRecord(pack: SeasonPack, params: Record<string, number | null>): PracticeMatch {
  const m = usePracticeMatch.getState();
  const { clock, alliance } = usePracticeClock.getState();
  const log = usePracticeLog.getState();
  const matchId = m.matchId ?? log.draftId ?? practiceMatchId();
  if (!m.matchId && log.draftId !== matchId) usePracticeLog.setState({ draftId: matchId });
  const known = meta && meta.matchId === matchId ? meta : null;
  const startedAt = known?.startedAt ?? startFromId(matchId) ?? new Date().toISOString();
  const rec = useRecorder.getState();
  const recording = known?.recording ? (rec.name === known.recording && rec.file ? (rec.file.split(/[\\/]/).pop() ?? known.recording) : known.recording) : null;
  const sameClock = clock.matchId === matchId;
  return buildPracticeMatch({
    pack,
    sheet: m.doc.sheet,
    id: matchId,
    startedAt,
    mode: m.mode,
    alliance: alliance ?? 'red',
    eventTier: m.eventTier,
    matchSetup: m.matchSetup,
    params,
    notes: m.notes,
    opModes: sameClock ? [clock.autoOpMode ?? clock.autoStart?.name, clock.teleopOpMode?.name] : [],
    recording,
    shots: Object.keys(m.feeds),
    final: !sameClock || clock.status === 'ended',
    aborted: (sameClock && clock.aborted) || !!known?.aborted,
    reviewed: m.reviewed,
  });
}

/** True while the page's sheet and notes are what was saved last. */
function useSavedNow(): boolean {
  const sheet = usePracticeMatch((s) => s.doc.sheet);
  const notes = usePracticeMatch((s) => s.notes);
  const saved = usePracticeLog((s) => s.saved);
  return !!saved && saved.sheet === sheet && saved.notes === notes;
}

const fileFilters = (name: string, ext: string) => [{ name, extensions: [ext] }];

async function exportText(name: string, text: string, filterName: string, ext: string, mime: string, what: string) {
  try {
    const where = await saveTextFile(name, text, fileFilters(filterName, ext), mime);
    if (where) notify(where === 'download' ? `${what} downloaded` : `${what} saved`, 'ok');
  } catch (e) {
    notifyError(`Could not save the ${what.toLowerCase()}`, e);
  }
}

// ------------------------------------------------------------------------------------------------ save and export

/** The "This match" card: save to the log, save to the project, export, and the Test Day link. */
export function SaveExportPanel({
  pack,
  params,
  testday,
  ended,
  onSaved,
}: {
  pack: SeasonPack;
  params: Record<string, number | null>;
  testday: TestDayLink | null;
  ended: boolean;
  /** After a save: returns a sentence for the toast (the page attaches the summary to the Test Day step). */
  onSaved?(rec: PracticeMatch): string;
}) {
  const [projectDir] = useProjectDir();
  const [busy, setBusy] = useState(false);
  const savedNow = useSavedNow();
  const empty = usePracticeMatch((s) => s.doc.sheet.log.length === 0 && !s.notes.trim());
  const sample = usePracticeLog((s) => s.sample);

  const save = async () => {
    const rec = currentRecord(pack, params);
    setBusy(true);
    try {
      await savePracticeRecord(rec);
      const m = usePracticeMatch.getState();
      usePracticeLog.setState({ saved: { id: rec.id, sheet: m.doc.sheet, notes: m.notes } });
      const note = onSaved?.(rec) ?? '';
      notify(`Practice match saved to the log (${plural(rec.result.total, 'point')}).${note ? ` ${note}` : ''}`, 'ok');
    } catch (e) {
      notifyError('Could not save the practice match', e);
    } finally {
      setBusy(false);
    }
  };

  const toProject = async () => {
    const rec = currentRecord(pack, params);
    const sep = projectDir.includes('\\') ? '\\' : '/';
    const out = [projectDir.replace(/[\\/]+$/, ''), 'docs', 'practice', `${rec.id}.md`].join(sep);
    try {
      await native.fs.writeText(out, practiceMarkdown(rec, pack));
      notify(`Saved docs/practice/${rec.id}.md in the project`, 'ok', { action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(out) } });
    } catch (e) {
      notifyError('Could not save the Markdown in the project', e);
    }
  };

  const canProject = isElectron && !!projectDir;
  return (
    <section className="pm-save panel" aria-label="Save and export">
      <div className="pm-group-head">
        <h2>Save and export</h2>
        {savedNow && (
          <span className="badge ok">
            <Icon name="check" size={12} /> Saved
          </span>
        )}
      </div>
      <p className="pm-item-note">
        {ended
          ? 'Save the match to the practice log to compare it with the rest of the day.'
          : 'Save any time; saving again replaces the saved copy of this match.'}
      </p>
      <div className="pm-save-row">
        <button className="btn primary small" onClick={() => void save()} disabled={busy || empty || sample} title={isElectron ? 'Saves the match in the practice log on this laptop' : 'Saves the match in this browser (the last 50 matches)'}>
          <Icon name="download" size={13} /> Save to log
        </button>
        <button
          className="btn small"
          onClick={() => void toProject()}
          disabled={!canProject || empty || sample}
          title={canProject ? 'Writes this match as Markdown to docs/practice in your project' : isElectron ? 'Choose the project folder in Settings first' : 'Only in the desktop app'}
        >
          <Icon name="folder" size={13} /> Save to project
        </button>
      </div>
      <div className="pm-save-row" role="group" aria-label="Export this match">
        <span className="pm-field-label">Export</span>
        <button className="btn small ghost" disabled={empty} onClick={() => { const r = currentRecord(pack, params); void exportText(`${r.id}.md`, practiceMarkdown(r, pack), 'Markdown', 'md', 'text/markdown', 'Markdown'); }}>
          Markdown
        </button>
        <button className="btn small ghost" disabled={empty} onClick={() => { const r = currentRecord(pack, params); void exportText(`${r.id}.csv`, practiceCsv(pack, [r]), 'CSV', 'csv', 'text/csv', 'CSV'); }}>
          CSV
        </button>
        <button className="btn small ghost" disabled={empty} onClick={() => { const r = currentRecord(pack, params); void exportText(`${r.id}.practice.json`, practiceJson(r), 'JSON', 'json', 'application/json', 'JSON'); }}>
          JSON
        </button>
      </div>
      {testday && <p className="pm-item-note">{`Saving attaches the match summary to Test Day step ${testday.step}.`}</p>}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ session view

/** The practice log: one day's matches, averages in tiebreak order, best and worst, and RP hit rates. */
export function SessionView({ pack }: { pack: SeasonPack | null }) {
  const days = usePracticeLog((s) => s.days);
  const day = usePracticeLog((s) => s.day);
  const byDay = usePracticeLog((s) => s.byDay);
  const loading = usePracticeLog((s) => s.loading);
  const error = usePracticeLog((s) => s.error);
  const sample = usePracticeLog((s) => s.sample);
  const dayId = useId();

  useEffect(() => {
    void refreshPracticeLog();
  }, []);

  const list = useMemo(() => (day ? (byDay[day] ?? []) : []), [byDay, day]);
  const summary = useMemo(() => sessionSummary(pack, list), [pack, list]);
  const today = practiceDay(new Date().toISOString());

  const remove = async (m: PracticeMatch) => {
    const ok = await askConfirm({
      title: 'Delete this practice match?',
      message: isElectron
        ? `The match from ${practiceTime(m.startedAt)} (${plural(m.result.total, 'point')}) moves to the trash.`
        : `The match from ${practiceTime(m.startedAt)} (${plural(m.result.total, 'point')}) is removed from this browser. This cannot be undone.`,
      okLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await deletePracticeRecord(m);
    } catch (e) {
      notifyError('Could not delete the practice match', e);
    }
  };

  const exportDay = (kind: 'md' | 'csv') => {
    if (!day || !list.length) return;
    if (kind === 'md') void exportText(`practice-session-${day}.md`, sessionMarkdown(pack, list, day), 'Markdown', 'md', 'text/markdown', 'Session Markdown');
    else void exportText(`practice-session-${day}.csv`, practiceCsv(pack, list), 'CSV', 'csv', 'text/csv', 'Session CSV');
  };

  return (
    <section className="pm-session panel" aria-label="Practice log" data-practice-session>
      <div className="pm-group-head">
        <h2>Practice log</h2>
        {days.length > 0 && (
          <label className="pm-tier" htmlFor={dayId}>
            <span>Day</span>
            <select id={dayId} className="select small" value={day ?? ''} onChange={(e) => void loadPracticeDay(e.target.value)} disabled={sample}>
              {days.map((d) => (
                <option key={d} value={d}>
                  {d === today ? `${d} (today)` : d}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn small ghost" onClick={() => void refreshPracticeLog()} disabled={loading || sample} title="Read the saved matches again">
          <Icon name="refresh" size={13} /> Refresh
        </button>
      </div>
      {error && (
        <p className="pm-risk" role="status">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      {list.length === 0 ? (
        <p className="pm-item-note">{loading ? 'Reading the practice log…' : 'No saved matches yet. Save a match to see the day’s table, averages, and ranking point hit rates here.'}</p>
      ) : (
        <>
          <div className="pm-session-scroll" tabIndex={0} role="region" aria-label={`Matches of ${day}`}>
            <table className="pm-events-table pm-session-table" data-practice-session-table>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col" className="num">
                    Total
                  </th>
                  <th scope="col" className="num">
                    AUTO
                  </th>
                  <th scope="col" className="num">
                    TELEOP
                  </th>
                  <th scope="col" className="num">
                    Fouls to us
                  </th>
                  <th scope="col" className="num">
                    Fouls given
                  </th>
                  <th scope="col" className="num">
                    RP
                  </th>
                  <th scope="col">Notes</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((m) => (
                  <tr key={m.id}>
                    <td className="mono" title={m.id}>
                      {practiceTime(m.startedAt)}
                      {m.aborted ? ' (stopped)' : ''}
                    </td>
                    <td className="mono num">{m.result.total}</td>
                    <td className="mono num">{m.result.auto}</td>
                    <td className="mono num">{m.result.teleop}</td>
                    <td className="mono num">{m.result.foulsReceived}</td>
                    <td className="mono num">{m.result.foulsCommitted}</td>
                    <td className="mono num" title={`Met: ${rpMetWords(m.result)}`}>
                      {m.result.rankingScore}
                    </td>
                    <td className="pm-session-notes">{m.notes.trim() || '—'}</td>
                    <td>
                      <button className="btn small ghost icon" onClick={() => void remove(m)} disabled={sample} aria-label={`Delete the match from ${practiceTime(m.startedAt)}`} title="Delete">
                        <Icon name="trash" size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pm-session-sum">
            {summary.averages.length > 0 && (
              <div>
                <h3>Averages (tiebreak order)</h3>
                <dl className="pm-session-dl">
                  {summary.averages.map((a) => (
                    <div key={a.metric}>
                      <dt>{a.label}</dt>
                      <dd className="mono">{numText(a.value)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            <div>
              <h3>Best and worst</h3>
              <dl className="pm-session-dl">
                {summary.best && (
                  <div>
                    <dt>Best</dt>
                    <dd>
                      <span className="mono">{summary.best.result.total}</span> {summary.best.result.total === 1 ? 'point' : 'points'} at {practiceTime(summary.best.startedAt)}
                    </dd>
                  </div>
                )}
                {summary.worst && (
                  <div>
                    <dt>Worst</dt>
                    <dd>
                      <span className="mono">{summary.worst.result.total}</span> {summary.worst.result.total === 1 ? 'point' : 'points'} at {practiceTime(summary.worst.startedAt)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
            {summary.rpRates.length > 0 && (
              <div>
                <h3>Ranking point hit rates</h3>
                <dl className="pm-session-dl">
                  {summary.rpRates.map((r) => (
                    <div key={r.id}>
                      <dt>{r.label}</dt>
                      <dd>{rateText(r)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
          <div className="pm-save-row" role="group" aria-label="Export this day">
            <span className="pm-field-label">Export the day</span>
            <button className="btn small ghost" onClick={() => exportDay('md')}>
              Markdown
            </button>
            <button className="btn small ghost" onClick={() => exportDay('csv')}>
              CSV
            </button>
          </div>
        </>
      )}
      <p className="pm-item-note">
        {isElectron ? 'Saved on this laptop, one file per match.' : 'Saved in this browser (the last 50 matches).'} Every number is a practice estimate.
      </p>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit sample

/** The UI audit's sample day (three matches built from the pack; never saved). Off restores the real log. */
export function setPracticeLogSample(on: boolean, pack: SeasonPack | null): void {
  if (!on) {
    usePracticeLog.setState({ sample: false });
    void refreshPracticeLog();
    return;
  }
  if (!pack) return;
  const counter = pack.achievements.find((a) => a.input === 'counter');
  const toggle = pack.achievements.find((a) => a.input === 'toggle' && a.points?.auto !== undefined);
  const day = practiceDay(new Date().toISOString());
  const make = (n: number, hh: number, notes: string): PracticeMatch => {
    let doc = emptyDoc();
    const steps: [MatchChange, number][] = [];
    if (toggle) steps.push([{ kind: 'toggle', achievement: toggle.id, period: 'auto', robot: 0, on: true }, 31]);
    if (counter) for (let i = 0; i < n; i++) steps.push([{ kind: 'counter', achievement: counter.id, delta: 1 }, 20 + i * 25]);
    steps.push([{ kind: 'foul', side: 'committed', foul: 'minor', delta: n % 2, rule: pack.rules[0]?.id ?? null }, 90]);
    for (const [change, matchS] of steps) doc = applyChange(doc, change, { pack, matchS, mode: 'solo' });
    const start = new Date();
    start.setHours(hh, 5 * n, 0, 0);
    return buildPracticeMatch({ pack, sheet: doc.sheet, id: practiceMatchId(start), startedAt: start.toISOString(), mode: 'solo', alliance: 'red', eventTier: 'default', matchSetup: {}, notes, final: true });
  };
  const list = sortMatches([make(2, 9, 'Shooter jammed once; cleared by the second cycle.'), make(4, 10, ''), make(1, 11, 'Battery at 12.3 V at the start.')]);
  usePracticeLog.setState({ sample: true, days: [day], day, byDay: { [day]: list }, files: [], error: null, loading: false });
}
