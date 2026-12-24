// "Planned route" list: one row per step of a route plan (topic kind 'route'), with the same shapes the Field widget
// draws on the canvas (drive = dashed arrow, start = S circle, intake = diamond, score = star, wait = clock, park =
// flag, end = checkered flag, marker = pin), the step number, its text, and the planned time.  The progress topic
// "<route>Step" marks finished steps (check mark), the current one ("Now", aria-current="step"), and the rest.
// Parsing and text come from routePlan.ts (cached by value identity); styles: routeSteps.css (rs- prefix).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RouteStepKind } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { leafName } from '../../lib/format';
import { scrollBehavior } from '../../lib/a11y';
import { useRouteProgress, useTopicNamesOfKind } from '../../robot/discover';
import { fmt1, fmtCount, parseRoutePlan, planDurationSec, ROUTE_KIND_LABEL, stepState, stepTimeText, type RoutePlanView, type RouteStepView, type StepState } from '../../field/routePlan';
import { AllianceMark } from '../../components/AllianceMark';
import { Empty, Icon } from '../../components/panelKit';
import { useOpModeSeen } from '../../widgets/basic/common';
import './routeSteps.css';

// ------------------------------------------------------------------------------------------------ glyphs

/** A 5-point star around (12, 12), the same shape as the canvas score marker. */
const STAR = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 10 : 4.3;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(12 + r * Math.cos(a)).toFixed(2)} ${(12.6 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z`;
})();

/** The checkered flag's squares (4 x 2 cells on the flag, every other one filled). */
const CHECKS = (() => {
  const out: string[] = [];
  const x0 = 6;
  const y0 = 3.5;
  const w = 3.5;
  const h = 4;
  for (let r = 0; r < 2; r++)
    for (let c = 0; c < 4; c++) if ((r + c) % 2 === 0) out.push(`M${x0 + c * w} ${y0 + r * h}h${w}v${h}h-${w}Z`);
  return out.join('');
})();

const SW = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** The shape of a step kind, drawn in currentColor (the row sets the color per kind from the route tokens). */
export function StepGlyph({ kind, error, size = 22 }: { kind: RouteStepKind; error?: boolean; size?: number }) {
  let body: ReactNode;
  switch (kind) {
    case 'drive':
      body = (
        <>
          <path {...SW} strokeWidth={2.4} strokeDasharray="3.2 2.6" strokeLinecap="butt" d="M4 18.5L15.3 9.3" />
          <path fill="currentColor" d="M20.5 5L13.3 6.6 17.3 11.5Z" />
        </>
      );
      break;
    case 'start':
      body = (
        <>
          <circle {...SW} cx="12" cy="12" r="9" fill="currentColor" fillOpacity={0.16} />
          <text x="12" y="16" textAnchor="middle" fontSize="11.5" fontWeight={800} fill="currentColor" fontFamily="var(--font-ui)">
            S
          </text>
        </>
      );
      break;
    case 'intake':
      body = <path {...SW} fill="currentColor" fillOpacity={0.35} d="M12 2.8L21.2 12 12 21.2 2.8 12Z" />;
      break;
    case 'score':
      body = <path {...SW} strokeWidth={1.7} fill="currentColor" fillOpacity={0.4} d={STAR} />;
      break;
    case 'wait':
      body = (
        <>
          <rect {...SW} x="3" y="3" width="18" height="18" rx="4.5" fill="currentColor" fillOpacity={0.14} />
          <circle {...SW} strokeWidth={1.7} cx="12" cy="12" r="5.6" />
          <path {...SW} strokeWidth={1.7} d="M12 9v3.3l2.2 1.5" />
        </>
      );
      break;
    case 'park':
      body = (
        <>
          <path {...SW} d="M6 21V3.2" />
          <path {...SW} fill="currentColor" fillOpacity={0.35} d="M6 3.8h12.5l-2.8 4.4 2.8 4.4H6" />
        </>
      );
      break;
    case 'end':
      body = (
        <>
          <path {...SW} d="M6 21V3" />
          <path fill="currentColor" d={CHECKS} />
          <path {...SW} strokeWidth={1.4} d="M6 3.5h14v8H6" />
        </>
      );
      break;
    case 'marker':
      body = (
        <>
          <path {...SW} fill="currentColor" fillOpacity={0.3} d="M12 21L5 6.5h14Z" />
          <circle fill="currentColor" cx="12" cy="10.2" r="1.7" />
        </>
      );
      break;
  }
  return (
    <svg className={`rs-glyph k-${kind}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      {body}
      {error && (
        <g className="rs-glyph-err">
          <circle cx="19" cy="5" r="5" />
          <text x="19" y="8.3" textAnchor="middle" fontSize="9" fontWeight={900} fontFamily="var(--font-ui)">
            !
          </text>
        </g>
      )}
    </svg>
  );
}

