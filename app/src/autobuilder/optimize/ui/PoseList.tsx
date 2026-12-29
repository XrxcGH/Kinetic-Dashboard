// "Poses that may move": each pose of the open file, off by default.  On, it says how far it may move, what its heading
// does, and which other files change with it.
import { useState } from 'react';
import type { KProject } from '@shared/protocol';
import { NumberField, SelectField, SwitchRow } from '../../panels/controls';
import { formatNumber } from '../../panels/logic';
import type { HeadingRule, PoseGroup } from '../types';
import { defaultPose, MAX_RADIUS_IN, type PoseChoice } from './memory';
import { alsoChanges, type AimPoint } from './panelLogic';
import { setPose } from './state';

export function PoseList(p: { groups: PoseGroup[]; target: { kind: 'path' | 'auto'; name: string }; choices: Record<string, PoseChoice>; points: AimPoint[]; project: KProject }) {
  if (!p.groups.length) return <p className="ab-empty">This file has no poses to move.</p>;
  return (
    <>
      <p className="ab-opt-note">A pose is where a path starts or ends. All files that share it move along.</p>
      <ul className="ab-opt-poses">
        {p.groups.map((g) => (
          <li key={g.id}>
            <PoseRow g={g} c={p.choices[g.id] ?? defaultPose()} also={alsoChanges(g, p.target)} points={p.points} project={p.project} />
          </li>
        ))}
      </ul>
    </>
  );
}

function PoseRow({ g, c, also, points, project }: { g: PoseGroup; c: PoseChoice; also: string | null; points: AimPoint[]; project: KProject }) {
  const on = c.on && !g.fixedReason;
  const at = `(${formatNumber(g.at.x, 1)}, ${formatNumber(g.at.y, 1)}) facing ${formatNumber(g.at.rotationDeg, 0)}°`;
  const heading = (h: HeadingRule) => setPose(g.id, { heading: h });
  const setKind = (kind: HeadingRule['kind']) => {
    if (kind === 'keep') heading({ kind });
    else if (kind === 'turn') heading({ kind, maxDeg: 15 });
    else {
      const mid = project.frame === 'pedro' ? Math.round(project.fieldSizeIn * 5) / 10 : 0;
      heading({ kind, x: points[0]?.x ?? mid, y: points[0]?.y ?? mid });
    }
  };
  return (
    <>
      <SwitchRow label={g.label} checked={on} disabled={!!g.fixedReason} hint={g.fixedReason ?? at} onChange={(v) => setPose(g.id, { on: v })} />
      {on && (
        <div className="ab-opt-pose">
          {also && <p className="ab-opt-note">{also}</p>}
          <NumberField label="May move up to" unit="in" value={c.radiusIn} min={0} max={MAX_RADIUS_IN} step={1} bigStep={6} decimals={1} onChange={(v) => setPose(g.id, { radiusIn: v ?? 0 })} />
          <SelectField
            label="Heading"
            value={c.heading.kind}
            options={[
              { value: 'keep', label: 'Keep the heading' },
              { value: 'aim', label: 'Keep aiming at a point' },
              { value: 'turn', label: 'May turn' },
            ]}
            onChange={setKind}
          />
          {c.heading.kind === 'turn' && (
            <NumberField label="May turn up to" unit="°" value={c.heading.maxDeg} min={0} max={180} step={5} bigStep={45} decimals={0} onChange={(v) => heading({ kind: 'turn', maxDeg: v ?? 0 })} />
          )}
          {c.heading.kind === 'aim' && <AimFields rule={c.heading} points={points} onChange={heading} />}
        </div>
      )}
    </>
  );
}

function AimFields({ rule, points, onChange }: { rule: Extract<HeadingRule, { kind: 'aim' }>; points: AimPoint[]; onChange(h: HeadingRule): void }) {
  const [typed, setTyped] = useState(false);
  const known = typed ? -1 : points.findIndex((q) => q.x === rule.x && q.y === rule.y);
  return (
    <>
      {points.length > 0 && (
        <SelectField
          label="Aim at"
          value={String(known)}
          options={[...points.map((q, i) => ({ value: String(i), label: q.label })), { value: '-1', label: 'Another point' }]}
          onChange={(v) => {
            const q = points[Number(v)];
            setTyped(!q);
            if (q) onChange({ kind: 'aim', x: q.x, y: q.y });
          }}
        />
      )}
      {known < 0 && (
        <div className="ab-grid2">
          <NumberField label="Aim X" unit="in" value={rule.x} step={0.5} bigStep={6} onChange={(v) => onChange({ ...rule, x: v ?? 0 })} />
          <NumberField label="Aim Y" unit="in" value={rule.y} step={0.5} bigStep={6} onChange={(v) => onChange({ ...rule, y: v ?? 0 })} />
        </div>
      )}
    </>
  );
}
