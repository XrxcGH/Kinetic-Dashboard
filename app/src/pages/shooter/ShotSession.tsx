// Shot session panel: record shots with the live range and speed, write the taped distance and the result for each,
// keep the list for the day, and export it as Markdown or CSV.
//
// Recording a shot also writes a `shot` mark into a running recording.  Every part works without a season pack, a pose, a
// battery topic, or a launch count: those columns then stay empty.
//
// For one person alone: a "Distances" list set once, launch rows (on by default when the robot publishes a launch count),
// and large rate buttons for the oldest shot with no result, whose row is highlighted.  The M and N keys (Made and Missed)
// do the same when the cursor is not in a field.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { missWordsFor, resultsFor, type AllianceId, type ResultVocab, type SeasonPack } from '@shared/season';
import { useRobot } from '../../robot/store';
import { addMark } from '../../robot/recorder';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { isTextTarget } from '../../lib/dom';
import { fileStamp, saveTextFile } from '../../lib/files';
import { tapeRow, useShotTable, type ShotTableConfig } from '../../tuning/shotTable';
import { Switch } from '../../components/Switch';
import { plural } from '../../lib/text';
import { usePersistentState } from '../../lib/storage';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { requestFieldProject, useFieldProject } from '../../field/projectInfo';
import { rateText } from '../../practice/shotStats';
import { Empty, Icon } from '../../components/panelKit';
import { normalizeShots, type SessionShot, SHOT_SESSION_KEY, type ShotMatchLink, type ShotResult } from './shotLog';
import { applyResult, sessionRate } from './shotStatus';
import { toCsv, toMarkdown } from './shotExport';
import { contextFields, type DipBand, recentDip, type ShotContext, shotContext, shotMark } from './shotContext';
import { currentDistance, distanceIndex, nextDistanceIndex, parseDistances } from './shotDistances';
import { madeMissedWords, rateTarget, shotKeyAction } from './shotRating';
import { useLaunchRows, useLaunchTopicNames } from './useLaunchRows';
import { ShotDistanceStrip } from './ShotDistanceStrip';
import { ShotRateButtons } from './ShotRateButtons';
import { ShotLogTable } from './ShotLogTable';
import '../../components/panelKit.css';
import './shotSession.css';

const AUTO_ROWS_KEY = 'kinetic.shotSession.autoRows';

/** The Distances list as typed ("36, 48, 60") and the one in use now (its index). */
export const DISTANCES_KEY = 'kinetic.shotSession.distances';
const DISTANCE_AT_KEY = 'kinetic.shotSession.distanceAt';

/** Whether the "How to run a shot session" guide is open; someone who opened or closed it keeps that choice. */
export const SHOT_GUIDE_KEY = 'kinetic.shotSession.guide';
/** The guide's state for someone who never opened or closed it: closed. */
export const SHOT_GUIDE_DEFAULT_OPEN = false;

