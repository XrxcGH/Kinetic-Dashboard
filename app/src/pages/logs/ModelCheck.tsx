// The Model check of the Recording viewer (MECHANISM-TOOLS-SPEC §4.4.6; plan item 10 S27, mounted with one line in
// RecordingViewer.tsx, C15). For each mechanism in the recording (a topic group with a measured topic and an applied
// volts topic, as KineticMechanismControl publishes them), the recorded volts are replayed through its measured model
// (velocity plants) or predicted one step ahead (position and gravity plants), with Wi-Fi gaps left out, and R² says how
// well the model still describes the mechanism. The math is tuning/plant.ts.
//   The model: the Mechanisms project's entry of the same name when its gains have kV and kA (what "Measure
//     automatically" wrote), else the gains the robot published in the recording (role gain).
//   Across sessions: each recording's R² is kept in localStorage (MODEL_CHECK_KEY) per mechanism with the gains it was
//     checked against; when it falls from earlier sessions with the same gains, the verdict is "Something changed:
//     re-run Measure automatically", with a button to the Mechanisms page.
// Verdicts are an icon plus words, never color alone; "Show why" (aria-expanded, collapsed by default) names the gain
// that looks off when the recording can tell (tuning/plantBias.ts), else says which gains it can't check and how to;
// "Show the replay" (aria-expanded) plots the measured and model speeds. A recording without a mechanism shows nothing.
import { useEffect, useId, useMemo, useState } from 'react';
import { extractSeries, type ParsedRecording } from './recording';
import { RecordingPlot } from './RecordingPlot';
import { robotWallAt } from './robotLogParse';
import { Icon, type IconName } from '../../components/icons';
import { NavIcon } from '../../shell/NavIcons';
import { navigate } from '../../lib/nav';
import { readJSON, writeJSON } from '../../lib/storage';
import { baseName } from '../../lib/paths';
import { useAutoBuilder } from '../../autobuilder/store';
import { LINK_LATENCY_KEY } from '../../robot/linkStats';
import { MECHANISM_TYPE_LABELS, isMechanismType } from '../../mechanisms/types';
import {
  addSession,
  alignSeries,
  asProjectMechanism,
  checkModel,
  earlierSessions,
  gainsKey,
  linkGaps,
  MAX_SAMPLE_GAP_S,
  modelVerdict,
  plantFromGains,
  plantFromProject,
  plantProblem,
  r2Text,
  SHOW_WHY_HINT,
  speedUnits,
  type ModelCheckResult,
  type ModelGainName,
  type ModelVerdict,
  type PlantModel,
  type PlantSeries,
  type RecordedMechanism,
  type SessionR2,
  type TimeGap,
  type TopicLike,
  recordedMechanisms,
} from '../../tuning/plant';
import { ALL_AGREE, CANT_TELL, NOTHING_STANDS_OUT, biasLine, plantBias, verdictWithGains } from '../../tuning/plantBias';
import './plantBias.css';

/** localStorage: { [mechanism name]: SessionR2[] }, the R² of each checked recording. */
export const MODEL_CHECK_KEY = 'kinetic.modelCheck.sessions';

type History = Record<string, SessionR2[]>;

/** The stored history, with anything malformed dropped. */
function readHistory(): History {
  const raw = readJSON<unknown>(MODEL_CHECK_KEY, {});
  const out: History = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [name, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter(
      (s): s is SessionR2 =>
        !!s &&
        typeof s === 'object' &&
        typeof (s as SessionR2).id === 'string' &&
        typeof (s as SessionR2).gains === 'string' &&
        Number.isFinite((s as SessionR2).startedAt) &&
        Number.isFinite((s as SessionR2).r2),
    );
    if (ok.length) out[name] = ok;
  }
  return out;
}

/** The newest TopicInfo of each recorded topic (topics and announce messages). */
function recordedTopics(rec: ParsedRecording): TopicLike[] {
  const infos = new Map<string, TopicLike>();
  for (const { m } of rec.entries) {
    if (m.t !== 'topics' && m.t !== 'announce') continue;
    for (const t of m.topics ?? []) infos.set(t.name, t as TopicLike);
  }
  return Array.from(infos.values());
}

const GAIN_ORDER: readonly ModelGainName[] = ['kS', 'kV', 'kA', 'kG'];

interface MechCheck {
  mech: RecordedMechanism;
  model: PlantModel | null;
  /** Where the model came from. */
  source: 'project' | 'recording' | null;
  /** Why there is no usable model (plain words), when there is none. */
  problem: string | null;
  result: ModelCheckResult | null;
  /** The aligned series the check compared (for "Show why"). */
  series: PlantSeries;
}

/** Three significant digits ("0.0045", "0.12", "12.3"). */
function sig3(x: number): string {
  return Number.isFinite(x) ? String(Number(x.toPrecision(3))) : 'not set';
}