// ------------------------------------------------------------------------------------------------ rows

function plural(n: number, one: string, many: string): string {
  return `${fmtCount(n)} ${n === 1 ? one : many}`;
}

/** The small second line: kind, count, wait time, approximate pose, planned time. */
function metaParts(s: RouteStepView): string[] {
  const out: string[] = [ROUTE_KIND_LABEL[s.kind]];
  if (s.count != null && (s.kind === 'intake' || s.kind === 'score')) out.push(plural(s.count, 'piece', 'pieces'));
  if (s.kind === 'wait' && s.seconds != null && s.label) out.push(`${fmt1(s.seconds)} s`);
  if (s.nominal) out.push('approximate pose');
  const t = stepTimeText(s);
  if (t) out.push(t);
  return out;
}

function StepRow({ s, state }: { s: RouteStepView; state: StepState }) {
  return (
    <li className={`rs-step is-${state}${s.error ? ' has-error' : ''}`} value={s.number} aria-current={state === 'current' ? 'step' : undefined} data-index={s.index} title={s.note}>
      <span className="rs-mark" aria-hidden>
        <StepGlyph kind={s.kind} error={s.error} />
      </span>
      <span className="rs-num">
        <span className="sp-sr-only">Step </span>
        {s.number}
      </span>
      <span className="rs-body">
        <span className="rs-text">{s.text}</span>
        <span className="rs-meta">{metaParts(s).join(' · ')}</span>
        {s.error && (
          <span className="rs-err">
            <span aria-hidden>! </span>Checker error
          </span>
        )}
        {s.note && <span className="rs-note">{s.note}</span>}
      </span>
      <span className="rs-state">
        {state === 'current' ? (
          <span className="rs-now">Now</span>
        ) : state === 'done' ? (
          <span className="rs-done" title="Done">
            <Icon name="check" size={16} />
            <span className="sp-sr-only">Done</span>
          </span>
        ) : null}
      </span>
    </li>
  );
}

// ------------------------------------------------------------------------------------------------ list

function allianceText(a: 'red' | 'blue') {
  return a === 'red' ? 'Red alliance' : 'Blue alliance';
}

function statusOf(plan: RoutePlanView, current: number | undefined): { text: string; tone: 'idle' | 'run' | 'done' } {
  if (current == null) return { text: 'Not running', tone: 'idle' };
  const last = plan.steps.length ? plan.steps[plan.steps.length - 1].index : -1;
  if (current > last) return { text: 'Finished', tone: 'done' };
  const step = plan.steps.find((s) => s.index === current);
  return { text: `Running step ${step ? step.number : current + 1}`, tone: 'run' };
}

function headingDeg(rad: number): string {
  let d = (rad * 180) / Math.PI;
  d = ((((d + 180) % 360) + 360) % 360) - 180;
  return `${Math.round(d) === 0 ? 0 : Math.round(d)}°`;
}

/**
 * The planned route as a list.  `topic` picks the route topic; by default the first topic of kind 'route' (with a
 * picker when the robot publishes more than one).
 */
