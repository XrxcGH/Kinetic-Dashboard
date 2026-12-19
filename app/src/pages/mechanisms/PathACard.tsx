// Path A of the Mechanisms Save step: write into the starter template (MECHANISM-TOOLS-SPEC §4.2.2 row A, §4.2.5,
// §4.10; item 11 S56, MECH T20).  Mounted once by SaveStep.tsx when the project folder holds the starter template's map
// and the mechanism matches one of its sections.  The decisions are mechanisms/templateWriter.ts (pure); this card shows
// them and runs the same flow as path C: a dry-run preview (with the robot read-back of applied gains, rule 9), "You
// changed this in code: keep yours / use Kinetic's" (rule 3, keep yours by default), the uncommitted-changes warning, a
// backup and a re-check that the file has not changed since the preview (native.source.writeTargets with baseHashes,
// rules 4 and 7).  Only the files the map lists are written; Superstructure, Robot, and new fields are lines to paste.
// A section whose class is gone is offered back with an exclusive create (rule 2).  ENABLED starts off: the student
// turns the mechanism on.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import type { TargetEdit, TargetEditResult } from '@shared/ipc';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { Icon, type IconName } from '../../components/icons';
import { ipcErrorText, native } from '../../lib/ipc';
import { listText, plural } from '../../lib/text';
import { templateSetpointNames } from '../../mechanisms/codegen';
import { addedLines, baseHashesOf, gitWarning, projectPath } from '../../mechanisms/ownership';
import {
  classPasteLines,
  enabledProbe,
  pasteText,
  pathAEdits,
  pathAOutcome,
  pathAOutput,
  pathAPreviewRows,
  pathASavedOf,
  planTemplateClass,
  planValues,
  templateClassFile,
  templateMapNotice,
  type PathARowStatus,
  type PathASaved,
  type SectionMatch,
  type TemplateMapRead,
} from '../../mechanisms/templateWriter';
import type { KineticMechanism, MechOutput } from '../../mechanisms/types';

const CATALOG_MOTORS = parseMotorCatalog(catalogJson).motors;

type Level = 'ok' | 'warn' | 'block' | 'todo';
const LEVEL_ICON: Record<Level, IconName> = { ok: 'check', warn: 'alert', block: 'stopSign', todo: 'clock' };
const LEVEL_WORD: Record<Level, string> = { ok: 'Done:', warn: 'Check:', block: 'Blocked:', todo: 'To do:' };

function Line({ level, children }: { level: Level; children: ReactNode }) {
  return (
    <li className={`mx-check-line mx-save-${level}`}>
      <span className="mx-save-line-icon" role="img" aria-label={LEVEL_WORD[level]}>
        <Icon name={LEVEL_ICON[level]} size={14} />
      </span>
      <span>{children}</span>
    </li>
  );
}

const STATUS: Record<PathARowStatus, { word: string; icon: IconName; level: Level }> = {
  ok: { word: 'Changes', icon: 'pencil', level: 'ok' },
  unchanged: { word: 'Same', icon: 'check', level: 'ok' },
  yoursChanged: { word: 'You changed it', icon: 'alert', level: 'warn' },
  manual: { word: 'Type it yourself', icon: 'alert', level: 'warn' },
  reference: { word: 'Uses a constant', icon: 'alert', level: 'warn' },
  missing: { word: 'Not found', icon: 'stopSign', level: 'block' },
  stale: { word: 'Changed since the preview', icon: 'alert', level: 'warn' },
  invalid: { word: 'Out of range', icon: 'stopSign', level: 'block' },
  needsYou: { word: 'Type it yourself', icon: 'alert', level: 'warn' },
};

const errText = (e: unknown) => ipcErrorText(e);

async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify(`Copied ${what}.`, 'ok', { timeoutMs: 2500 });
  } catch {
    notify('Could not copy: the clipboard is not available here.', 'err');
  }
}

interface Preview {
  edits: TargetEdit[];
  results: TargetEditResult[];
  /** ENABLED as the code has it ("true", "false"), from the write or a read-only probe. */
  enabledNow: string | null;
  git: string | null;
}

interface ClassCheck {
  /** subsystems/mechanisms/<Section>.java is there (null while checking). */
  exists: boolean | null;
  /** Helper classes the created class needs that are missing. */
  missingNeeds: string[];
}

