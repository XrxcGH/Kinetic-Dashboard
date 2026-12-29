// The optimizer panel, in place of the inspector while it is open: what may change, then the running search, then the
// result to use or discard.  The buttons stay at the bottom of the column, so they never need a scroll.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { KAuto, KPath } from '@shared/protocol';
import { nameMap, own as ownEntry } from '../../../lib/own';
import { useActiveSeason } from '../../../lib/season';
import { pathTrajectory, useAutoTimeline } from '../../derived';
import { AbIcon } from '../../icons';
import { Msg, NumberField, Section } from '../../panels/controls';
import { formatNumber } from '../../panels/logic';
import { fileKey, parseFileKey, useAutoBuilder, type FileKey } from '../../store';
import { poseGroups } from '../poses';
import { MAX_EXTRA_ROOM_IN, type OptimizeOptions, type OptimizeProgress, type OptimizeResult, type PoseGroup } from '../types';
import { PoseList } from './PoseList';
import { aimPoints, posesOf, shownGain } from './panelLogic';
import { acceptLosses, applyResult, backToSettings, closeOptimizer, finishSearch, headline, setOption, startSearch, useOptimizer } from './state';
import './optimize.css';

const sec = (s: number) => `${s.toFixed(2)} s`;

const toCheck = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'} to check`;

const Big = ({ s }: { s: number }) => (
  <span className="ab-opt-big">
    <span className="mono">{s.toFixed(2)}</span> s
  </span>
);

const OPTIONS: { key: Exclude<keyof OptimizeOptions, 'extraRoomIn'>; label: string; hint: string }[] = [
  { key: 'curves', label: 'Curves', hint: 'The handles that shape the path' },
  { key: 'waypoints', label: 'Middle waypoints', hint: 'Locked and linked ones stay' },
  { key: 'turnTiming', label: 'When the robot turns', hint: 'The angles stay the same' },
];