export function RouteSteps({ topic }: { topic?: string }) {
  const routes = useTopicNamesOfKind('route');
  const [picked, setPicked] = useState<string | null>(null);
  const name = topic || (picked && routes.includes(picked) ? picked : routes[0]);
  const raw = useRobot((s) => (name ? s.values[name] : undefined));
  const plan = useMemo(() => parseRoutePlan(raw), [raw]);
  const current = useRouteProgress(name);
  const listRef = useRef<HTMLOListElement>(null);
  const opModeSeen = useOpModeSeen();

  // Keep the current step in view inside the list (only the list scrolls, never the page).
  useEffect(() => {
    const list = listRef.current;
    if (!list || current == null) return;
    const row = list.querySelector<HTMLElement>('[aria-current="step"]');
    if (!row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
      list.scrollTo({ top: Math.max(0, top - list.clientHeight / 3), behavior: scrollBehavior() });
    }
  }, [current, plan]);

  // Before an OpMode runs, most robots publish no route yet: say so, and keep the setup help for after one has run.
  if (!name)
    return opModeSeen ? (
      <Empty icon={<Icon name="flag" size={22} />} title="No planned route" small>
        The robot code publishes its autonomous plan with <code>Kinetic.route("Auto")</code>, and this list and the field
        show it. See the Robot API (docs/robot-api.md).
      </Empty>
    ) : (
      <Empty icon={<Icon name="flag" size={22} />} title="No planned route yet" small>
        Routes usually appear once an Autonomous OpMode is in INIT.
      </Empty>
    );

  const picker =
    !topic && routes.length > 1 ? (
      <label className="rs-pick">
        <span className="label">Route topic</span>
        <select className="select small" value={name} onChange={(e) => setPicked(e.target.value)}>
          {routes.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
    ) : null;

  if (!plan)
    return (
      <div className="rs">
        {picker}
        <Empty icon={<Icon name="history" size={22} />} title="Waiting for the plan" small>
          <span className="mono">{name}</span> has no readable route yet. It updates when the robot code sends the plan.
        </Empty>
      </div>
    );

  const dur = planDurationSec(plan);
  const status = statusOf(plan, current);
  const title = plan.name ?? plan.id ?? leafName(name);
  const n = plan.steps.length;
  const inkClass = plan.alliance ? `ink-${plan.alliance}` : 'ink-none';

  return (
    <div className={`rs ${inkClass}`}>
      {picker}
      <div className="rs-head">
        <div className="rs-title-wrap">
          <h3 className="rs-title">{title}</h3>
          <span className="rs-src mono" title="Route topic and plan id">
            {name}
            {plan.id && plan.id !== title ? ` · ${plan.id}` : ''}
          </span>
        </div>
        <div className="rs-chips">
          {plan.alliance && (
            <span className={`rs-chip rs-alliance ${plan.alliance}`}>
              <AllianceMark alliance={plan.alliance} />
              {allianceText(plan.alliance)}
            </span>
          )}
          <span className="rs-chip">{plural(n, 'step', 'steps')}</span>
          {dur != null && dur > 0 && <span className="rs-chip">{fmt1(dur)} s planned</span>}
          <span className={`rs-chip rs-status ${status.tone}`} role="status">
            {status.tone === 'run' && <span key={current} className="rs-pulse" aria-hidden />}
            {status.tone === 'done' && <Icon name="check" size={13} />}
            {status.text}
          </span>
        </div>
      </div>
      {n === 0 ? (
        <Empty title="This route has no steps" small>
          The plan arrived, but none of its steps could be read.
        </Empty>
      ) : (
        <ol className="rs-list" ref={listRef} aria-label={`Steps of ${title}`}>
          {plan.steps.map((s) => (
            <StepRow key={s.index} s={s} state={stepState(s.index, current)} />
          ))}
        </ol>
      )}
      {plan.endPose && (
        <div className="rs-end">
          <span className="rs-mark" aria-hidden>
            <StepGlyph kind="end" size={18} />
          </span>
          <span>
            {plan.hasExplicitEnd ? 'Ends at' : 'Ends at about'} ({fmt1(plan.endPose[0])}, {fmt1(plan.endPose[1])}), heading {headingDeg(plan.endPose[2])}
            {!plan.hasExplicitEnd && <span className="muted"> (the last pose; the plan has no end step)</span>}
          </span>
        </div>
      )}
    </div>
  );
}
