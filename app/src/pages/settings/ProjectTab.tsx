// Settings > Project: the FTC project folder, the field and robot defaults, and the Season rules (the season pack
// that sets match timing and scoring everywhere in the app; lib/season.ts).  The Project folder card also holds the
// project's sim command and log folder for Run sim on the 3D Field page (field3d/SourceBar.tsx SimCommandSetting).
import { useEffect, useState } from 'react';
import type { SeasonError, SeasonPack } from '@shared/season';
import { seasonTiming, sourceLine } from '../../../shared/season.ts';
import { isElectron, native, openExternal } from '../../lib/ipc';
import { notify, notifyError } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { NumberBox } from '../../components/NumberBox';
import { Callout } from '../../components/pageKit';
import { chooseProjectDir, DEFAULT_ROBOT_SIZE_IN, useAppSetting, useFieldAppDefaults, useProjectDir, type FieldFrameSetting } from '../../lib/appSettings';
import { FIELD_PRESETS, fieldPreset, seasonFieldPreset } from '../../field/presets';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { openTextFile, saveTextFile } from '../../lib/files';
import { parseDecimal } from '../../lib/num';
import { listText, plural } from '../../lib/text';
import {
  SEASON_CHOICE_KEY, SEASON_NONE, checkSeasonImport, defaultPackId, isSeasonStale, loadImportedSeasons, refreshProjectSeason, seasonGapText,
  removeImportedSeason, saveImportedSeason, scoreCalculatorUrl, seasonExportText, secondsLabel, setSeasonChoice, staleHint,
  todayIso, useActiveSeason, useSeason, useSeasonParams, type SeasonEntry,
} from '../../lib/season';
import { Card, IC, Icon, Row } from './blocks';
import { inchesText, normalizeRobotExtents, ROBOT_EXTENTS_SETTING } from '../../widgets/special/fieldConfig';
import type { RobotExtents } from '../../field/routePlan';
import { SimCommandSetting } from '../field3d/SourceBar';
import { SeasonEditor } from '../../practice/SeasonEditor';
import { PublicStatsCard } from './PublicStatsCard';
import { useTemplateProject } from '../../lib/useTemplateProject';
import type { TemplateMeta } from '../../lib/templateProject';

/** "Kinetic starter template 1.0.0."  Not the Kinetic version it was made with: a new project gets this app's library. */
function templateLine(t: TemplateMeta): string {
  return `Kinetic starter template${t.version ? ` ${t.version}` : ''}.`;
}

export function ProjectTab() {
  const [dir, setDir] = useProjectDir();
  const template = useTemplateProject(dir);
  return (
    <div className="settings-cards">
      <Card id="project" title="Project folder" sub="Your FTC robot code: the folder that contains TeamCode." icon={IC.folder} wide>
        <div className={`settings-path ${dir ? '' : 'unset'}`} title={dir || 'Not set'}>
          <Icon d={IC.folder} size={18} />
          <span className="mono truncate">{dir || 'No folder chosen yet'}</span>
        </div>
        {template.project && (
          <p className="hint settings-note">
            {templateLine(template.project.template)}
            {template.note ? ` ${template.note}` : ''}
          </p>
        )}
        <div className="toolbar settings-actions">
          <button
            className="btn primary"
            disabled={!isElectron}
            onClick={() =>
              void chooseProjectDir(dir).then(
                (d) => d && notify(`Project folder set to ${d}.`, 'ok'),
                (e) => notifyError('Could not choose a folder', e),
              )
            }
          >
            Choose folder…
          </button>
          {dir && isElectron && (
            <button className="btn" onClick={() => void native.shell.openPath(dir).catch((e) => notifyError('Could not open the folder', e))}>
              Show in file manager
            </button>
          )}
          <button className="btn ghost" disabled={!dir} onClick={() => setDir('')}>
            Clear
          </button>
          {!isElectron && <span className="hint">Choosing a folder needs the Kinetic desktop app.</span>}
        </div>
        <div className="settings-rows">
          <SimCommandSetting dir={dir} row={(label, hint, id, control) => <Row key={id} label={label} hint={hint} htmlFor={id}>{control}</Row>} />
        </div>
        <ul className="settings-uses">
          <li>
            <strong>Tunables</strong>: Write to code rewrites the constants in your Java files, and field docs come from your comments.
          </li>
          <li>
            <strong>Code &amp; Deploy</strong>: builds this project and installs it on the robot.
          </li>
        </ul>
      </Card>
      <FieldDefaultsCard />
      <SeasonCard />
      <PublicStatsCard />
    </div>
  );
}

