// The Vision page's Detections card: one table row per entry of the
// "<name>/det/*" arrays (KineticVision.detection): the tag id, its position and angles, the decision margin, and the
// range (the length of the position, the same in every axis convention), with a "Tag has no field pose" badge (text and
// icon) when neither the current season's tag layout nor the team's measured tags (lib/season.ts seasonTags) have a pose
// for the id.  det/id -1 is a cluster (AprilTagAdapter.NO_DETECTION_ID), labeled "Cluster".
//
// Axes: the publishers differ (the simulator sends the SDK ftcPose axes, x right, y forward, z up; KineticAdapters
// .aprilTags the SDK rawPose axes, x right, y down, z forward), so the values are shown as sent, with their units and
// the axis note from the det/x topic's meta when the publisher gives one; never converted here.
//
// Stale rows: the det/ arrays cannot be cleared (the library keeps their last values), so the table is marked "Not
// current" by the Camera widget overlays' rule (components/cameraOverlay.tsx overlayFreshness): while the camera's
// visionValid topic is false, or once its data is OVERLAY_STALE_MS (1 s) old: captureAgeMs plus the time since the
// newest of captureAgeMs and det/x last arrived.
import { useEffect, useMemo, useState } from 'react';
import { ANY_VALUES } from '../../robot/contact';
import { useOldSince } from '../../robot/selectors';
import { robotNowMs, useRobot } from '../../robot/store';
import { sameItems, useThrottledRobot } from '../../dashboard/widgetEnv';
import { InlineState, PanelCard } from '../../components/panelKit';
import { Icon } from '../../components/icons';
import { freshnessTopics, overlayFreshness, OVERLAY_STALE_MS } from '../../components/cameraOverlay';
import { OWN_TAGS, findTag } from '../../field/tagLayouts';
import { seasonTagsIfAny, useActiveSeason } from '../../lib/season';
import { detRowTopics, detectionSources, readDetectionRows, type DetectionRow } from './streamStats';
import { fixed } from '../../lib/num';
import './vision.css';

const NONE: unknown[] = [];
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const fmt = (v: number, digits = 1) => (Number.isFinite(v) ? fixed(v, digits) : '–');
const metaText = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** A unit as words in a sentence ("in" reads "inches"); other units as they are. */
const UNIT_WORDS: Record<string, string> = { in: 'inches', mm: 'millimeters', cm: 'centimeters', m: 'meters', deg: 'degrees', rad: 'radians' };
const unitWords = (u: string) => UNIT_WORDS[u] ?? u;