/** "Jan 5" for a session's start. */
function dayText(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * What was left out, in words.  Only a link lost and back or a slow round trip is a Wi-Fi gap; a stretch with no
 * samples (the time between OpMode runs, or a mechanism that sat still, since the robot sends a value only when it
 * changes) is said apart, so idle time between runs never reads as a Wi-Fi problem.
 */
export function gapText(gaps: readonly TimeGap[]): string {
  const link = gaps.filter((g) => g.why !== 'samples');
  const quiet = gaps.filter((g) => g.why === 'samples');
  const secs = (list: readonly TimeGap[]) => list.reduce((sum, g) => sum + (g.end - g.start), 0).toFixed(1);
  const parts: string[] = [];
  if (link.length) parts.push(`${plural(link.length, 'Wi-Fi gap', 'Wi-Fi gaps')} (${secs(link)} s)`);
  if (quiet.length) parts.push(`${plural(quiet.length, 'stretch', 'stretches')} with no samples, such as between OpMode runs (${secs(quiet)} s)`);
  if (!parts.length) return 'No Wi-Fi gaps.';
  return `Left out ${parts.join(' and ')}.${link.length ? '' : ' No Wi-Fi gaps.'}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

const VERDICT_ICONS: Record<ModelVerdict['level'], IconName> = { ok: 'check', warn: 'alert', fail: 'stopSign' };
const VERDICT_BADGES: Record<ModelVerdict['level'], string> = { ok: 'ok', warn: 'warn', fail: 'err' };

export function ModelCheck({ rec }: { rec: ParsedRecording }) {
  const headId = useId();
  const topics = useMemo(() => recordedTopics(rec), [rec]);
  const mechs = useMemo(() => recordedMechanisms(topics), [topics]);
  const projectMechs = useAutoBuilder((s) => s.project.robot?.mechanisms);

  // Wi-Fi gaps: the link lost and back, and slow laptop link round trips.
  const gaps = useMemo(() => {
    if (!mechs.length) return [];
    let latency: { t: number[]; ms: number[] } | null = null;
    if ((rec.appSeries ?? []).some((a) => a.name === LINK_LATENCY_KEY)) {
      const d = extractSeries(rec, [LINK_LATENCY_KEY]);
      latency = { t: [], ms: [] };
      d.times.forEach((t, i) => {
        const v = d.columns[0][i];
        if (v != null) {
          latency!.t.push(t);
          latency!.ms.push(v);
        }
      });
    }
    return linkGaps({ marks: rec.marks, latency, endS: rec.durationMs / 1000 });
  }, [rec, mechs]);

  const checks = useMemo<MechCheck[]>(
    () =>
      mechs.map((mech) => {
        const gainNames = GAIN_ORDER.filter((g) => mech.gainTopics[g]);
        const d = extractSeries(rec, [mech.measured, mech.volts, ...gainNames.map((g) => mech.gainTopics[g]!)]);
        const series = alignSeries(d.times, d.columns[0], d.columns[1]);
        const recorded: Partial<Record<ModelGainName, number>> = {};
        gainNames.forEach((g, i) => {
          for (const v of d.columns[2 + i]) if (v != null) recorded[g] = v;
        });
        const entry = asProjectMechanism(projectMechs?.find((m) => m.name === mech.name)?.kinetic);
        const fromProject = entry ? plantFromProject(entry) : null;
        const fromRecording = gainNames.length ? plantFromGains(mech.type, recorded) : null;
        let model: PlantModel | null = null;
        let source: MechCheck['source'] = null;
        if (fromProject && !plantProblem(fromProject)) [model, source] = [fromProject, 'project'];
        else if (fromRecording && !plantProblem(fromRecording)) [model, source] = [fromRecording, 'recording'];
        const shown = fromProject ?? fromRecording;
        const problem = model
          ? null
          : shown
            ? plantProblem(shown)
            : 'No measured model: run Measure automatically for this mechanism on the Mechanisms page.';
        const result = model ? checkModel(series, mech.kind, model, { gaps }) : null;
        return { mech, model, source, problem, result, series };
      }),
    [rec, mechs, projectMechs, gaps],
  );

  // This recording as a session: the same file opened again is the same session.
  const [firstSeen] = useState(() => Date.now());
  const recId = `${baseName(rec.name)}|${Math.round(rec.durationMs)}|${rec.entries.length}`;
  const wallStart = useMemo(() => (rec.entries.length ? robotWallAt(rec.entries, rec.entries[0].lt) : null), [rec]);
  const [history, setHistory] = useState<History>(readHistory);
  const sessions = useMemo(() => {
    const out = new Map<string, SessionR2>();
    for (const c of checks) {
      if (!c.result?.ok || !c.model) continue;
      const before = (history[c.mech.name] ?? []).find((s) => s.id === recId);
      out.set(c.mech.name, { id: recId, startedAt: wallStart ?? before?.startedAt ?? firstSeen, r2: c.result.r2, gains: gainsKey(c.model) });
    }
    return out;
  }, [checks, history, recId, wallStart, firstSeen]);

  useEffect(() => {
    if (!sessions.size) return;
    const stored = readHistory();
    let changed = false;
    for (const [name, s] of sessions) {
      const same = (stored[name] ?? []).find((x) => x.id === s.id);
      if (same && same.startedAt === s.startedAt && same.gains === s.gains && Math.abs(same.r2 - s.r2) < 1e-9) continue;
      stored[name] = addSession(stored[name] ?? [], s);
      changed = true;
    }
    if (changed) {
      writeJSON(MODEL_CHECK_KEY, stored);
      setHistory(stored);
    }
  }, [sessions]);

  if (!mechs.length) return null;
  return (
    <section className="rec-model" aria-labelledby={headId} style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, rowGap: 2, minWidth: 0 }}>
        <h3 id={headId} style={{ margin: 0, fontSize: 14 }}>
          Model check
        </h3>
        <span className="hint">
          Replays the recorded volts through each mechanism&rsquo;s measured model, leaving out Wi-Fi gaps.
        </span>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
        {checks.map((c) => {
          const s = sessions.get(c.mech.name);
          const earlier = s ? earlierSessions(history[c.mech.name] ?? [], s) : [];
          return <ModelRow key={c.mech.name} check={c} earlier={earlier} gaps={gaps} />;
        })}
      </ul>
    </section>
  );
}

/** One mechanism: the verdict (icon plus words) and R², what was compared and left out, the model, earlier sessions,
 *  and the replay plot. */
function ModelRow({ check, earlier, gaps }: { check: MechCheck; earlier: SessionR2[]; gaps: readonly TimeGap[] }) {
  const { mech, model, source, problem, result, series } = check;
  const plotId = useId();
  const whyId = useId();
  const [open, setOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const typeLabel = mech.type && isMechanismType(mech.type) ? MECHANISM_TYPE_LABELS[mech.type] : mech.kind === 'velocity' ? 'Spinning mechanism' : 'Mechanism';
  const speedU = speedUnits(mech.units, mech.kind);
  const accelU = /\/s$/.test(speedU) ? `${speedU}²` : `${speedU}/s`;
  const bias = useMemo(
    () => (result?.ok && model ? plantBias(series, mech.kind, model, { gaps }) : null),
    [result, model, series, mech.kind, gaps],
  );
  const verdict = result?.ok && bias ? verdictWithGains(modelVerdict(result.r2, earlier), bias) : null;
  const how = mech.kind === 'velocity' ? 'speed replayed from the volts' : 'speed predicted one step ahead';

  const plot = useMemo(() => {
    if (!open || !result?.ok) return null;
    // A row of nulls inside each gap, so neither line is drawn across it.
    const times: number[] = [];
    const speed: (number | null)[] = [];
    const modelSpeed: (number | null)[] = [];
    const num = (x: number) => (Number.isFinite(x) ? x : null);
    result.t.forEach((t, i) => {
      const prev = i > 0 ? result.t[i - 1] : NaN;
      if (i > 0 && (t - prev > MAX_SAMPLE_GAP_S || result.gaps.some((g) => g.end > prev && g.start < t))) {
        times.push((prev + t) / 2);
        speed.push(null);
        modelSpeed.push(null);
      }
      times.push(t);
      speed.push(num(result.speed[i]));
      modelSpeed.push(num(result.model[i]));
    });
    return {
      times,
      columns: [speed, modelSpeed],
      names: [`${mech.name}/measured`, `${mech.name}/model`],
      labels: [`Measured speed (${speedU})`, `Model speed (${speedU})`],
    };
  }, [open, result, mech.name, speedU]);

  const gainText = model
    ? [
        `kS ${sig3(model.kS)} V`,
        `kV ${sig3(model.kV)} V per ${speedU}`,
        `kA ${sig3(model.kA)} V per ${accelU}`,
        ...(model.model === 'simple' ? [] : [`kG ${sig3(model.kG)} V`]),
      ].join(', ')
    : '';

  return (
    <li
      className="rec-model-row"
      style={{
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius, 12px)',
        background: 'var(--bg-2)',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, minWidth: 0 }}>
        <strong className="truncate" title={mech.name} style={{ maxWidth: '100%' }}>
          {mech.name}
        </strong>
        <span className="hint">
          {typeLabel}, {how}
        </span>
        {result?.ok && (
          <span className="mono rec-model-r2">
            <span aria-hidden="true">R²</span>
            <span className="sr-only">R squared</span> {r2Text(result.r2)}
          </span>
        )}
        {verdict ? (
          <span className={`badge ${VERDICT_BADGES[verdict.level]}`} style={{ whiteSpace: 'normal', maxWidth: '100%', height: 'auto' }}>
            <Icon name={VERDICT_ICONS[verdict.level]} size={13} />
            <span>{verdict.title}</span>
          </span>
        ) : (
          <span className="badge" style={{ whiteSpace: 'normal', maxWidth: '100%', height: 'auto' }}>
            <Icon name="info" size={13} />
            <span>Not checked</span>
          </span>
        )}
      </div>
      {verdict && <p className="hint" style={{ margin: 0 }}>{verdict.detail}</p>}
      {verdict && model && (
        <div className="rec-bias-toggle">
          <button
            type="button"
            className="btn ghost small"
            aria-expanded={whyOpen}
            aria-controls={whyId}
            onClick={() => setWhyOpen((o) => !o)}
            title={SHOW_WHY_HINT}
          >
            <Icon name="chevron" size={14} className={whyOpen ? 'rec-bias-chevron open' : 'rec-bias-chevron'} />{' '}
            {whyOpen ? 'Hide why' : 'Show why'}
          </button>
        </div>
      )}
      <div id={whyId} className="rec-bias" hidden={!whyOpen || !bias}>
        {whyOpen && bias && <BiasWhy bias={bias} level={verdict?.level ?? 'ok'} />}
      </div>
      {!result?.ok && <p className="hint" style={{ margin: 0 }}>{problem ?? result?.reason}</p>}
      {result?.ok && (
        <p className="hint" style={{ margin: 0 }}>
          Compared {plural(result.n, 'sample', 'samples')} while it moved, in {plural(result.segments, 'stretch', 'stretches')}.{' '}
          {gapText(result.gaps)}
        </p>
      )}
      {model && (
        <p className="hint" style={{ margin: 0 }}>
          Model: {gainText}, {source === 'project' ? 'from the Mechanisms project' : 'from the gains in this recording'}.
        </p>
      )}
      {result?.ok && (
        <p className="hint" style={{ margin: 0 }}>
          {earlier.length
            ? `Earlier sessions with these gains: ${earlier
                .slice(0, 3)
                .map((s) => `R² ${r2Text(s.r2)} on ${dayText(s.startedAt)}`)
                .join(', ')}.`
            : 'The first session checked with these gains.'}
        </p>
      )}
      {(result?.ok || verdict?.changed) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
          {result?.ok && (
            <button
              type="button"
              className="btn ghost small"
              aria-expanded={open}
              aria-controls={plotId}
              onClick={() => setOpen((o) => !o)}
              title={`Plot the measured speed of ${mech.name} and the model's speed`}
            >
              <Icon name="chart" size={14} /> {open ? 'Hide the replay' : 'Show the replay'}
            </button>
          )}
          {verdict?.changed && (
            <button
              type="button"
              className="btn small"
              onClick={() => navigate('mechanisms')}
              title="Open the Mechanisms page to run Measure automatically again"
            >
              <NavIcon id="mechanisms" size={14} /> Open Mechanisms
            </button>
          )}
        </div>
      )}
      <div id={plotId} hidden={!plot}>
        {plot && (
          <div className="rec-plot-wrap" style={{ height: 220, minHeight: 220 }}>
            <RecordingPlot times={plot.times} columns={plot.columns} names={plot.names} labels={plot.labels} breakAtNulls />
          </div>
        )}
      </div>
    </li>
  );
}