export function ShotSession({
  tableConfig,
  dipBand,
  pack = null,
  alliance,
  match,
}: {
  tableConfig: ShotTableConfig;
  /** The Flywheel tuner's at-speed band, so the recorded dip uses the band the team set there. */
  dipBand: DipBand;
  /** The active season pack (its result words and launch rules); null = the generic words and no launch-area rule. */
  pack?: SeasonPack | null;
  /** The team's alliance for `own` and `opponent` launch areas; default: the Auto Builder project's alliance. */
  alliance?: AllianceId | null;
  /** The running practice match, when the page has one. */
  match?: ShotMatchLink | null;
}) {
  const table = useShotTable(tableConfig);
  const [stored, setStored] = usePersistentState<unknown>(SHOT_SESSION_KEY, []);
  const shots = useMemo(() => normalizeShots(stored), [stored]);
  const setShots = useCallback((fn: (list: SessionShot[]) => SessionShot[]) => setStored((prev: unknown) => fn(normalizeShots(prev))), [setStored]);
  const [showGuide, setShowGuide] = usePersistentState<boolean>(SHOT_GUIDE_KEY, SHOT_GUIDE_DEFAULT_OPEN);
  // null = never chosen: on when the robot publishes a launch count (the switch stores the person's choice)
  const [autoPref, setAutoRows] = usePersistentState<boolean | null>(AUTO_ROWS_KEY, null);
  const [lastId, setLastId] = useState(-1);
  const connected = useRobot((s) => s.status === 'connected');
  const [appDefaults] = useFieldAppDefaults();
  const fieldProject = useFieldProject((s) => s.project);
  const launchTopics = useLaunchTopicNames();
  const autoRows = autoPref ?? launchTopics !== '';
  const results = resultsFor(pack);
  const [distText, setDistText] = usePersistentState<string>(DISTANCES_KEY, '');
  const [distAtRaw, setDistAt] = usePersistentState<number>(DISTANCE_AT_KEY, 0);
  const dists = useMemo(() => parseDistances(distText), [distText]);
  const distAt = distanceIndex(dists.values.length, distAtRaw);
  const nowDist = currentDistance(dists.values, distAt);
  const madeMissed = useMemo(() => madeMissedWords(results), [results]);
  const missWords = useMemo(() => missWordsFor(results), [results]);
  const offered = useMemo(() => [...results, ...missWords.filter((r) => !results.includes(r))], [results, missWords]);

  useEffect(() => {
    requestFieldProject(); // the robot size and alliance of the Auto Builder project, when there is one
  }, []);

  // The latest props and settings for the robot message listener (attached once per switch change).
  const live = useRef({ appDefaults, fieldProject, alliance, match, config: table.config, units: table.units, count: shots.length, dist: nowDist });
  live.current = { appDefaults, fieldProject, alliance, match, config: table.config, units: table.units, count: shots.length, dist: nowDist };

  const context = useCallback((): ShotContext => {
    const { appDefaults: app, fieldProject: fp, alliance: a } = live.current;
    const st = useRobot.getState();
    return shotContext(st.topics, st.values, {
      frameSetting: app.frame,
      project: fp?.robot ?? null,
      app: { w: app.robotW, l: app.robotL },
      alliance: a ?? fp?.defaultAlliance ?? null,
    });
  }, []);

  const update = (id: number, patch: Partial<SessionShot>) => setShots((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  function record() {
    const r = table.record();
    if (!r) return;
    const m = match?.current() ?? null;
    const shot: SessionShot = {
      id: Date.now(),
      time: Date.now(),
      rangeIn: r.d,
      targetTps: r.v,
      actualTps: r.actual,
      speedUnit: table.units,
      dipPct: recentDip(table.config.targetTopic, table.config.actualTopic, dipBand, table.units),
      tapedIn: nowDist,
      result: '',
      note: '',
      ...contextFields(context(), m),
    };
    setShots((list) => [...list, shot]);
    setLastId(shot.id);
    addMark(shotMark(shot, shots.length + 1));
    if (shot.matchId) match?.onShot?.(shot);
    notify(`Shot recorded: ${r.d.toFixed(1)} in at ${r.v.toFixed(table.scale.digits)} ${table.units}. ${r.replaced ? 'Replaced the nearest table row.' : 'Added a table row.'} Press Try (live) when ready.`, 'ok');
  }

  useLaunchRows({ autoRows, live, context, setShots, setLastId });

  function chooseResult(s: SessionShot, id: ShotResult) {
    const next = applyResult(s, id, pack);
    update(s.id, { result: next.result, legal: next.legal, pending: next.pending });
    if (next.matchId) match?.onShot?.(next);
  }

  /** A rate button or key: the oldest shot with no result gets the word; returns whether a shot was rated. */
  function rate(word: ResultVocab | null): boolean {
    const target = rateTarget(shots);
    if (!target || !word) return false;
    const next = applyResult(target, word.id, pack);
    update(target.id, { result: next.result, legal: next.legal, pending: next.pending });
    setLastId(target.id);
    if (next.matchId) match?.onShot?.(next);
    return true;
  }
  const rateRef = useRef((kind: 'made' | 'missed') => rate(madeMissed[kind]));
  rateRef.current = (kind) => rate(madeMissed[kind]);

  // M and N rate the next shot, unless the cursor is in a field, a dialog is open, or a test's run view shows.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // a dialog (aria-modal) or a test's run view owns the keys while it is open
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"], [data-run-overlay]')) return;
      const action = shotKeyAction(e, isTextTarget(e.target));
      if (action && rateRef.current(action)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function credit(s: SessionShot, achievement: string) {
    match?.addAchievement?.(achievement, s);
    update(s.id, { credited: true });
  }

  function applyTape(s: SessionShot) {
    const { tapedIn, rangeIn, targetTps } = s;
    if (tapedIn == null || rangeIn == null || targetTps == null) return;
    if (s.speedUnit && s.speedUnit !== table.units) {
      notify(`This shot's speed is in ${s.speedUnit}, but the robot now uses ${table.units}. The shot table was not changed.`, 'warn');
      return;
    }
    const next = tapeRow(table.rows, { tapedIn, rangeIn, targetTps });
    table.setRows(next.rows, next.index);
    notify(`Table row now uses the taped ${tapedIn} in (speed kept). Press Try (live) when ready.`, 'ok');
  }

  async function exportAs(kind: 'md' | 'csv') {
    if (!shots.length) return;
    const text = kind === 'md' ? toMarkdown(shots, table.field?.id ?? '', pack, undefined, table.rows, table.units) : toCsv(shots, pack, undefined, table.units);
    const name = `shot-session_${fileStamp()}.${kind}`;
    const path = await saveTextFile(name, text, [{ name: kind === 'md' ? 'Markdown' : 'CSV', extensions: [kind] }], kind === 'md' ? 'text/markdown' : 'text/csv');
    if (path) notify(path === 'download' ? `Saved ${name} to Downloads.` : `Saved ${path}`, 'ok');
  }

  const overall = useMemo(() => sessionRate(shots, pack), [shots, pack]);
  const target = rateTarget(shots);
  const targetN = target ? shots.indexOf(target) + 1 : 0;
  const { made, missed } = madeMissed;

  return (
    <div className="col" style={{ gap: 14, minHeight: 0, minWidth: 0 }}>
      <div className="sp-toolbar">
        <button className="btn primary" onClick={record} disabled={!connected} title="Take the live range and target speed: adds a session shot and a shot table row">
          <Icon name="record" size={14} /> Record shot
        </button>
        <span className="badge off" aria-live="polite">
          {plural(shots.length, 'shot')} this session
        </span>
        <span className="badge off" title="Shots that hit, out of the shots with a result">
          Make rate: {overall.n ? rateText(overall) : 'no results yet'}
        </span>
        {(autoRows || launchTopics !== '') && (
          <Switch
            checked={autoRows}
            onChange={setAutoRows}
            label="Add a row per launch"
            title={
              launchTopics
                ? `When ${launchTopics} counts up, add a row to rate. The result is never filled in for you.`
                : 'The robot publishes no launch count now.'
            }
          />
        )}
        <span className="spacer" />
        {/* The exports stay together when the row wraps. */}
        <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
          <button className="btn small" disabled={!shots.length} onClick={() => exportAs('md')}>
            <Icon name="download" size={14} /> Markdown
          </button>
          <button className="btn small" disabled={!shots.length} onClick={() => exportAs('csv')}>
            <Icon name="download" size={14} /> CSV
          </button>
          <button
            className="btn small ghost"
            disabled={!shots.length}
            onClick={() =>
              navigator.clipboard?.writeText(toMarkdown(shots, table.field?.id ?? '', pack, undefined, table.rows, table.units)).then(
                () => notify('Session copied as Markdown.', 'ok'),
                () => notify('Could not copy.', 'err'),
              )
            }
            title="Copy the session as Markdown"
          >
            <Icon name="copy" size={14} /> Copy
          </button>
        </div>
        <button
          className="btn small ghost"
          disabled={!shots.length}
          onClick={async () => {
            if (await askConfirm({ title: 'Start a new session?', message: `This clears the ${plural(shots.length, 'recorded shot')} here (the shot table is not changed). Export first if you need them.`, okLabel: 'Clear shots', danger: true }))
              setShots(() => []);
          }}
        >
          New session
        </button>
      </div>
      <ShotDistanceStrip text={distText} onText={setDistText} dists={dists} at={distAt} now={nowDist} onNext={() => setDistAt(nextDistanceIndex(dists.values.length, distAt))} />
      {made && shots.length > 0 && <ShotRateButtons made={made} missed={missed} missWords={missWords} target={target} targetN={targetN} rate={rate} />}
      <details className="sp-details" open={showGuide} onToggle={(e) => setShowGuide((e.target as HTMLDetailsElement).open)}>
        <summary>How to run a shot session</summary>
        <ol className="hint sp-details-body" style={{ margin: 0, paddingLeft: 30, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
          <li>Robot on the start place, 1 ball loaded, nobody behind the robot.</li>
          <li>Run the shooter tuner OpMode (INIT, START), spin up, wait for At speed, and feed one ball.</li>
          <li>Find the lowest speed that scores, then press Record shot. The row starts with the current distance as Taped.</li>
          <li>Press Made or Missed (M or N), or Short, Long, Left, or Right.</li>
          <li>Press Next distance and repeat, then Try (live), Keep on robot, and Write to code.</li>
        </ol>
      </details>
      {shots.length === 0 ? (
        // no top padding: the column's 14 px gap is the space above it, as it is above every other group
        <Empty icon={<Icon name="crosshair" size={24} />} title="No shots recorded yet" page style={{ paddingTop: 0 }}>
          {connected ? 'Spin up, find the speed that scores, and press Record shot.' : 'Connect to the robot, then press Record shot after a scoring shot.'}
        </Empty>
      ) : (
        <ShotLogTable
          shots={shots}
          pack={pack}
          match={match}
          units={table.units}
          offered={offered}
          target={target}
          lastId={lastId}
          onChange={update}
          onResult={chooseResult}
          onCredit={credit}
          onUseTape={applyTape}
          onDelete={(id) => setShots((l) => l.filter((x) => x.id !== id))}
        />
      )}
    </div>
  );
}