export default function DetectionsCard() {
  const season = useActiveSeason();
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const lastValues = useOldSince([ANY_VALUES]) != null; // after the connection is lost, they stay
  const topics = useRobot((s) => s.topics);
  const sources = useMemo(() => detectionSources(Object.keys(topics)), [topics]);
  const [picked, setPicked] = useState('');
  const src = sources.includes(picked) ? picked : (sources[0] ?? '');

  const fresh = src ? freshnessTopics(topics, src) : null;
  const list = useMemo(
    () => (src && fresh ? [...detRowTopics(src), fresh.valid, fresh.captureAge] : []),
    // keyed on the names only, so the list keeps its identity while the robot announces unrelated topics
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [src, fresh?.valid, fresh?.captureAge],
  );
  // The read starts with the list itself, so a read made for another source is never taken for this one's values.
  const data = useThrottledRobot((s) => (list.length ? [list, ...list.map((t) => s.values[t]), ...list.map((t) => s.valueTs[t])] : NONE), sameItems);
  const vals: Record<string, unknown> = {};
  const ts: Record<string, number | undefined> = {};
  if (data[0] === list) {
    list.forEach((t, i) => {
      vals[t] = data[1 + i];
      ts[t] = num(data[1 + list.length + i]);
    });
  }

  // The stale rule needs the clock to move while no new data arrives, also after the connection is lost.
  const [, setTick] = useState(0);
  useEffect(() => {
    if ((!connected && !lastValues) || !src) return;
    const id = window.setInterval(() => setTick((n) => (n + 1) % 1_000_000), 500);
    return () => window.clearInterval(id);
  }, [connected, lastValues, src]);

  const rows: DetectionRow[] = src ? readDetectionRows(vals, src) : [];
  const freshness = src && fresh ? overlayFreshness(vals[fresh.valid], vals[fresh.captureAge], [ts[fresh.captureAge], ts[`${src}/det/x`]], robotNowMs()) : { show: true };
  const layout = seasonTagsIfAny(season.pack);
  const xMeta = src ? topics[`${src}/det/x`]?.meta : undefined;
  const lenUnit = metaText(xMeta?.units) ?? 'in';
  const angUnit = metaText(src ? topics[`${src}/det/yaw`]?.meta?.units : undefined) ?? 'deg';
  const axisNote = metaText(xMeta?.axes) ?? metaText(xMeta?.description);
  const angSym = angUnit === 'deg' ? '°' : ` ${angUnit}`;

  let body;
  if (!connected && !lastValues) {
    body = <InlineState kind="offline" title="Not connected" hint="Connect to the robot to see the tags its cameras detect." what="its detections" />;
  } else if (!src) {
    body = <InlineState kind="empty" title="No detections" hint="The robot code sends no per-tag values (KineticVision detection)." />;
  } else {
    const stale = !freshness.show;
    body = (
      <div className="vp-col">
        <div className="vp-row">
          {sources.length > 1 && (
            <label className="vp-pick">
              <span className="hint">Camera</span>
              <select className="select" value={src} onChange={(e) => setPicked(e.target.value)} aria-label="Detections from camera">
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className={`badge ${stale ? 'warn' : 'ok'}`} role="status" data-vp="det-state">
            <Icon name={stale ? 'clock' : 'check'} size={12} />
            {stale
              ? freshness.reason === 'noTarget'
                ? 'Not current: no target'
                : `Not current: ${((freshness.ageMs ?? OVERLAY_STALE_MS) / 1000).toFixed(1)} s old`
              : `Current: ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`}
          </span>
        </div>
        <p className="hint vp-note">
          Positions in {unitWords(lenUnit)}, angles in {unitWords(angUnit)}, as {src} sends them.{' '}
          {axisNote ? `Axes: ${axisNote}.` : 'The robot code does not say which axes it uses, so check one tag by hand before you rely on x, y, and z.'}{' '}
          Range is the straight-line distance from the lens.
        </p>
        <p className="hint vp-note">
          The table keeps the last rows the camera sent. It shows &ldquo;Not current&rdquo; while the camera sees no target, or once its data is{' '}
          {OVERLAY_STALE_MS / 1000} s old, as the Camera card overlays do.
        </p>
        {rows.length === 0 ? (
          <InlineState kind="empty" title="No tag in the last rows" hint="The camera sent empty detection arrays." />
        ) : (
          <div className={`table-box vp-table-box ${stale ? 'vp-stale' : ''}`} tabIndex={0} role="region" aria-label={`Detections from ${src}`}>
            <table className="table vp-table">
              <caption className="sp-sr-only">
                Tags {src} detects{stale ? ', not current' : ''}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Tag</th>
                  <th scope="col">x ({lenUnit})</th>
                  <th scope="col">y ({lenUnit})</th>
                  <th scope="col">z ({lenUnit})</th>
                  <th scope="col">Yaw</th>
                  <th scope="col">Pitch</th>
                  <th scope="col">Roll</th>
                  <th scope="col">Margin</th>
                  <th scope="col">Range ({lenUnit})</th>
                  <th scope="col">Field pose</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const known = layout && !r.cluster ? findTag(layout, r.id) : undefined;
                  const noPose = !!layout && !r.cluster && !known?.pose;
                  return (
                    <tr key={`${r.id}-${i}`}>
                      <td className="mono">{r.cluster ? 'Cluster' : r.id}</td>
                      <td className="mono">{fmt(r.x)}</td>
                      <td className="mono">{fmt(r.y)}</td>
                      <td className="mono">{fmt(r.z)}</td>
                      <td className="mono">{Number.isFinite(r.yaw) ? `${fmt(r.yaw)}${angSym}` : '–'}</td>
                      <td className="mono">{Number.isFinite(r.pitch) ? `${fmt(r.pitch)}${angSym}` : '–'}</td>
                      <td className="mono">{Number.isFinite(r.roll) ? `${fmt(r.roll)}${angSym}` : '–'}</td>
                      <td className="mono">{fmt(r.margin)}</td>
                      <td className="mono">{fmt(r.range)}</td>
                      <td>
                        {r.cluster ? (
                          <span className="hint">A group of tags</span>
                        ) : noPose ? (
                          <span className="badge warn">
                            <Icon name="alert" size={12} /> Tag has no field pose
                          </span>
                        ) : known ? (
                          <span className="badge ok">
                            <Icon name="check" size={12} /> Has a field pose
                          </span>
                        ) : (
                          <span className="hint">No layout</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {layout ? (
          <p className="hint vp-note">Field poses from {layout.id === OWN_TAGS.id ? '' : `the ${layout.name} tag layout and `}the tags your team measured.</p>
        ) : (
          <p className="hint vp-note">This season&rsquo;s field has no tag layout in Kinetic, so no field pose is checked. Open <b>Tag map</b> to add the tags you measured, or to use the ones you saved under another season.</p>
        )}
      </div>
    );
  }

  return (
    <PanelCard icon="list" title="Detections" className="vp-card">
      <div data-vp="detections">{body}</div>
    </PanelCard>
  );
}