export function OptimizePanel() {
  const target = useOptimizer((o) => o.target);
  const phase = useOptimizer((o) => o.phase);
  const result = useOptimizer((o) => o.result);
  const progress = useOptimizer((o) => o.progress);
  const finishing = useOptimizer((o) => o.finishing);
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const groups = useTargetPoses(target);

  // The focus follows the panel: Start when it opens, and the panel itself when the buttons change under the focus.
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === phase) return;
    const first = last.current === null;
    last.current = phase;
    const at = document.activeElement;
    if (!first && at !== document.body && !ref.current?.contains(at)) return;
    if (phase === 'before' && first) start.current?.focus({ preventScroll: true });
    else ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: 'nearest' }); // the page scrolls in a low window
    if (!first) for (const el of [ref.current, ref.current?.querySelector('.ab-opt-body')]) el?.scrollTo(0, 0);
  }, [phase]);

  if (!target) return null;
  const { kind, name } = parseFileKey(target);
  const said =
    phase === 'running' ? 'Searching' : phase === 'result' && result ? `Faster route found: ${sec(headline(result, target).after)}, was ${sec(headline(result, target).before)}${result.lost?.length ? `. The auto loses something: ${result.lost.join(' ')}` : ''}${result.notes.length ? `. ${toCheck(result.notes.length)}` : ''}` : phase === 'none' ? (result?.message ?? '') : '';
  return (
    <div
      ref={ref}
      className="ab-opt"
      role="region"
      aria-label={`Optimize ${name}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === ' ') e.stopPropagation(); // Space works the check boxes here, not the preview
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        closeOptimizer();
      }}
    >
      <div className="ab-opt-head">
        <div className="ab-file-title">
          <span className="label">Optimize {kind}</span>
          <h2 className="truncate" title={name}>
            {name}
          </h2>
        </div>
        <button type="button" className="btn ghost icon small" aria-label="Close" title="Close (Esc)" onClick={closeOptimizer}>
          <span aria-hidden>×</span>
        </button>
      </div>
      <p className="sr-only" role="status">
        {said}
      </p>
      {phase === 'before' && <Before target={target} groups={groups} startRef={start} />}
      {phase === 'running' && <Running progress={progress} finishing={finishing} kind={kind} />}
      {phase === 'result' && result && <Result result={result} target={target} />}
      {phase === 'none' && result && <None result={result} />}
    </div>
  );
}

function useTargetPoses(target: FileKey | null): PoseGroup[] {
  const files = useAutoBuilder((s) => s.files);
  const project = useAutoBuilder((s) => s.project);
  const heldStretches = useOptimizer((o) => o.settings.options.heldStretches);
  return useMemo(() => {
    if (!target) return [];
    const paths = nameMap<KPath>();
    const autos = nameMap<KAuto>();
    for (const e of Object.values(files)) {
      if (e.kind === 'path') paths[e.name] = e.doc as KPath;
      else autos[e.name] = e.doc as KAuto;
    }
    const t = parseFileKey(target);
    return posesOf(poseGroups({ project, paths, autos, options: { heldStretches } }), t, ownEntry(autos, t.name));
  }, [target, files, project, heldStretches]);
}

function Body({ children, onEdit }: { children: ReactNode; onEdit?(): void }) {
  return (
    <div className="ab-opt-body" onInput={onEdit} onBlur={onEdit}>
      {children}
    </div>
  );
}

/** A number field of the panel whose entry was refused.  It goes back to its old value when it loses the focus. */
const refusedField = (at: Element) => at.closest('.ab-opt')?.querySelector<HTMLElement>('input[aria-invalid="true"]') ?? null;

// ------------------------------------------------------------------------------------------------ before

function Before({ target, groups, startRef }: { target: FileKey; groups: PoseGroup[]; startRef: React.RefObject<HTMLButtonElement> }) {
  const settings = useOptimizer((o) => o.settings);
  const notice = useOptimizer((o) => o.notice);
  const project = useAutoBuilder((s) => s.project);
  const files = useAutoBuilder((s) => s.files);
  const pack = useActiveSeason().pack;
  const { kind, name } = parseFileKey(target);
  const autoTime = useAutoTimeline(kind === 'auto' ? name : null)?.totalS;
  const path = files[fileKey('path', name)]?.doc as KPath | undefined;
  const now = kind === 'auto' ? autoTime : path && pathTrajectory(path, project, null).traj?.totalTimeS;
  const points = useMemo(
    () => aimPoints(project, Object.fromEntries(Object.values(files).flatMap((e) => (e.kind === 'path' ? [[e.name, e.doc as KPath]] : []))), pack),
    [project, files, pack],
  );
  const moving = groups.filter((g) => settings.poses[g.id]?.on && !g.fixedReason).length;
  const o = settings.options;
  const [refused, setRefused] = useState(false);
  const nothing = !o.curves && !o.waypoints && !o.turnTiming && !moving;
  return (
    <>
      <Body onEdit={() => setRefused(false)}>
        <div className="ab-opt-block">
          {notice && <Msg kind="warn">{notice}</Msg>}
          <p className="ab-opt-lead">
            Finds a faster route{now ? <> than the <span className="mono">{sec(now)}</span> it takes now</> : null}. Your files stay as they are until you choose <b>Use this route</b>.
          </p>
        </div>
        <fieldset className="ab-opt-block ab-opt-options">
          <legend className="ab-sub">What may change</legend>
          {OPTIONS.map((x) => (
            <Check key={x.key} label={x.label} hint={x.hint} checked={o[x.key]} onChange={(v) => setOption(x.key, v)} />
          ))}
          <Check
            label="Stretches with zones and running commands"
            hint="Off, each one keeps its exact shape. So does a path with a command beside it in a group. A constraint zone always does"
            checked={o.heldStretches}
            onChange={(v) => setOption('heldStretches', v)}
          />
          <NumberField
            label="Extra room beside obstacles"
            unit="in"
            value={o.extraRoomIn}
            min={0}
            max={MAX_EXTRA_ROOM_IN}
            step={0.5}
            bigStep={2}
            decimals={1}
            hint="On top of the margins, unless your route is already closer"
            onChange={(v) => setOption('extraRoomIn', v ?? 0)}
          />
        </fieldset>
        <div className="ab-opt-block">
          <Msg kind="info">Lock the waypoints where the robot picks something up, so they stay.</Msg>
        </div>
        <Section id="optimize-poses" title="Poses that may move" defaultOpen={false} badge={<span className="ab-sec-count mono">{`${moving} of ${groups.length}`}</span>}>
          <PoseList groups={groups} target={parseFileKey(target)} choices={settings.poses} points={points} project={project} />
        </Section>
      </Body>
      <div className="ab-opt-foot">
        {nothing && <Msg kind="warn">Choose at least one thing that may change.</Msg>}
        {refused && <Msg kind="error">Correct the marked number, then click Start.</Msg>}
        <button
          ref={startRef}
          type="button"
          className="btn primary"
          aria-disabled={nothing || undefined}
          // The press must not take the focus from a refused number: the field would drop it without a word.
          onMouseDown={(e) => refusedField(e.currentTarget) && e.preventDefault()}
          onClick={(e) => {
            const field = refusedField(e.currentTarget);
            if (field) {
              setRefused(true);
              field.focus();
              field.scrollIntoView({ block: 'center' });
            } else if (!nothing) startSearch(groups);
          }}
        >
          <AbIcon name="play" />
          Start
        </button>
      </div>
    </>
  );
}

function Check(p: { label: string; hint: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="ab-opt-check">
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} />
      <span>
        <span className="ab-opt-check-name">{p.label}</span>
        <span className="ab-opt-check-hint">{p.hint}</span>
      </span>
    </label>
  );
}

// ------------------------------------------------------------------------------------------------ running

function Running({ progress, finishing, kind }: { progress: OptimizeProgress | null; finishing: boolean; kind: 'path' | 'auto' }) {
  const pct = Math.round(Math.max(0, Math.min(1, progress?.fraction ?? 0)) * 100);
  const better = !!progress && progress.best < progress.before - 0.005;
  return (
    <>
      <Body>
        <div className="ab-opt-block">
          <p className="ab-opt-state">{finishing || pct === 100 ? 'Checking the best route…' : 'Looking for a faster route…'}</p>
          <div className="ab-opt-bar" role="progressbar" aria-label="Search" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <span style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
          <p className="ab-opt-sofar">
            {progress ? (
              <>
                <Big s={progress.best} />
                <span className="ab-opt-was">{better ? <>was {sec(progress.before)}</> : 'nothing faster yet'}</span>
              </>
            ) : (
              <span className="ab-opt-was">Starting…</span>
            )}
          </p>
          {kind === 'auto' && <p className="ab-opt-note">Driving time only. The result also shows the whole auto.</p>}
        </div>
      </Body>
      <div className="ab-opt-foot">
        <button type="button" className="btn" aria-disabled={finishing || undefined} onClick={() => !finishing && finishSearch()}>
          Stop and show the best
        </button>
        <button type="button" className="btn ghost" onClick={() => backToSettings()}>
          Cancel
        </button>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ result

const inches = (n: number) => `${formatNumber(n, 1)} in`;

export function Result({ result, target }: { result: OptimizeResult; target: FileKey }) {
  const { kind, name } = parseFileKey(target);
  const head = headline(result, target);
  const paths = result.paths.filter((p) => kind !== 'path' || p.name !== name);
  const autos = result.autoTimes.filter((a) => kind !== 'auto' || a.name !== name);
  const own = kind === 'path' ? result.paths.find((p) => p.name === name) : undefined;
  const lost = result.lost ?? [];
  const accepted = useOptimizer((o) => o.accepted);
  const blocked = lost.length > 0 && !accepted;
  const [asked, setAsked] = useState(false);
  const yes = useRef<HTMLInputElement>(null);
  return (
    <>
      <Body>
        <div className="ab-opt-block">
          <div className="ab-opt-headline">
            <Big s={head.after} />
            <div>
              <span className="ab-opt-was">was {sec(head.before)}</span>
              <Msg kind="ok">
                <b>{sec(shownGain(head.before, head.after))} faster</b>
              </Msg>
            </div>
          </div>
          {own && own.what.length > 0 && <What items={own.what} />}
        </div>
        {lost.length > 0 && (
          <div className="ab-opt-block ab-opt-lost" role="group" aria-label="What the auto loses">
            <h3 className="ab-sub">What the auto loses</h3>
            {lost.map((n, i) => (
              <Msg key={i} kind="error">
                {n}
              </Msg>
            ))}
            <p className="ab-opt-note">No faster route was found that keeps this.</p>
            <label className="ab-opt-check">
              <input ref={yes} type="checkbox" checked={accepted} onChange={(e) => acceptLosses(e.target.checked)} />
              <span className="ab-opt-check-name">Use the route anyway</span>
            </label>
          </div>
        )}
        <Notes notes={result.notes} />
        <div className="ab-opt-block">
          <Msg kind="info">The times are estimates. Drive the new route at low speed first, with room around the robot.</Msg>
        </div>
        {paths.length > 0 && <Times title={kind === 'path' ? 'Other paths that change' : 'Paths that change'} rows={paths} />}
        {autos.length > 0 && <Times title={kind === 'auto' ? 'Other autos that change' : 'Autos with this path'} rows={autos} />}
        {result.poses.length > 0 && (
          <div className="ab-opt-block">
            <h3 className="ab-sub">Poses that move</h3>
            <ul className="ab-opt-list">
              {result.poses.map((p) => {
                const turn = Math.abs(((((p.to.rotationDeg - p.from.rotationDeg) % 360) + 540) % 360) - 180);
                return (
                  <li key={p.id}>
                    <span className="ab-opt-name">{p.label}</span>
                    <span className="ab-opt-what">
                      {inches(Math.hypot(p.to.x - p.from.x, p.to.y - p.from.y))}
                      {turn >= 0.05 ? `, turned ${formatNumber(turn, 1)}°` : ', same heading'}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div className="ab-opt-block">
          <Msg kind="info">On the field, the {kind === 'auto' ? 'dotted' : 'dashed'} line is the old route. Play the preview to see the new one.</Msg>
        </div>
      </Body>
      <div className="ab-opt-foot">
        {asked && blocked && <Msg kind="warn">Check “Use the route anyway” first.</Msg>}
        {result.notes.length > 0 && (
          <button type="button" className="btn ghost small ab-opt-tocheck" title="Show what to check" onClick={(e) => showNotes(e.currentTarget)}>
            <AbIcon name="warn" />
            {toCheck(result.notes.length)}
          </button>
        )}
        <button
          type="button"
          className="btn primary"
          aria-disabled={blocked || undefined}
          onClick={() => {
            if (!blocked) return applyResult();
            setAsked(true);
            yes.current?.focus({ preventScroll: true });
            // the message takes room from the list first
            requestAnimationFrame(() => yes.current?.closest('label')?.scrollIntoView({ block: 'center' }));
          }}
        >
          <AbIcon name="check" />
          Use this route
        </button>
        <button type="button" className="btn ghost" onClick={() => backToSettings()}>
          Discard
        </button>
      </div>
    </>
  );
}

/** Brings "Check these" into view, with the focus, so a screen reader reads on from there. */
function showNotes(at: Element) {
  const notes = at.closest('.ab-opt')?.querySelector<HTMLElement>('.ab-opt-notes');
  notes?.scrollIntoView({ block: 'start' });
  notes?.focus({ preventScroll: true });
}

function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="ab-opt-block ab-opt-notes" role="group" aria-label="Check these" tabIndex={-1}>
      <h3 className="ab-sub">Check these</h3>
      {notes.map((n, i) => (
        <Msg key={i} kind="warn">
          {n}
        </Msg>
      ))}
    </div>
  );
}

function What({ items }: { items: string[] }) {
  return (
    <ul className="ab-opt-changes">
      {items.map((w, i) => (
        <li key={i}>{w}</li>
      ))}
    </ul>
  );
}

/** "Start moved 6.0 in, curves": only the first of the changes keeps its capital. */
const sentence = (what: string[]) => what.map((w, i) => (i ? w.charAt(0).toLowerCase() + w.slice(1) : w)).join(', ');

function Times({ title, rows }: { title: string; rows: { name: string; before: number; after: number; what?: string[] }[] }) {
  return (
    <div className="ab-opt-block">
      <h3 className="ab-sub">{title}</h3>
      <ul className="ab-opt-list">
        {rows.map((r) => (
          <li key={r.name}>
            <span className="ab-opt-name">{r.name}</span>
            <span className="ab-opt-times mono">
              <b>{sec(r.after)}</b> <span className="ab-opt-was">was {sec(r.before)}</span>
            </span>
            {!!r.what?.length && <span className="ab-opt-what">{sentence(r.what)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ nothing faster

function None({ result }: { result: OptimizeResult }) {
  return (
    <>
      <Body>
        <div className="ab-opt-block">
          {result.status === 'error' ? (
            <Msg kind="error">{result.message}</Msg>
          ) : (
            <>
              <p className="ab-opt-state">{result.message || 'No faster route found.'}</p>
              {!result.blocked && (
                <>
                  <p className="ab-opt-note">To let the search change more, unlock waypoints, let poses move, or lower the extra room beside obstacles.</p>
                  <p className="ab-opt-note">A command beside a path in a group holds the path’s shape. If the command is short, give it a preview time in the project settings.</p>
                </>
              )}
            </>
          )}
        </div>
        <Notes notes={result.notes} />
      </Body>
      <div className="ab-opt-foot">
        <button type="button" className="btn" onClick={() => backToSettings()}>
          Change settings
        </button>
        <button type="button" className="btn ghost" onClick={closeOptimizer}>
          Close
        </button>
      </div>
    </>
  );
}