export interface PathACardProps {
  name: string;
  kinetic: KineticMechanism;
  read: TemplateMapRead;
  match: SectionMatch;
  projectDir: string;
  /** One sentence when the Save step's checks block a write (null when it may write). */
  blocked: string | null;
  /** Rule 9: reads applied gains back from the robot; false when one changed there and the student must pick first. */
  beforeWrite: () => Promise<boolean>;
  onWritten: (out: MechOutput, written: string[]) => Promise<void>;
}

export function PathACard({ name, kinetic, read, match, projectDir, blocked, beforeWrite, onWritten }: PathACardProps) {
  const id = useId();
  const { section } = match;
  const plan = useMemo(() => planValues(name, kinetic, match, read, { motors: CATALOG_MOTORS }), [name, kinetic, match, read]);
  const saved = pathASavedOf(kinetic.output);
  const lastWritten = saved && saved.section === section ? saved.lastWritten : {};
  const [enable, setEnable] = useState(false);
  const [useKinetic, setUseKinetic] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ lines: string[]; backups: string[] } | null>(null);
  const [cls, setCls] = useState<ClassCheck>({ exists: null, missingNeeds: [] });
  const [clsShown, setClsShown] = useState(false);
  const [clsDone, setClsDone] = useState<string | null>(null);
  const created = useMemo(() => planTemplateClass(match, read), [match, read]);
  const classFile = templateClassFile(match);
  const toWrite = plan.rows.filter((r) => r.status === 'write').length;
  const needYou = plan.rows.length - toWrite;
  const notice = templateMapNotice(read);
  const constants = `RobotConstants.Mechanisms.${section}`;

  // any edit of the setup or of the choices makes the preview stale
  useEffect(() => {
    setPreview(null);
  }, [plan, enable]);

  // is the section's class there?  (rule 2: offered back only when it is gone)
  useEffect(() => {
    let live = true;
    setCls({ exists: null, missingNeeds: [] });
    void (async () => {
      const exists = await native.fs.exists(projectPath(projectDir, classFile)).catch(() => true);
      const missingNeeds: string[] = [];
      if (!exists && created.ok) {
        for (const f of created.needs) if (!(await native.fs.exists(projectPath(projectDir, f)).catch(() => true))) missingNeeds.push(f);
      }
      if (live) setCls({ exists, missingNeeds });
    })();
    return () => {
      live = false;
    };
  }, [projectDir, classFile, created, clsDone]);

  const editsFor = (choice: Record<string, boolean>) => pathAEdits(plan, { enable, lastWritten, useKinetic: choice });

  async function previewWrite(choice: Record<string, boolean> = useKinetic) {
    setBusy('Reading your code…');
    setError(null);
    setDone(null);
    try {
      await beforeWrite(); // shows the read-back rows; the write checks again
      const edits = editsFor(choice);
      const probe = enable ? null : enabledProbe(plan);
      const all = probe ? [...edits, probe] : edits;
      const res = all.length ? await native.source.writeTargets(projectDir, all, true) : [];
      const results = res.slice(0, edits.length);
      const enabledResult = probe ? res[edits.length] : results.find((r) => r.id === plan.enabled?.id);
      let git: string | null = null;
      for (const f of match.files) {
        git = gitWarning(await native.git.status(projectDir, f).catch(() => null), f);
        if (git) break;
      }
      setPreview({ edits, results, enabledNow: enabledResult?.current?.trim() ?? null, git });
    } catch (e) {
      setError(`Could not read your code: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function write() {
    if (!preview || blocked) return;
    if (!(await beforeWrite())) {
      setError('A value changed on the robot since Kinetic applied it. Pick which one to write under Read back from the robot, then preview again.');
      return;
    }
    if (preview.git && preview.results.some((r) => r.status === 'ok')) {
      const ok = await askConfirm({ title: 'Write to a file with uncommitted changes?', message: preview.git, okLabel: 'Write the values' });
      if (!ok) return;
    }
    setBusy('Writing the values…');
    setError(null);
    try {
      const edits = editsFor(useKinetic);
      const results = await native.source.writeTargets(projectDir, edits, false, { baseHashes: baseHashesOf(preview.results) });
      const w = pathAOutcome(edits, results, lastWritten);
      if (w.stale) {
        setError('RobotConstants.java changed since the preview, so nothing was written. Look at the new preview, then write again.');
        await previewWrite();
        return;
      }
      setPreview({ ...preview, edits, results });
      const lines = [
        w.written.length ? `Wrote ${plural(w.written.length, 'value')} in ${constants}.` : `${constants} already had these values.`,
        ...(w.kept.length ? [`Kept your ${plural(w.kept.length, 'value')}: ${listText(w.kept.map((k) => k.split('.').pop() ?? k))}.`] : []),
      ];
      setDone({ lines, backups: w.backups });
      const keep: PathASaved = { section, templateVersion: read.templateVersion, file: match.constantsFile, lastWritten: w.lastWritten };
      await onWritten(pathAOutput(kinetic.output, keep), w.written.length ? [`${plural(w.written.length, 'value')} in RobotConstants.java`] : []);
    } catch (e) {
      setError(`Could not write the values: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function createClass() {
    if (!created.ok) return;
    setBusy('Creating the file…');
    setError(null);
    try {
      const res = await native.source.createFile(projectPath(projectDir, created.file), created.text);
      if (!res.created) {
        setError(`${section}.java is already there. Kinetic never replaces a file.`);
      } else {
        setClsDone(`Created ${created.file} (${addedLines(created.text).length} lines).`);
        setClsShown(false);
      }
    } catch (e) {
      setError(`Could not create the file: ${errText(e)}`);
    } finally {
      setBusy(null);
    }
  }

  const rows = preview ? pathAPreviewRows(plan, preview.edits, preview.results) : [];
  const changed = rows.filter((r) => r.status !== 'unchanged');
  const same = rows.length - changed.length;
  const canWrite = !!preview && preview.results.some((r) => r.status === 'ok' || r.status === 'unchanged');
  const enabledOn = preview?.enabledNow === 'true';
  const firstSetpoint = templateSetpointNames(section, match.entries.map((e) => e.member))[0] ?? null;
  const classLines = created.ok ? classPasteLines(section, created.packageName, firstSetpoint) : [];

  return (
    <section className="mx-card mx-patha" aria-labelledby={`${id}-title`} data-mech-patha>
      <h3 className="mx-card-title" id={`${id}-title`}>
        Write into the starter template
      </h3>
      <p className="mx-save-file">
        <Icon name="file" size={14} />
        <span className="mono mx-save-path">{match.constantsFile}</span>
      </p>
      <ul className="mx-checks">
        <Line level={toWrite ? 'ok' : 'warn'}>
          {toWrite ? `${plural(toWrite, 'value')} go${toWrite === 1 ? 'es' : ''} into ${constants}, in place.` : `Kinetic has no value to write into ${constants} yet.`}
        </Line>
        {needYou > 0 && <Line level="warn">{`${needYou === 1 ? 'One value needs' : `${needYou} values need`} you; the preview shows what to type.`}</Line>}
        {plan.notes.map((n) => (
          <Line key={n} level="warn">
            {n}
          </Line>
        ))}
        {notice && <Line level="warn">{notice}</Line>}
      </ul>

      {plan.enabled &&
        (enabledOn ? (
          <ul className="mx-checks">
            <Line level="ok">{`${section} is on in your code (ENABLED = true).`}</Line>
          </ul>
        ) : (
          <label className="mx-check">
            <input type="checkbox" checked={enable} onChange={(e) => setEnable(e.target.checked)} disabled={!!busy} data-patha-enable />
            <span>
              Turn {section} on (ENABLED = true). Robot builds it at INIT only when it is on.
            </span>
          </label>
        ))}

      {cls.exists === false && (
        <>
          <p className="mx-callout mx-callout-warn" role="status">
            <Icon name="alert" size={16} />
            <span>
              {!created.ok
                ? created.error
                : cls.missingNeeds.length
                  ? `${section}.java is missing, and Kinetic cannot create it without ${listText(cls.missingNeeds.map((f) => f.split('/').pop() ?? f))}.`
                  : `${section}.java is missing from subsystems/mechanisms. Kinetic can create it from the starter template's map.`}
            </span>
          </p>
          {created.ok && !cls.missingNeeds.length && (
            <>
              {clsShown && (
                <pre className="mx-save-code" tabIndex={0} aria-label={`${section}.java`} data-patha-class>
                  {created.text}
                </pre>
              )}
              <div className="mx-actions">
                {!clsShown ? (
                  <button type="button" className="btn small" onClick={() => setClsShown(true)} disabled={!!busy}>
                    <Icon name="eye" size={14} /> Preview {section}.java
                  </button>
                ) : (
                  <button type="button" className="btn primary small" onClick={() => void createClass()} disabled={!!busy} data-patha-create>
                    <Icon name="file" size={14} /> Create {section}.java
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {clsDone && (
        <>
          <ul className="mx-checks" role="status">
            <Line level="ok">{clsDone}</Line>
            <Line level="todo">Kinetic does not edit Robot or Superstructure. If you took {section} out of them, paste these lines back.</Line>
          </ul>
          <pre className="mx-save-code" tabIndex={0} aria-label="Lines to paste into your robot code">
            {pasteText(classLines)}
          </pre>
        </>
      )}

      {plan.paste.length > 0 && (
        <>
          <p className="mx-note">
            <Icon name="info" size={14} />
            <span>Kinetic adds no field and renames nothing. Paste these lines where each comment says.</span>
          </p>
          <pre className="mx-save-code" tabIndex={0} aria-label="Lines to paste" data-patha-paste>
            {pasteText(plan.paste)}
          </pre>
          <div className="mx-actions">
            <button type="button" className="btn small" onClick={() => void copyText(pasteText(plan.paste), 'the lines to paste')}>
              <Icon name="copy" size={14} /> Copy the lines
            </button>
          </div>
        </>
      )}

      {preview && (
        <>
          {preview.git && (
            <p className="mx-callout mx-callout-warn" role="status">
              <Icon name="alert" size={16} />
              <span>{preview.git}</span>
            </p>
          )}
          {same > 0 && (
            <p className="mx-note">
              <Icon name="check" size={14} />
              <span>{same === 1 ? 'One value is' : `${same} values are`} already the same.</span>
            </p>
          )}
          {changed.length > 0 && (
            <div className="mx-table-wrap" tabIndex={0} role="region" aria-label={`Changes to ${constants}`}>
              <table className="mx-table" data-patha-rows>
                <thead>
                  <tr>
                    <th scope="col">Value</th>
                    <th scope="col">Units</th>
                    <th scope="col">In your code</th>
                    <th scope="col">Kinetic&rsquo;s</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {changed.map((r) => {
                    const st = STATUS[r.status];
                    return (
                      <tr key={r.id}>
                        <th scope="row">{r.label}</th>
                        <td className="mono">{r.units || '—'}</td>
                        <td className="mono">{r.code ?? '—'}</td>
                        <td className="mono">{r.kinetic}</td>
                        <td>
                          <span className={`mx-save-status mx-save-${st.level}`}>
                            <Icon name={st.icon} size={13} /> {st.word}
                          </span>
                          {r.message && <p className="mx-save-msg">{r.message}</p>}
                          {r.status === 'yoursChanged' && (
                            <label className="mx-check">
                              <input
                                type="checkbox"
                                checked={!!useKinetic[r.id]}
                                onChange={(ev) => {
                                  const next = { ...useKinetic, [r.id]: ev.target.checked };
                                  setUseKinetic(next);
                                  void previewWrite(next);
                                }}
                                disabled={!!busy}
                              />
                              <span>Use Kinetic&rsquo;s {r.kinetic}</span>
                            </label>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {blocked && (
        <p className="mx-note" role="status">
          <Icon name="info" size={14} />
          <span>{blocked}</span>
        </p>
      )}
      <div className="mx-actions">
        <button type="button" className={`btn small${preview ? '' : ' primary'}`} onClick={() => void previewWrite()} disabled={!!busy || !!blocked} data-patha-preview>
          <Icon name="eye" size={14} /> {preview ? 'Preview again' : 'Preview the changes'}
        </button>
        {preview && (
          <button type="button" className="btn primary small" onClick={() => void write()} disabled={!!busy || !!blocked || !canWrite} data-patha-write>
            <Icon name="pencil" size={14} /> Write the values
          </button>
        )}
        {preview && (
          <button type="button" className="btn ghost small" onClick={() => setPreview(null)} disabled={!!busy}>
            Cancel
          </button>
        )}
      </div>

      {done && (
        <ul className="mx-checks" role="status" aria-label="What was written" data-patha-done>
          {done.lines.map((l) => (
            <Line key={l} level="ok">
              {l}
            </Line>
          ))}
          {done.backups.map((b) => (
            <Line key={b} level="ok">
              A copy of the file before the change is in <span className="mono mx-save-path">{b}</span>.
            </Line>
          ))}
        </ul>
      )}
      {busy && (
        <p className="mx-note" role="status">
          <Icon name="clock" size={14} />
          <span>{busy}</span>
        </p>
      )}
      {error && (
        <p className="mx-note mx-note-err" role="alert">
          <Icon name="stopSign" size={14} />
          <span>{error}</span>
        </p>
      )}
    </section>
  );
}