const FIELD_FRAMES: readonly FieldFrameSetting[] = ['auto', 'pedro', 'ftc'];
const FIELD_FRAME_TEXT: Record<FieldFrameSetting, { label: string; title: string }> = {
  auto: { label: 'Automatic', title: 'The frame the robot code names with Kinetic.setFieldFrame, else Pedro' },
  pedro: { label: 'Pedro', title: 'Origin at the corner of the red alliance wall and the audience side, 0 to 144 in' },
  ftc: { label: 'FTC field frame', title: 'Origin at the field center, -72 to 72 in, +y from the red wall toward blue' },
};
const SIZE_MODES = ['auto', 'custom'] as const;

/**
 * Robot size input: a number field that commits on blur or Enter (an empty or bad value, or one `ok` refuses, goes
 * back).  A visible label (`labelledBy`) wins over the `label` text.
 */
function InchInput({ id, value, onCommit, label, labelledBy, min = 1, max = 40, ok }: {
  id: string;
  value: number;
  onCommit(v: number): void;
  label?: string;
  labelledBy?: string;
  min?: number;
  max?: number;
  ok?(v: number): boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Math.round(parseDecimal(text) * 1000) / 1000;
    if (Number.isFinite(v) && v >= min && v <= max && (!ok || ok(v))) onCommit(v);
    else setText(String(value));
  };
  return (
    <NumberBox
      id={id}
      className="input mono settings-port"
      min={min}
      max={max}
      step={0.1}
      text={text}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      style={{ width: 88 }}
      onText={setText}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

const EXTENT_SIDES: readonly { key: keyof RobotExtents; label: string }[] = [
  { key: 'front', label: 'Front' },
  { key: 'rear', label: 'Rear' },
  { key: 'left', label: 'Left' },
  { key: 'right', label: 'Right' },
];

/**
 * The default robot's per-side distances from its turning point: four inputs (front, rear, left, and right, in inches).
 * The width and length are their sums.
 */
function ExtentInputs({ ext, onChange }: { ext: RobotExtents; onChange(e: RobotExtents): void }) {
  return (
    <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }} role="group" aria-labelledby="set-robot-ext-label">
      {EXTENT_SIDES.map(({ key, label }) => {
        const other = key === 'front' ? ext.rear : key === 'rear' ? ext.front : key === 'left' ? ext.right : ext.left;
        return (
          <span key={key} className="row" style={{ gap: 6, alignItems: 'center' }}>
            <label id={`set-robot-ext-${key}-label`} htmlFor={`set-robot-ext-${key}`}>
              {label}
            </label>
            <InchInput
              id={`set-robot-ext-${key}`}
              value={ext[key]}
              labelledBy={`set-robot-ext-${key}-label set-robot-ext-unit`}
              min={0}
              max={30}
              // the two sides of an axis must add up to 1 to 40 in, like the width and the length
              ok={(v) => v + other >= 1 && v + other <= 40}
              onCommit={(v) => onChange({ ...ext, [key]: v })}
            />
          </span>
        );
      })}
      <span className="hint" id="set-robot-ext-unit">
        in
      </span>
    </div>
  );
}

