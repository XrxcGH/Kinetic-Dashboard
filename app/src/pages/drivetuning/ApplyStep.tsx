// Drive Tuning, step 3: Apply (item 7 plan S11d; DRIVE-TUNING-SPEC §5.6).  Each accepted value with its target, when it
// takes effect (in words), and what the robot and the code hold.  Update on robot applies the live values and reads them
// back ("changed outside Kinetic" when the robot holds something other than what Kinetic applied last; "not saved" until
// the value is in the code).  Values that take effect on a rebuild get Rebuild now.  Write to code shows one diff of
// every change first (a value changed by hand since Kinetic wrote it keeps yours unless you choose Kinetic's), copies
// each file, and writes; the Kinetic follower's values go into kinetic.project.json through the Auto Builder.  Build &
// deploy is the Code & Deploy flow; on the simulator it is not needed.
import { useMemo, useState } from 'react';
import type { TargetEditResult } from '@shared/ipc';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { isElectron, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { errorText } from '../../lib/text';
import { testSession, useTestSession } from '../../robot/testSession';
import { TEST_LABELS } from '../../tuning/drive/order';
import { targetsFor, toTestValueTarget, type DriveTarget } from '../../tuning/drive/targetMap';
import {
  APPLIES_SHORT,
  APPLIES_WORDS,
  changedOutside,
  changeText,
  commentFor,
  factoryProblem,
  followerFactory,
  getProjectValue,
  isProjectJson,
  parseCurrent,
  sameValue,
  targetEdit,
  TEAM_FOLLOWER_PROFILES,
  targetKey,
  targetsForKey,
  valueText,
  WRITE_STATUS_WORDS,
  type ProjectValue,
} from './applyModel';
import { useSimulator, useTargets } from './driveData';
import { drivePage, useDrivePage, type AcceptedValue } from './pageStore';
import type { DriveGate } from './pageState';
import { writeProjectValues } from './projectWrite';
import { profileTargets } from './setupModel';

interface Row {
  value: AcceptedValue;
  target: DriveTarget | null;
}

export function ApplyStep({ gate, testActive }: { gate: DriveGate; testActive: boolean }) {
  const state = useDrivePage((s) => s);
  const targets = useTargets();
  const simulator = useSimulator();
  const rebuilding = useTestSession((s) => s.rebuilding);
  const [busy, setBusy] = useState<'' | 'live' | 'read' | 'preview' | 'write' | 'rebuild'>('');
  const [preview, setPreview] = useState<TargetEditResult[] | null>(null);
  const [ownership, setOwnership] = useState<Record<string, 'keepYours' | 'useKinetic'>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The factory Rebuild now uses: the one typed on Setup, else Kinetic's suggestion from the code (Pedro Pathing 3 and
  // 2.x createFollower, Road Runner 1.0 new MecanumDrive or TankDrive; applyModel.ts followerFactory).
  const guess = useMemo(() => followerFactory(state.profile, state.setup?.drive ?? 'mecanum', targets, state.project?.detect.anchors), [state.profile, state.setup?.drive, targets, state.project]);
  const [factory, setFactory] = useState(() => state.setup?.followerFactory || guess.factory);
  const teamFollower = !!state.profile && TEAM_FOLLOWER_PROFILES.includes(state.profile);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    for (const v of Object.values(state.acceptedValues)) {
      const ts = targetsForKey(targets, v.key);
      if (!ts.length) out.push({ value: v, target: null });
      for (const t of ts) out.push({ value: v, target: t });
    }
    return out;
  }, [state.acceptedValues, targets]);

  // Keys the profile has a setting for that Kinetic did not find in the code (no project read, or not in it).
  const notFound = useMemo(() => {
    // Pedro 2.x: only the detected (or picked) sub-mode's members (pedro2TargetsForMode).
    const list = profileTargets(state.profile, state.setup, state.project?.template);
    if (!list.length) return new Set<string>();
    const all = targetsFor(list, { drive: state.setup?.drive, localizer: state.setup?.localizer }).filter((t) => !t.readOnly);
    return new Set(all.map(targetKey));
  }, [state.profile, state.setup, state.project?.template]);

  const liveRows = rows.filter((r) => r.target && toTestValueTarget(r.target));
  const javaRows = rows.filter((r) => r.target && !isProjectJson(r.target) && !r.target.advisory);
  const jsonRows = rows.filter((r) => r.target && isProjectJson(r.target));
  const needsRebuild = liveRows.some((r) => r.target!.applies === 'rebuild' && state.targetLog[r.target!.id]?.liveApplied !== undefined);
  const canLive = gate.ready && !testActive;
  const dir = state.project?.dir ?? '';
  const canWrite = isElectron && !!dir && !testActive;

  const edits = () =>
    javaRows
      .map((r) => {
        const t = r.target!;
        const log = state.targetLog[t.id];
        return targetEdit(t, r.value.value, {
          lastWritten: log?.lastWritten,
          comment: commentFor(r.value.source ?? TEST_LABELS[r.value.test], new Date(r.value.time), r.value.r2),
          ownership: ownership[t.id] ?? 'keepYours',
        });
      })
      .filter((e): e is NonNullable<typeof e> => !!e && !/\{/.test(e.file));

  const updateLive = async () => {
    setBusy('live');
    const errs: Record<string, string> = {};
    let n = 0;
    for (const r of liveRows) {
      const t = r.target!;
      const tv = toTestValueTarget(t)!;
      try {
        if (state.targetLog[t.id]?.liveBefore === undefined) {
          const before = await testSession.read(tv, 'drive').catch(() => null);
          if (before && before.error == null) drivePage.logTarget(t.id, { liveBefore: before.readBack });
        }
        const res = await testSession.apply(tv, r.value.value, 'drive');
        if (res.error) throw new Error(res.error);
        drivePage.logTarget(t.id, { liveApplied: r.value.value, readBack: res.readBack, liveTime: Date.now() });
        n++;
      } catch (e) {
        errs[t.id] = errorText(e);
      }
    }
    setErrors(errs);
    if (n) drivePage.update({ applied: true, applyTime: Date.now() }, testActive);
    notify(n ? `Updated ${n === 1 ? 'one value' : `${n} values`} on the robot.` : 'Nothing was updated on the robot.', n ? 'ok' : 'warn', { timeoutMs: 3000 });
    setBusy('');
  };

  const readBack = async () => {
    setBusy('read');
    for (const r of liveRows) {
      const t = r.target!;
      try {
        const res = await testSession.read(toTestValueTarget(t)!, 'drive');
        drivePage.logTarget(t.id, { readBack: res.readBack });
      } catch (e) {
        setErrors((x) => ({ ...x, [t.id]: errorText(e) }));
      }
    }
    setBusy('');
  };

  const rebuild = async () => {
    setBusy('rebuild');
    try {
      await testSession.rebuild(factory.trim());
      notify('The robot rebuilt your follower with the new values.', 'ok', { timeoutMs: 3000 });
    } catch (e) {
      notify(`Rebuild failed: ${errorText(e)}`, 'err');
    }
    setBusy('');
  };

  const doPreview = async () => {
    setBusy('preview');
    try {
      const list = edits();
      setPreview(list.length ? await native.source.writeTargets(dir, list, true) : []);
    } catch (e) {
      notify(`Could not read your code: ${errorText(e)}`, 'err');
    }
    setBusy('');
  };

  const doWrite = async () => {
    if (!preview) return;
    setBusy('write');
    let written = 0;
    // values that changed a file (status ok, or a kinetic.project.json value); "unchanged" ones were already there
    let changed = 0;
    try {
      const list = edits();
      const baseHashes: Record<string, string> = {};
      for (const r of preview) if (r.baseHash) baseHashes[r.file] = r.baseHash;
      const results = list.length ? await native.source.writeTargets(dir, list, false, { baseHashes }) : [];
      const now = Date.now();
      const codeValues = { ...useDrivePage.getState().codeValues };
      for (const res of results) {
        const t = targets.find((x) => x.id === res.id);
        const row = javaRows.find((r) => r.target!.id === res.id);
        if (!t || !row) continue;
        if (res.status === 'ok' || res.status === 'unchanged') {
          const before = preview.find((p) => p.id === res.id);
          drivePage.logTarget(t.id, {
            lastWritten: row.value.value,
            codeBefore: parseCurrent(before?.current, t),
            writtenTime: now,
            where: res.line ? `${res.file.replace(/\\/g, '/').split('/').slice(-1)[0]}:${res.line}` : undefined,
            backup: res.backupInfo?.backup ?? res.backup,
          });
          codeValues[t.id] = row.value.value;
          written++;
          if (res.status === 'ok') changed++;
        }
      }
      if (results.some((r) => r.status === 'stale')) notify('A file changed since the preview, so it was not written. Preview again, then write.', 'warn');
      if (jsonRows.length) {
        const values: ProjectValue[] = jsonRows.map((r) => ({ path: r.target!.classChain, key: r.target!.member, value: r.value.value, provenance: r.target!.provenance }));
        const before = state.project?.projectJson ?? null;
        const saved = await writeProjectValues(state.project?.projectJsonFolder ?? null, values);
        for (const r of jsonRows) {
          const t = r.target!;
          const prev = before ? (getProjectValue(before, t.classChain, t.member) as number | string | boolean | undefined) : undefined;
          drivePage.logTarget(t.id, { lastWritten: r.value.value, codeBefore: prev, writtenTime: now, where: `kinetic.project.json: ${[...t.classChain, t.member].join('.')}` });
          codeValues[t.id] = r.value.value;
          written++;
          changed++;
        }
        if (state.project) useDrivePage.setState({ project: { ...state.project, projectJson: saved } });
      }
      useDrivePage.setState({ codeValues });
      if (written) drivePage.update({ applied: true, applyTime: now, deployed: false }, testActive);
      const kept = results.filter((r) => r.status === 'yoursChanged').length;
      const keptText = kept ? ` Kept ${kept === 1 ? 'the value' : `the ${kept} values`} you changed in code.` : '';
      notify(
        (changed ? `Wrote ${changed === 1 ? 'one value' : `${changed} values`} to your code.` : written ? 'Your code already had these values.' : 'Nothing was written.') + keptText,
        written || kept ? 'ok' : 'warn',
        { timeoutMs: 3000 },
      );
      setPreview(null);
    } catch (e) {
      notify(`Could not write: ${errorText(e)}`, 'err');
    }
    setBusy('');
  };

  return (
    <div className="dt-step-body fade-in" data-step-body="apply">
      <h2 className="dt-body-title">Apply</h2>
      <p className="dt-body-hint">Update the values on the robot, write them to the code, then build and deploy.</p>

      <section className="dt-card" aria-label="Accepted values">
        <h3 className="dt-card-title">Accepted values</h3>
        {rows.length === 0 ? (
          <p className="dt-small-note">No values yet. Accept values on Run tests first.</p>
        ) : (
          <div className="table-box dt-table-box">
            <table className="table dt-table dt-table-stack">
              <thead>
                <tr>
                  <th scope="col">Value</th>
                  <th scope="col">New</th>
                  <th scope="col">In code</th>
                  <th scope="col">On robot</th>
                  <th scope="col">Takes effect</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const t = r.target;
                  const log = t ? state.targetLog[t.id] : undefined;
                  const code = t ? state.codeValues[t.id] : undefined;
                  const outside = !!log && changedOutside(log.readBack, log.liveApplied);
                  const notSaved = !!t && log?.liveApplied !== undefined && !sameValue(log.lastWritten, r.value.value) && !t.advisory;
                  const err = t ? errors[t.id] : undefined;
                  return (
                    <tr key={`${r.value.key}:${t?.id ?? 'none'}`}>
                      <td>
                        <span className="dt-value-label">{t?.label ?? r.value.label}</span>
                        <span className="dt-estimator">{r.value.source ?? TEST_LABELS[r.value.test]}</span>
                      </td>
                      <td className="mono" data-label="New">
                        {valueText(r.value.value)} <span className="dt-units">{r.value.units}</span>
                      </td>
                      <td className="mono" data-label="In code">
                        {valueText(code)} {code !== undefined && <span className="dt-estimator">{changeText(code, r.value.value)}</span>}
                      </td>
                      <td data-label="On robot">
                        {log?.readBack !== undefined ? <span className="mono">{valueText(log.readBack)}</span> : <span className="dt-estimator">{'—'}</span>}
                        <span className="dt-badges">
                          {outside && (
                            <span className="badge warn">
                              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={12} />
                              Changed outside Kinetic
                            </span>
                          )}
                          {notSaved && (
                            <span className="badge info">
                              <LineIcon className="dt-ic" d={LINE_ICONS.save} size={12} />
                              Not saved
                            </span>
                          )}
                        </span>
                        {err && <span className="dt-estimator dt-err-text">{err}</span>}
                      </td>
                      <td data-label="Takes effect">
                        {t ? (
                          <>
                            <span className="dt-value-label">{APPLIES_SHORT[t.applies]}</span>
                            <span className="dt-estimator">{APPLIES_WORDS[t.applies]}</span>
                          </>
                        ) : (
                          <span className="dt-estimator">
                            {notFound.has(r.value.key)
                              ? state.project
                                ? 'Kinetic did not find where your code sets this: set it by hand.'
                                : 'Read your project folder in Setup so Kinetic can find where your code sets this.'
                              : 'No place for it in this library: kept for reference.'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="dt-card" aria-label="On the robot">
        <h3 className="dt-card-title">1. Update on the robot</h3>
        <p className="dt-small-note">Kinetic applies each value to the running robot, then reads it back. Values that take effect later say when.</p>
        <div className="dt-actions">
          <button type="button" className="btn small primary" disabled={!canLive || !liveRows.length || !!busy} onClick={() => void updateLive()} data-apply-live>
            <LineIcon className="dt-ic" d={LINE_ICONS.upload} size={14} />
            {busy === 'live' ? 'Updating…' : 'Update on robot'}
          </button>
          <button type="button" className="btn small ghost" disabled={!canLive || !liveRows.length || !!busy} onClick={() => void readBack()}>
            <LineIcon className="dt-ic" d={LINE_ICONS.download} size={14} />
            {busy === 'read' ? 'Reading…' : 'Read back'}
          </button>
        </div>
        {!gate.ready && <p className="dt-small-note">{gate.text}</p>}
        {!liveRows.length && rows.length > 0 && <p className="dt-small-note">None of these values can change on the running robot.</p>}
        {(needsRebuild || teamFollower) && (
          <>
            <div className="dt-rebuild" data-rebuild>
              <label className="dt-field">
                <span>Follower factory (package.Class#method or new package.Class)</span>
                <input className="input small mono" value={factory} onChange={(e) => setFactory(e.target.value)} spellCheck={false} />
              </label>
              <button type="button" className="btn small" disabled={!canLive || !!factoryProblem(factory) || rebuilding || !!busy} onClick={() => void rebuild()}>
                <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
                {rebuilding || busy === 'rebuild' ? 'Rebuilding…' : 'Rebuild now'}
              </button>
            </div>
            <p className="dt-small-note" data-rebuild-note>
              {needsRebuild ? 'Some values take effect only after Rebuild now. ' : 'Runs that go through your own follower or drive use the one Rebuild now builds. '}
              {guess.text}
            </p>
          </>
        )}
      </section>

      <section className="dt-card" aria-label="Write to code">
        <h3 className="dt-card-title">2. Write to your code</h3>
        {!isElectron ? (
          <p className="dt-small-note">Writing to your code needs the Kinetic desktop app. Until the values are in your code, the robot goes back to the old ones when it restarts.</p>
        ) : !dir ? (
          <p className="dt-small-note">Read your project in Setup first.</p>
        ) : (
          <>
            <p className="dt-small-note">One diff of every change first; Kinetic copies each file before it writes.{jsonRows.length ? ' The Kinetic follower values go into kinetic.project.json through the Auto Builder.' : ''}</p>
            <div className="dt-actions">
              <button type="button" className="btn small" disabled={!canWrite || !!busy || (!javaRows.length && !jsonRows.length)} onClick={() => void doPreview()} data-preview>
                <LineIcon className="dt-ic" d={LINE_ICONS.search} size={14} />
                {busy === 'preview' ? 'Reading…' : 'Preview the changes'}
              </button>
              <button type="button" className="btn small primary" disabled={!canWrite || !!busy || !preview} onClick={() => void doWrite()}>
                <LineIcon className="dt-ic" d={LINE_ICONS.save} size={14} />
                {busy === 'write' ? 'Writing…' : 'Write to code'}
              </button>
            </div>
          </>
        )}
        {preview && (
          <ul className="dt-diff" aria-label="Code changes" data-diff>
            {preview.map((r) => {
              const t = targets.find((x) => x.id === r.id);
              return (
                <li key={r.id} className="dt-diff-item">
                  <div className="dt-diff-head">
                    <span className="dt-value-label">{t?.label ?? r.field}</span>
                    <span className={`badge ${r.status === 'ok' ? 'info' : r.status === 'unchanged' ? 'ok' : 'warn'}`}>{WRITE_STATUS_WORDS[r.status]}</span>
                    <span className="dt-where">
                      {r.file.replace(/\\/g, '/').split('/').slice(-1)[0]}
                      {r.line ? `:${r.line}` : ''}
                    </span>
                  </div>
                  {r.status === 'ok' && r.before !== r.after && (
                    <>
                      <div className="diff-before">{r.before}</div>
                      <div className="diff-after">{r.after}</div>
                    </>
                  )}
                  {r.status === 'manual' && r.manualText && <div className="diff-after">{r.manualText}</div>}
                  {r.error && <p className="dt-small-note">{r.error}</p>}
                  {r.status === 'yoursChanged' && t && (
                    <fieldset className="dt-ownership">
                      <legend className="dt-legend">Your code has {r.current} now</legend>
                      <label className="dt-checkline">
                        <input type="radio" name={`own-${r.id}`} checked={(ownership[t.id] ?? 'keepYours') === 'keepYours'} onChange={() => setOwnership({ ...ownership, [t.id]: 'keepYours' })} />
                        <span>Keep yours</span>
                      </label>
                      <label className="dt-checkline">
                        <input type="radio" name={`own-${r.id}`} checked={ownership[t.id] === 'useKinetic'} onChange={() => setOwnership({ ...ownership, [t.id]: 'useKinetic' })} />
                        <span>Use Kinetic&rsquo;s value</span>
                      </label>
                    </fieldset>
                  )}
                </li>
              );
            })}
            {jsonRows.map((r) => (
              <li key={r.target!.id} className="dt-diff-item">
                <div className="dt-diff-head">
                  <span className="dt-value-label">{r.target!.label ?? r.target!.member}</span>
                  <span className="badge info">Ready to write</span>
                  <span className="dt-where">kinetic.project.json</span>
                </div>
                <div className="diff-before">
                  {[...r.target!.classChain, r.target!.member].join('.')}: {valueText(state.codeValues[r.target!.id])}
                </div>
                <div className="diff-after">
                  {[...r.target!.classChain, r.target!.member].join('.')}: {valueText(r.value.value)}
                </div>
              </li>
            ))}
            {preview.length === 0 && jsonRows.length === 0 && <li className="dt-small-note">Nothing to write to Java files.</li>}
          </ul>
        )}
      </section>

      <section className="dt-card" aria-label="Build and deploy">
        <h3 className="dt-card-title">3. Build and deploy</h3>
        {simulator ? (
          <p className="dt-inline-note" data-deploy-sim>
            <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
            Deploy: simulator, not needed. The simulator builds your code itself when it starts.
          </p>
        ) : (
          <>
            <p className="dt-small-note">Source-only values and anything written while the robot ran the old code take effect after you build and deploy on the Code &amp; Deploy page.</p>
            <div className="dt-actions">
              <button type="button" className="btn small" onClick={() => navigate('code')}>
                <LineIcon className="dt-ic" d={LINE_ICONS.code} size={14} />
                Open Code &amp; Deploy
              </button>
              <button type="button" className="btn small ghost" disabled={state.deployed} onClick={() => drivePage.update({ deployed: true }, testActive)}>
                <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
                {state.deployed ? 'Marked as deployed' : 'I built and deployed'}
              </button>
            </div>
          </>
        )}
      </section>

      <div className="dt-actions dt-actions-end">
        <button type="button" className="btn primary" disabled={!state.applied || testActive} onClick={() => drivePage.goTo('confirm', testActive)}>
          Next: Confirm and try it
          <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
        </button>
      </div>
    </div>
  );
}