/** "Show why": the gains that look off, or that the data can't tell which, with what would let it check each gain. */
function BiasWhy({ bias, level }: { bias: ReturnType<typeof plantBias>; level: ModelVerdict['level'] }) {
  if (!bias.ok) {
    return (
      <>
        <p className="rec-bias-lead">{CANT_TELL}</p>
        <p className="hint">
          {bias.reason} {bias.notIdentifiable[0]?.howToFix}
        </p>
      </>
    );
  }
  const unchecked = bias.notIdentifiable;
  return (
    <>
      {bias.named.length ? (
        <ul className="rec-bias-list">
          {bias.named.map((b) => (
            <li key={b.gain}>
              <Icon name="alert" size={13} />
              <span className="rec-bias-lead">{biasLine(b)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rec-bias-lead">{unchecked.length ? CANT_TELL : level === 'ok' ? ALL_AGREE : NOTHING_STANDS_OUT}</p>
      )}
      {unchecked.length > 0 && (
        <>
          {bias.named.length > 0 && <p className="hint">Gains this recording can&rsquo;t check:</p>}
          <ul className="rec-bias-list">
            {unchecked.map((x) => (
              <li key={x.gain}>
                <Icon name="info" size={13} />
                <span>
                  {x.howToFix} <span className="hint">{x.reason}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