function FieldDefaultsCard() {
  const [fd, setFd] = useFieldAppDefaults();
  const seasonPreset = seasonFieldPreset(useActiveSeason().pack);
  const [rawExt, setRawExt] = useAppSetting<unknown>(ROBOT_EXTENTS_SETTING, null);
  const frame = fd.frame ?? 'auto';
  const sizeMode = fd.robotW && fd.robotL ? 'custom' : 'auto';
  const w = fd.robotW ?? DEFAULT_ROBOT_SIZE_IN;
  const l = fd.robotL ?? DEFAULT_ROBOT_SIZE_IN;
  // Per-side distances: used only while they add up to the custom size (appRobotOf reads them the same way), so the
  // box is on while they are stored, also as equal halves.
  const stored = normalizeRobotExtents(rawExt);
  const ext = sizeMode === 'custom' && stored && Math.abs(stored.left + stored.right - w) < 0.01 && Math.abs(stored.front + stored.rear - l) < 0.01 ? stored : undefined;
  const offCenter = !!ext;
  const setSize = (patch: { robotW?: number; robotL?: number }) => {
    if (rawExt != null) setRawExt(null); // a new width or length is a centered box again
    setFd(patch);
  };
  const setExtents = (e: RobotExtents) => {
    setRawExt(e);
    setFd({ robotW: Math.round((e.left + e.right) * 1000) / 1000, robotL: Math.round((e.front + e.rear) * 1000) / 1000 });
  };
  const toggleOffCenter = (on: boolean) => {
    if (on) setExtents({ front: l / 2, rear: l / 2, left: w / 2, right: w / 2 });
    else setRawExt(null);
  };
  const isDefault = !fd.preset && !fd.frame && sizeMode === 'auto';
  return (
    <Card
      id="field"
      title="Field and robot"
      sub="Defaults for every Field card and the Autos & Field page. A field can still override them in its own settings."
      icon={IC.field}
      wide
    >
      <div className="settings-rows">
        <Row
          label="Field drawing"
          hint="The season's field until you choose another one. BIOBUZZ 2026-27 is a built-in drawing measured from the official field CAD (dimensions only; the CAD is not distributed). A season that Kinetic has no drawing for gets Plain tiles, which also suits a practice field."
          htmlFor="set-field-preset"
        >
          <select id="set-field-preset" className="select" style={{ maxWidth: '100%' }} value={fd.preset ?? seasonPreset} onChange={(e) => setFd({ preset: e.target.value === seasonPreset ? undefined : e.target.value })}>
            {FIELD_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === 'plain' ? 'Plain tiles (12 ft, 6 × 6)' : p.name}
              </option>
            ))}
          </select>
        </Row>
        <Row
          label="Field frame"
          hint="Where 0, 0 is on the field when the robot code does not say. Use the FTC field frame for Road Runner, SparkFun OTOS, or SDK AprilTag poses, and Pedro for Pedro Pathing. Code that calls Kinetic.setFieldFrame always wins."
          labelId="set-field-frame-label"
          stack
        >
          <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-field-frame-label" onKeyDown={(e) => rovingKeyDown(e, FIELD_FRAMES, frame, (v) => setFd({ frame: v === 'auto' ? undefined : v }))}>
            {FIELD_FRAMES.map((f, i) => (
              <button
                key={f}
                role="radio"
                aria-checked={frame === f}
                tabIndex={rovingTabIndex(FIELD_FRAMES, frame, i)}
                className={frame === f ? 'active' : ''}
                title={FIELD_FRAME_TEXT[f].title}
                onClick={() => setFd({ frame: f === 'auto' ? undefined : f })}
              >
                {FIELD_FRAME_TEXT[f].label}
              </button>
            ))}
          </div>
        </Row>
        <Row
          label="Robot size"
          hint={
            sizeMode === 'auto'
              ? `The size the robot code publishes (Kinetic.setRobotSize or Kinetic.setRobotExtents, or a route's robot size), else the Auto Builder project's robot (with bumpers), else ${DEFAULT_ROBOT_SIZE_IN} × ${DEFAULT_ROBOT_SIZE_IN} in, the FTC maximum.`
              : offCenter
                ? `Distances in inches from the point the robot turns about (its pose point) to each side; the robot is ${inchesText(w)} × ${inchesText(l)} in. Used when the robot code does not publish its size and there is no Auto Builder project.`
                : 'Width (side to side) by length (front to back), in inches, centered on the pose. Used when the robot code does not publish its size and there is no Auto Builder project.'
          }
          labelId="set-robot-size-label"
          stack
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
            <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <div
                className="seg settings-seg"
                role="radiogroup"
                aria-labelledby="set-robot-size-label"
                onKeyDown={(e) => rovingKeyDown(e, SIZE_MODES, sizeMode, (m) => setSize(m === 'auto' ? { robotW: undefined, robotL: undefined } : { robotW: w, robotL: l }))}
              >
                {SIZE_MODES.map((m, i) => (
                  <button
                    key={m}
                    role="radio"
                    aria-checked={sizeMode === m}
                    tabIndex={rovingTabIndex(SIZE_MODES, sizeMode, i)}
                    className={sizeMode === m ? 'active' : ''}
                    onClick={() => setSize(m === 'auto' ? { robotW: undefined, robotL: undefined } : { robotW: w, robotL: l })}
                  >
                    {m === 'auto' ? 'Automatic' : 'Custom'}
                  </button>
                ))}
              </div>
              {sizeMode === 'custom' && !offCenter && (
                <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                  <InchInput id="set-robot-w" value={w} label="Robot width (in)" onCommit={(v) => setSize({ robotW: v, robotL: l })} />
                  <span aria-hidden="true">×</span>
                  <InchInput id="set-robot-l" value={l} label="Robot length (in)" onCommit={(v) => setSize({ robotW: w, robotL: v })} />
                  <span className="hint">in</span>
                </span>
              )}
            </div>
            {sizeMode === 'custom' && (
              <label className="checkbox" id="set-robot-ext-label">
                <input type="checkbox" checked={offCenter} onChange={(e) => toggleOffCenter(e.target.checked)} />
                The robot turns about a point off its center
              </label>
            )}
            {ext && <ExtentInputs ext={ext} onChange={setExtents} />}
          </div>
        </Row>
      </div>
      <div className="toolbar settings-actions">
        <button
          className="btn"
          disabled={isDefault}
          onClick={() => {
            if (rawExt != null) setRawExt(null);
            setFd({ preset: undefined, frame: undefined, robotW: undefined, robotL: undefined });
          }}
        >
          Reset to defaults
        </button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ season rules

const SEASON_FILTERS = [{ name: 'Season pack', extensions: ['json'] }];
/** At most this many validator errors are listed after a failed import (the rest are counted). */
const MAX_LISTED_ERRORS = 12;

function presetName(id: string): string {
  return FIELD_PRESETS.find((p) => p.id === id)?.name ?? id;
}

/** "Periods: AUTO 30 s, Transition 8 s, and TELEOP 120 s. Cues: …" */
function timingSummary(pack: SeasonPack | null): string {
  const t = seasonTiming(pack);
  const periods = listText(t.periods.map((p) => `${p.label} ${secondsLabel(p.seconds)}`));
  const cues = t.cues.map((c) => `${c.label} (${secondsLabel(c.remainingS)} left in ${t.periods.find((p) => p.id === c.phase)?.label ?? c.phase})`);
  return `Periods: ${periods}.${cues.length ? ` Cues: ${listText(cues)}.` : ''}`;
}

const fileLeaf = (name: string) => name.split(/[\\/]/).pop() ?? name;

/** A team value of the pack: a number field that commits on blur or Enter (empty goes back to the pack's default). */
function ParamInput({ id, value, label, onCommit }: { id: string; value: number | null; label: string; onCommit(v: number | null): void }) {
  const shown = value == null ? '' : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const t = text.trim();
    if (t === '') return onCommit(null);
    const v = parseDecimal(t);
    if (Number.isFinite(v) && v >= 0) onCommit(v);
    else setText(shown);
  };
  return (
    <NumberBox
      id={id}
      className="input mono settings-port"
      min={0}
      text={text}
      placeholder="Not set"
      aria-label={label}
      style={{ width: 96 }}
      onText={setText}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

function SeasonParams({ pack }: { pack: SeasonPack }) {
  const [values, setParam] = useSeasonParams(pack);
  return (
    <div className="settings-rows">
      {pack.params.map((p) => {
        const note = typeof (p as { note?: unknown }).note === 'string' ? ((p as { note?: string }).note as string) : '';
        const kind = p.kind === 'rule' ? `Set by rule${p.rule ? ` ${p.rule}` : ''}.` : 'Measured on your field.';
        const def = p.default == null ? 'No default: estimates that need it say so until you set it.' : `Default ${p.default} ${p.unit}.`;
        return (
          <Row key={p.id} label={p.label} hint={`${note || kind} ${def}`} htmlFor={`set-season-param-${p.id}`}>
            <ParamInput id={`set-season-param-${p.id}`} value={values[p.id] ?? null} label={`${p.label} (${p.unit})`} onCommit={(v) => setParam(p.id, v)} />
            <span className="hint">{p.unit}</span>
          </Row>
        );
      })}
    </div>
  );
}

function SeasonCard() {
  const active = useActiveSeason();
  const shipped = useSeason((s) => s.shipped);
  const imported = useSeason((s) => s.imported);
  const [dir] = useProjectDir();
  const project = useSeason((s) => (s.project && s.project.dir === dir ? s.project : null));
  const [choice] = useAppSetting<unknown>(SEASON_CHOICE_KEY, undefined);
  const [fd] = useFieldAppDefaults();
  const [issue, setIssue] = useState<{ file: string; errors: SeasonError[]; warn: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<SeasonEntry | null>(null);
  // The card shows the files as they are now: read the imported packs and the project's season key again on open.
  useEffect(() => {
    void loadImportedSeasons(true);
    void refreshProjectSeason(dir, true);
  }, [dir]);

  const today = todayIso();
  const pack = active.pack;
  const gap = seasonGapText(active, today);
  const all: SeasonEntry[] = [...shipped, ...imported];
  const autoEntry = shipped.find((e) => e.id === defaultPackId(shipped, today));
  const activeEntry = pack ? all.find((e) => e.pack === pack) ?? null : null;
  const byProject = active.source === 'project';
  const choiceStr = typeof choice === 'string' ? choice : '';
  const selectValue = byProject
    ? (pack?.id ?? SEASON_NONE)
    : choiceStr === SEASON_NONE || all.some((e) => e.pack?.id === choiceStr)
      ? choiceStr
      : '';
  const broken = imported.filter((e) => !e.pack);
  const calc = pack ? scoreCalculatorUrl(pack) : null;
  const comparePreset = project?.fieldPreset ?? fd.preset ?? seasonFieldPreset(pack);
  // Edit a copy starts from the active pack, else the automatic one ("None" is active); an imported pack is edited.
  const editSource = activeEntry ?? autoEntry ?? null;
  const presetMismatch = !!pack?.fieldPreset && pack.fieldPreset !== comparePreset;
  const open = (url: string) => openExternal(url, (e) => notifyError('Could not open the page', e));

  const doImport = async () => {
    setIssue(null);
    let file: { name: string; text: string } | null;
    try {
      file = await openTextFile(SEASON_FILTERS);
    } catch (e) {
      notifyError('Could not open the file', e);
      return;
    }
    if (!file) return;
    const name = fileLeaf(file.name);
    const check = checkSeasonImport(file.text, name.replace(/(\.season)?\.json$/i, '') || 'pack');
    const ok = check.entry.pack;
    if (!ok) {
      setIssue({ file: name, errors: check.entry.errors, warn: false });
      return;
    }
    if (
      check.conflict === 'imported' &&
      !(await askConfirm({
        title: `Replace ${useSeason.getState().imported.find((e) => e.id === ok.id)?.label ?? ok.id}?`,
        message: `You already imported this pack with the id "${ok.id}". Importing ${check.entry.label} from ${name} replaces it, and the old one cannot be brought back.`,
        okLabel: 'Replace',
        focusCancel: true,
      }))
    )
      return;
    setBusy(true);
    try {
      await saveImportedSeason(check.entry);
      if (!byProject) await setSeasonChoice(ok.id);
      notify(byProject ? `Imported ${check.entry.label}.` : `Imported ${check.entry.label} and chose it.`, 'ok');
      if (check.entry.warnings.length) setIssue({ file: name, errors: check.entry.warnings, warn: true });
    } catch (e) {
      notifyError('Could not import the pack', e);
    } finally {
      setBusy(false);
    }
  };

  const doExport = async () => {
    if (!activeEntry?.pack) return;
    try {
      const p = await saveTextFile(`${activeEntry.pack.id}.season.json`, seasonExportText(activeEntry), SEASON_FILTERS, 'application/json');
      if (p) notify(p === 'download' ? 'Downloaded the season pack.' : `Saved ${p}.`, 'ok');
    } catch (e) {
      notifyError('Could not save the season pack', e);
    }
  };

  const doRemove = async (e: SeasonEntry | null) => {
    if (!e || e.origin !== 'imported') return;
    const ok = await askConfirm({
      title: `Remove ${e.label}?`,
      message: isElectron ? 'The pack file moves to the trash. You can import it again later.' : 'The pack is removed from this browser. You can import it again later.',
      okLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    try {
      await removeImportedSeason(e);
      notify(`Removed ${e.label}.`, 'ok');
    } catch (err) {
      notifyError('Could not remove the pack', err);
    }
  };

  const listed = issue ? issue.errors.slice(0, MAX_LISTED_ERRORS) : [];
  return (
    <Card
      id="season"
      title="Season rules"
      sub="The game's match periods, timer cues, and scoring for practice. The Match timer, OpMode Control, Autos & Field, and Auto Builder time the match with them."
      icon={IC.book}
      wide
    >
      <div className="settings-rows">
        <Row
          label="Season"
          hint="Automatic uses the rules for today's date. Kinetic never downloads rules: they change only when you import a season pack or update Kinetic."
          htmlFor="set-season"
        >
          <select id="set-season" className="select" style={{ maxWidth: '100%' }} value={selectValue} disabled={byProject} onChange={(e) => void setSeasonChoice(e.target.value || null)}>
            <option value="">{`Automatic (${autoEntry?.label ?? 'None'})`}</option>
            {all.map((e) =>
              e.pack ? (
                <option key={`${e.origin}:${e.file}`} value={e.pack.id}>
                  {e.origin === 'imported' ? `${e.label} (imported)` : e.label}
                </option>
              ) : (
                <option key={`${e.origin}:${e.file}`} value={`invalid:${e.file}`} disabled>
                  {`${e.label} (has errors)`}
                </option>
              ),
            )}
            <option value={SEASON_NONE}>None (no scoring; standard timings)</option>
          </select>
        </Row>
      </div>
      {byProject && (
        <Callout>
          Set by kinetic.project.json (<span className="mono">&quot;season&quot;: &quot;{active.projectSeason}&quot;</span>). Remove that key from the project to choose here.
        </Callout>
      )}
      {active.projectMissing && (
        <Callout kind="warn">
          kinetic.project.json names the season &quot;{active.projectSeason}&quot;, which is not installed or has errors. Import that pack, or Kinetic uses the choice
          above.
        </Callout>
      )}
      {active.choiceMissing && <Callout kind="warn">The pack you chose is no longer available, so Kinetic uses the automatic pack.</Callout>}
      {gap && <Callout kind="warn">{gap}</Callout>}
      {pack ? (
        <>
          <p className="hint settings-note">
            {sourceLine(pack)}.{' '}
            <button type="button" className="settings-link" onClick={() => open(pack.source.url)}>
              {pack.source.document}
            </button>
            {pack.source.qaUrl && (
              <>
                {' · '}
                <button type="button" className="settings-link" onClick={() => open(pack.source.qaUrl!)}>
                  Q&amp;A
                </button>
              </>
            )}
            {calc && (
              <>
                {' · '}
                <button type="button" className="settings-link" onClick={() => open(calc)}>
                  Open the official Score Calculator
                </button>
              </>
            )}
          </p>
          <p className="hint settings-note">{timingSummary(pack)}</p>
          {isSeasonStale(pack, today) && <Callout kind="warn">{staleHint(pack)}</Callout>}
          {presetMismatch && (
            <Callout kind="warn">
              This pack&apos;s field is {presetName(pack.fieldPreset!)}, and {project?.fieldPreset ? 'kinetic.project.json' : 'Field drawing (above)'} uses{' '}
              {presetName(comparePreset)}. Field zones and rule checks follow the pack&apos;s field.
            </Callout>
          )}
          {!pack.fieldPreset && fieldPreset(comparePreset) && (
            <Callout kind="warn">
              This pack names no field, so Kinetic keeps the {presetName(comparePreset)} field, its zones, and its no-go areas in new Auto Builder projects. For
              another game,{' '}
              {project?.fieldPreset ? (
                <>
                  set <span className="mono">fieldPreset</span> to <span className="mono">plain</span> in kinetic.project.json.
                </>
              ) : (
                <>choose Plain tiles under Field drawing (above).</>
              )}
            </Callout>
          )}
          {pack.params.length > 0 && <SeasonParams pack={pack} />}
        </>
      ) : (
        <p className="hint settings-note">No season rules, so no scoring and the standard timings. {timingSummary(null)}</p>
      )}
      {broken.length > 0 && (
        <Callout kind="warn">
          {listText(broken.map((e) => e.label))} {broken.length === 1 ? 'has' : 'have'} errors and cannot be chosen. Import a fixed copy, or remove{' '}
          {broken.length === 1 ? 'it' : 'them'}.
          <ul className="settings-confirm-list">
            {broken.map((e) => (
              <li key={e.file}>
                {e.label}: <span className="mono">{e.errors[0]?.path || 'file'}</span> {e.errors[0]?.message}
                {e.errors.length > 1 ? ` ${plural(e.errors.length - 1, 'more error')}.` : ''}{' '}
                <button type="button" className="settings-link" aria-label={`Remove ${e.label}`} onClick={() => void doRemove(e)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </Callout>
      )}
      {issue && (
        <Callout kind={issue.warn ? 'warn' : 'err'} role="alert">
          <strong>{issue.warn ? `Imported ${issue.file}, with notes:` : `Could not import ${issue.file}:`}</strong>
          <ul className="settings-confirm-list">
            {listed.map((e, i) => (
              <li key={i}>
                <span className="mono">{e.path || 'file'}</span>: {e.message} {e.fix}
              </li>
            ))}
            {issue.errors.length > listed.length && <li>{`And ${issue.errors.length - listed.length} more.`}</li>}
          </ul>
        </Callout>
      )}
      <div className="toolbar settings-actions">
        <button className="btn" disabled={busy} onClick={() => void doImport()}>
          Import pack…
        </button>
        <button className="btn" disabled={!activeEntry} onClick={() => void doExport()}>
          Export pack…
        </button>
        <button className="btn" disabled={!editSource?.pack} onClick={() => setEditing(editSource)}>
          {editSource?.origin === 'imported' ? 'Edit pack…' : 'Edit a copy…'}
        </button>
        {activeEntry?.origin === 'imported' && (
          <button className="btn ghost" onClick={() => void doRemove(activeEntry)}>
            Remove imported pack
          </button>
        )}
      </div>
      <p className="hint settings-note">
        Scores and estimates in Kinetic are for practice. The referees and the official Score Calculator decide match scores.
      </p>
      {editing && <SeasonEditor entry={editing} byProject={byProject} onClose={() => setEditing(null)} />}
    </Card>
  );
}
