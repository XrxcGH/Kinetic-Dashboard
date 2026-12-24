// The Practice Match page's scoring panel, built from the season pack's
// achievements and nothing else, so it works for any season:
//
//   AUTO             Switches, levels, and pattern slots checked at the end of AUTO (LEAVE, AUTO PARK).  When AUTO is
//                    over, the group asks to confirm them and then freezes them (the snapshot card; "Change" unfreezes).
//   TELEOP           Live counters (−/+ around a labeled spinbutton; each change lands in the period it happens and the
//                    row says which) and stacks (BIOBUZZ FLOWERS: columns built bottom to top with one button per
//                    element, owner and bottom bonus in words).  Inputs before their unlock are disabled with the rule.
//   At the end       At-rest counts and end-of-match switches (TELEOP PARK).  After the match this is the Review step,
//                    with AUTO and TELEOP corrections for the live counters.
//   Fouls            Fouls we committed (MINOR, MAJOR, an optional rule) and, with Two robots, fouls credited to us.
//
// Sim match (practice/simMatch.ts): the AUTO group says LEAVE and AUTO PARK
// come from the simulator's pose when AUTO ends (then what the judge found), the simulator's tip counter is labeled
// "simulated, demo model (tip counts: F, then N)", and the Review shows each at-rest count a simulator gauge filled at
// the end (a gauge is never applied while the match runs).
//
// Every control is a native button, switch, select, or spinbutton with a label: reachable by Tab, never color alone.
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Achievement, AllianceId, ScoringPeriod, SeasonPack } from '@shared/season';
import { assessList, seasonTiming } from '@shared/season';
import { assignPeriod, type ScoreResult } from './score';
import { AllianceMark } from '../components/AllianceMark';
import { Icon } from '../components/icons';
import { Switch } from '../components/Switch';
import { Seg } from '../components/pickers';
import { shortcutLabel } from '../lib/platform';
import { plural } from '../lib/text';
import {
  cap,
  counterInPeriod,
  elementRefs,
  elementText,
  isLocked,
  landsInText,
  listWords,
  periodName,
  pointsWords,
  robotNames,
  scorerGroups,
  stackWords,
  STACK_MAX,
  unlockReason,
  unlockRule,
  type ClockFacts,
  type MatchMode,
  type MatchSheet,
  type ScorerItem,
} from './match';
import { applyMatchChange, confirmAutoSnapshot, finishReview } from './matchStore';
import { simLabel, snapshotText, type SimAutoSnapshot, type SimPrefill } from './simMatch';

/** What a Sim match shows in the scorer (the Practice page passes it only while a Sim match applies). */
export interface SimScorer {
  /** The achievement the simulator's tip counter counts, or null. */
  tipAchievement: string | null;
  /** "simulated, demo model (tip counts: 5, then 10)". */
  tipLabel: string;
  /** LEAVE and AUTO PARK from the simulator's pose when AUTO ended, or null before then. */
  snapshot: SimAutoSnapshot | null;
  /** The labels of what the pose sets at the end of AUTO (simMatch.ts `poseJudgedLabels`). */
  poseLabels: readonly string[];
  /** The achievements the simulator's gauges count (simMatch.ts `gaugeAchievements`): what fills in at the end. */
  gauges: readonly string[];
  /** The at-rest counts the simulator's gauges filled at the end (empty before the end). */
  prefill: readonly SimPrefill[];
}

// ------------------------------------------------------------------------------------------------ counter

/** −, a labeled spinbutton (arrow keys step it), and +. */
export function Counter({
  label,
  value,
  onStep,
  disabled,
  valueText,
  max,
  canLess,
}: {
  label: string;
  value: number;
  onStep(delta: number): void;
  disabled?: boolean;
  valueText?: string;
  max?: number;
  /** Whether "one less" can take anything back (default: the value is above 0). */
  canLess?: boolean;
}) {
  const less = canLess ?? value > 0;
  const onKey = (e: KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      if (max === undefined || value < max) onStep(1);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      if (less) onStep(-1);
    } else return;
    e.preventDefault();
  };
  return (
    <span className="pm-counter">
      <button className="btn icon small" onClick={() => onStep(-1)} disabled={disabled || !less} aria-label={`${label}: one less`} title="One less">
        <Icon name="minus" size={14} />
      </button>
      <span
        className="pm-count mono"
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuetext={valueText}
        aria-disabled={disabled || undefined}
        onKeyDown={onKey}
      >
        {value}
      </span>
      <button className="btn icon small" onClick={() => onStep(1)} disabled={disabled || (max !== undefined && value >= max)} aria-label={`${label}: one more`} title="One more">
        <Icon name="plus" size={14} />
      </button>
    </span>
  );
}

// ------------------------------------------------------------------------------------------------ rows

interface RowCtx {
  pack: SeasonPack;
  sheet: MatchSheet;
  result: ScoreResult;
  clock: ClockFacts;
  mode: MatchMode;
  alliance: AllianceId;
  /** The end-of-AUTO values are frozen. */
  frozen: boolean;
  /** Sim match, or null. */
  sim: SimScorer | null;
}

function ItemHead({ a, points, extra }: { a: Achievement; points?: ReactNode; extra?: ReactNode }) {
  return (
    <div className="pm-item-head">
      <span className="pm-item-name">{a.label}</span>
      {a.rule && <span className="pm-rule mono">{a.rule}</span>}
      {points != null && <span className="pm-item-points">{points}</span>}
      {extra}
    </div>
  );
}

function periodPoints(result: ScoreResult, a: Achievement, period: ScoringPeriod): string {
  const s = result.byAchievement[a.id];
  const n = s ? s[period].points : 0;
  return `${n} ${n === 1 ? 'point' : 'points'}`;
}

function ToggleItem({ item, c }: { item: ScorerItem; c: RowCtx }) {
  const { achievement: a, period } = item;
  const names = robotNames(c.pack, c.mode);
  const cur = c.sheet.values[a.id]?.[period];
  const list = Array.isArray(cur) ? (cur as unknown[]) : [];
  const frozen = period === 'auto' && c.frozen;
  return (
    <div className="pm-item">
      <ItemHead a={a} points={periodPoints(c.result, a, period)} />
      <div className="pm-item-body">
        {names.map((n, i) => (
          <Switch
            key={n}
            checked={list[i] === true}
            disabled={frozen}
            onChange={(on) => applyMatchChange({ kind: 'toggle', achievement: a.id, period, robot: i, on })}
            label={`${n}`}
            ariaLabel={`${a.label}, ${n}`}
          />
        ))}
      </div>
    </div>
  );
}

function LevelsItem({ item, c }: { item: ScorerItem; c: RowCtx }) {
  const { achievement: a, period } = item;
  const names = robotNames(c.pack, c.mode);
  const cur = c.sheet.values[a.id]?.[period];
  const list = Array.isArray(cur) ? (cur as unknown[]) : [];
  const frozen = period === 'auto' && c.frozen;
  // '' stands for no level (Seg values are strings).
  const options = [{ value: '', label: 'None' }, ...(a.levels ?? []).map((l) => ({ value: l.id, label: `${l.label} (${l.points})` }))];
  return (
    <div className="pm-item">
      <ItemHead a={a} points={periodPoints(c.result, a, period)} />
      <div className="pm-item-body col">
        {names.map((n, i) => (
          <div key={n} className="pm-levels">
            <span className="pm-levels-name">{n}</span>
            <Seg
              ariaLabel={`${a.label}, ${n}`}
              value={typeof list[i] === 'string' ? (list[i] as string) : ''}
              options={options}
              disabled={frozen}
              onChange={(v) => applyMatchChange({ kind: 'level', achievement: a.id, period, robot: i, level: v || null })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function PatternItem({ item, c }: { item: ScorerItem; c: RowCtx }) {
  const { achievement: a, period } = item;
  const slots = a.pattern?.slots ?? 0;
  const cur = c.sheet.values[a.id]?.[period];
  const list = Array.isArray(cur) ? (cur as unknown[]) : [];
  const refs = elementRefs(c.pack);
  const frozen = period === 'auto' && c.frozen;
  const setup = c.pack.matchSetup.find((m) => m.id === a.pattern?.setup);
  return (
    <div className="pm-item">
      <ItemHead a={a} points={periodPoints(c.result, a, period)} />
      {setup && <p className="pm-item-note">Compared with the {setup.label} you pick above.</p>}
      <div className="pm-item-body pm-slots">
        {Array.from({ length: slots }, (_, i) => (
          <select
            key={i}
            className="select small"
            aria-label={`${a.label}, slot ${i + 1}`}
            value={typeof list[i] === 'string' ? (list[i] as string) : ''}
            disabled={frozen}
            onChange={(e) => applyMatchChange({ kind: 'slot', achievement: a.id, period, slot: i, ref: e.target.value || null })}
          >
            <option value="">{`Slot ${i + 1}: empty`}</option>
            {refs.map((r) => (
              <option key={r} value={r}>{`Slot ${i + 1}: ${elementText(c.pack, r)}`}</option>
            ))}
          </select>
        ))}
      </div>
    </div>
  );
}

/** A G410-style lock line, with the offer to log the MAJOR the rule gives for scoring before the unlock. */
function LockLine({ pack, a, offer }: { pack: SeasonPack; a: Achievement; offer: boolean }) {
  const reason = unlockReason(pack, a);
  const rule = unlockRule(pack, a);
  const penalty = pack.rules.find((r) => r.id === rule)?.penalty ?? '';
  const major = /\bMAJOR\b/.test(penalty);
  return (
    <p className="pm-lock">
      <Icon name="clock" size={14} />
      <span>{reason}.</span>
      {offer && major && rule && (
        <button className="btn small" onClick={() => applyMatchChange({ kind: 'foul', side: 'committed', foul: 'major', delta: 1, rule })} title={`${rule}: ${penalty}`}>
          Log a MAJOR ({rule})
        </button>
      )}
    </p>
  );
}

function LiveCounterItem({ item, c, review }: { item: ScorerItem; c: RowCtx; review: boolean }) {
  const a = item.achievement;
  const s = c.result.byAchievement[a.id];
  const locked = isLocked(c.pack, a, c.clock);
  const notStarted = c.clock.matchS == null;
  const lands = landsInText(c.pack, a, c.clock.matchS);
  const total = s?.count ?? 0;
  const pts = s?.points ?? 0;
  const landing = c.clock.matchS == null ? null : assignPeriod(c.pack, c.clock.matchS, a).scoresAs;
  const here = landing ? counterInPeriod(c.pack, c.sheet, a.id, landing) : 0;
  return (
    <div className="pm-item">
      <ItemHead a={a} points={`${pts} ${pts === 1 ? 'point' : 'points'}`} extra={<span className="pm-item-sub">{pointsWords(c.pack, a)}</span>} />
      {review ? (
        <div className="pm-item-body">
          {(['auto', 'teleop'] as const)
            .filter((p) => (a.points?.[p] ?? 0) !== 0 || a.autoCutoff)
            .map((p) => {
              const n = counterInPeriod(c.pack, c.sheet, a.id, p);
              const name = periodName(c.pack, p);
              return (
                <span key={p} className="pm-counter-row">
                  <span className="pm-counter-label">{name}</span>
                  <Counter label={`${a.label}, ${name}`} value={n} onStep={(d) => applyMatchChange({ kind: 'counter', achievement: a.id, delta: d, period: p })} />
                </span>
              );
            })}
        </div>
      ) : (
        <div className="pm-item-body">
          <Counter
            label={`${a.label} count`}
            value={total}
            valueText={`${total}, ${plural(pts, 'point')}`}
            disabled={notStarted || locked}
            canLess={here > 0}
            onStep={(d) => applyMatchChange({ kind: 'counter', achievement: a.id, delta: d })}
          />
          <span className="pm-item-sub">
            {s ? `AUTO ${s.auto.count} · TELEOP ${s.teleop.count}` : ''}
            {lands ? ` · ${lands}` : notStarted ? ' · Starts with the match' : ''}
          </span>
        </div>
      )}
      {c.sim && c.sim.tipAchievement === a.id && (
        <p className="pm-item-note" data-practice-sim-tips>
          <Icon name="robot" size={13} /> {`Counted by the simulator: ${c.sim.tipLabel}.`}
        </p>
      )}
      {locked && !notStarted && <LockLine pack={c.pack} a={a} offer={c.clock.status === 'running'} />}
    </div>
  );
}

function AtRestItem({ item, c }: { item: ScorerItem; c: RowCtx }) {
  const { achievement: a, period } = item;
  const cur = c.sheet.values[a.id]?.[period];
  const n = typeof cur === 'number' ? cur : 0;
  const s = c.result.byAchievement[a.id];
  const pts = s ? s[period].points : 0;
  const sides = a.sides === 'both' ? 'Either alliance’s pieces count.' : null;
  const filled = c.sim?.prefill.find((p) => p.achievement === a.id && p.period === period);
  return (
    <div className="pm-item">
      <ItemHead a={a} points={`${pts} ${pts === 1 ? 'point' : 'points'}`} extra={<span className="pm-item-sub">{pointsWords(c.pack, a)}</span>} />
      <div className="pm-item-body">
        <Counter label={`${a.label} at rest`} value={n} valueText={`${n}, ${plural(pts, 'point')}`} onStep={(d) => applyMatchChange({ kind: 'set', achievement: a.id, period, value: n + d })} />
        {sides && <span className="pm-item-sub">{sides}</span>}
      </div>
      {filled && (
        <p className="pm-item-note" data-practice-sim-prefill>
          <Icon name="robot" size={13} /> {`Filled in from the simulator at the end: ${filled.value} (${simLabel({ first: null, then: null })}). Correct it if it is wrong.`}
        </p>
      )}
    </div>
  );
}

function StackItem({ item, c }: { item: ScorerItem; c: RowCtx }) {
  const a = item.achievement;
  const spec = a.stack;
  if (!spec) return null;
  const cur = c.sheet.values[a.id]?.teleop;
  const stacks = Array.from({ length: spec.count }, (_, i) => (Array.isArray(cur) && Array.isArray((cur as unknown[])[i]) ? ((cur as unknown[][])[i] as string[]) : []));
  const locked = isLocked(c.pack, a, c.clock);
  // Owned elements first (+Red, +Blue), then the others (+POLLEN).
  const refs = elementRefs(c.pack, spec.elements).sort((x, y) => Number(!x.includes(':')) - Number(!y.includes(':')));
  const s = c.result.byAchievement[a.id];
  const pts = s?.points ?? 0;
  const short = (ref: string) => {
    const [el, al] = ref.split(':');
    if (al) return `+${al[0].toUpperCase()}${al.slice(1)}`;
    return `+${c.pack.elements.find((e) => e.id === el)?.label ?? el}`;
  };
  return (
    <div className="pm-item pm-stack-item">
      <ItemHead a={a} points={`${pts} ${pts === 1 ? 'point' : 'points'}`} extra={<span className="pm-item-sub">{`${spec.perElementIfOwned} per piece in a ${a.label} you own`}</span>} />
      {locked && <LockLine pack={c.pack} a={a} offer={c.clock.status === 'running'} />}
      <div className="pm-stacks">
        {stacks.map((st, i) => {
          const name = spec.names[i] ?? `${a.label} ${i + 1}`;
          const w = stackWords(c.pack, a, st, c.alliance);
          return (
            <div key={i} className={`pm-stack ${w.mine ? 'mine' : ''}`} role="group" aria-label={`${a.label}: ${name}`}>
              <div className="pm-stack-name">{name}</div>
              <ol className="pm-stack-pieces" aria-label={`${name}, top to bottom`}>
                {st.length === 0 && <li className="pm-stack-empty">Empty</li>}
                {[...st].reverse().map((ref, k) => (
                  <li key={`${k}-${ref}`} className={`pm-piece ${ref.includes(':') ? ref.split(':')[1] : 'neutral'}`}>
                    {ref.endsWith(':red') || ref.endsWith(':blue') ? <AllianceMark alliance={ref.endsWith(':red') ? 'red' : 'blue'} /> : <span className="pm-swatch" aria-hidden />}
                    {cap(elementText(c.pack, ref))}
                    {k === 0 && <span className="sr-only"> (top)</span>}
                  </li>
                ))}
              </ol>
              <div className="pm-stack-owner">{w.owner}</div>
              {w.bonus && <div className="pm-stack-bonus">{w.bonus}</div>}
              <div className="pm-stack-btns">
                {refs.map((r) => (
                  <button
                    key={r}
                    className="btn small"
                    disabled={locked || st.length >= STACK_MAX}
                    aria-label={`Add ${elementText(c.pack, r)} to ${name}`}
                    title={`Add ${elementText(c.pack, r)} on top`}
                    onClick={() => applyMatchChange({ kind: 'stackAdd', achievement: a.id, stack: i, ref: r })}
                  >
                    {short(r)}
                  </button>
                ))}
              </div>
              <button
                className="btn small ghost pm-stack-pop"
                disabled={locked || !st.length}
                aria-label={`Remove the top piece of ${name}`}
                title="Remove the top piece"
                onClick={() => applyMatchChange({ kind: 'stackPop', achievement: a.id, stack: i })}
              >
                <Icon name="x" size={13} /> Remove top
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ItemFor({ item, c, review }: { item: ScorerItem; c: RowCtx; review?: boolean }) {
  switch (item.achievement.input) {
    case 'toggle':
      return <ToggleItem item={item} c={c} />;
    case 'levels':
      return <LevelsItem item={item} c={c} />;
    case 'pattern':
      return <PatternItem item={item} c={c} />;
    case 'stack':
      return <StackItem item={item} c={c} />;
    case 'counter':
      return !assessList(item.achievement).length || assessList(item.achievement).includes('live') ? (
        <LiveCounterItem item={item} c={c} review={!!review} />
      ) : (
        <AtRestItem item={item} c={c} />
      );
  }
}

// ------------------------------------------------------------------------------------------------ fouls

function FoulSide({ side, pack, sheet }: { side: 'committed' | 'received'; pack: SeasonPack; sheet: MatchSheet }) {
  const [rule, setRule] = useState('');
  const ruleId = useId();
  const tally = sheet.fouls[side];
  const title = side === 'committed' ? 'Fouls we committed' : 'Fouls credited to us';
  const sub =
    side === 'committed'
      ? `Credited to the opponent: MINOR ${pack.fouls.minor}, MAJOR ${pack.fouls.major} each.`
      : `Added to our total: MINOR ${pack.fouls.minor}, MAJOR ${pack.fouls.major} each.`;
  return (
    <div className="pm-item">
      <div className="pm-item-head">
        <span className="pm-item-name">{title}</span>
      </div>
      <p className="pm-item-note">{sub}</p>
      <div className="pm-item-body">
        {(['minor', 'major'] as const).map((f) => (
          <span key={f} className="pm-counter-row">
            <span className="pm-counter-label">{f.toUpperCase()}</span>
            <Counter label={`${title}, ${f.toUpperCase()}`} value={tally[f]} onStep={(d) => applyMatchChange({ kind: 'foul', side, foul: f, delta: d, rule: d > 0 ? rule || null : null })} />
          </span>
        ))}
      </div>
      {side === 'committed' && pack.rules.length > 0 && (
        <div className="pm-foul-rule">
          <label htmlFor={ruleId}>Rule for the next foul (optional)</label>
          <select id={ruleId} className="select small" value={rule} onChange={(e) => setRule(e.target.value)}>
            <option value="">No rule</option>
            {pack.rules
              .filter((r) => !r.role)
              .map((r) => (
                <option key={r.id} value={r.id}>{`${r.id}: ${r.headline}`}</option>
              ))}
          </select>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the panel

export function Scorer({
  pack,
  sheet,
  result,
  clock,
  mode,
  alliance,
  autoConfirmed,
  reviewed,
  sim = null,
}: {
  pack: SeasonPack;
  sheet: MatchSheet;
  result: ScoreResult;
  clock: ClockFacts;
  mode: MatchMode;
  alliance: AllianceId;
  autoConfirmed: boolean;
  reviewed: boolean;
  /** Sim match (practice/simMatch.ts), or null for a match you score. */
  sim?: SimScorer | null;
}) {
  const groups = scorerGroups(pack);
  const c: RowCtx = { pack, sheet, result, clock, mode, alliance, frozen: autoConfirmed, sim };
  const autoPeriods = seasonTiming(pack).periods.filter((p) => p.kind === 'auto');
  const autoEnd = autoPeriods.length ? autoPeriods[autoPeriods.length - 1].endS : 0;
  const autoOver = clock.status === 'ended' || (clock.matchS != null && clock.matchS >= autoEnd);
  const asking = autoOver && !autoConfirmed && groups.endOfAuto.length > 0;
  const ended = clock.status === 'ended';
  const autoNames = groups.endOfAuto.map((i) => `${i.achievement.label}${i.achievement.input === 'toggle' && i.achievement.points?.teleop !== undefined ? ' (AUTO)' : ''}`);
  const liveCounters = groups.live.filter((i) => i.achievement.input === 'counter');

  return (
    <section className="pm-scorer" aria-label="Scoring">
      {groups.endOfAuto.length > 0 && (
        <div className={`pm-group panel ${asking ? 'asking' : ''}`} data-practice-snapshot={asking ? 'ask' : autoConfirmed ? 'confirmed' : 'open'}>
          <div className="pm-group-head">
            <h2>AUTO</h2>
            {autoConfirmed ? (
              <>
                <span className="badge ok">
                  <Icon name="check" size={13} /> Confirmed
                </span>
                <button className="btn small" onClick={() => confirmAutoSnapshot(false)}>
                  Change
                </button>
              </>
            ) : asking ? (
              <>
                <span className="badge warn">
                  <Icon name="alert" size={13} /> Check now
                </span>
                <button className="btn small primary" onClick={() => confirmAutoSnapshot(true)}>
                  Confirm AUTO
                </button>
              </>
            ) : null}
          </div>
          <p className="pm-group-note">
            {asking
              ? `AUTO is over. Check ${listWords(autoNames)} as the robot stopped, then confirm to freeze them.`
              : `Set ${listWords(autoNames)} as they are when AUTO ends.`}
          </p>
          {sim && (
            <p className="pm-item-note" data-practice-sim-snapshot>
              <Icon name="robot" size={13} />{' '}
              {sim.snapshot
                ? snapshotText(sim.snapshot)
                : sim.poseLabels.length
                  ? `Sim match: ${listWords(sim.poseLabels)} ${sim.poseLabels.length === 1 ? 'is' : 'are'} set from the simulator's pose when AUTO ends.`
                  : `Sim match: these rules have nothing to judge from the robot pose. Set ${listWords(autoNames)} by hand.`}
            </p>
          )}
          <div className="pm-items">
            {groups.endOfAuto.map((i) => (
              <ItemFor key={`${i.achievement.id}-${i.period}`} item={i} c={c} />
            ))}
          </div>
        </div>
      )}

      {groups.live.length > 0 && (
        <div className="pm-group panel">
          <div className="pm-group-head">
            <h2>TELEOP</h2>
          </div>
          <p className="pm-group-note">Each change counts in the period it happens. {shortcutLabel('Ctrl+Z')} takes back the last one.</p>
          <div className="pm-items">
            {groups.live.map((i) => (
              <ItemFor key={`${i.achievement.id}-${i.period}`} item={i} c={c} />
            ))}
          </div>
        </div>
      )}

      <div className={`pm-group panel ${ended && !reviewed ? 'asking' : ''}`} data-practice-review={ended ? (reviewed ? 'done' : 'open') : undefined}>
        <div className="pm-group-head">
          <h2>{ended ? 'Review' : 'At the end'}</h2>
          {ended &&
            (reviewed ? (
              <>
                <span className="badge ok">
                  <Icon name="check" size={13} /> Reviewed
                </span>
                <button className="btn small" onClick={() => finishReview(false)}>
                  Change
                </button>
              </>
            ) : (
              <button className="btn small primary" onClick={() => finishReview(true)}>
                Finish review
              </button>
            ))}
        </div>
        <p className="pm-group-note">
          {ended
            ? 'The match is over. Enter what is there now that every piece has stopped moving, and correct any count.'
            : 'Fill these in when the match is over and every piece has stopped moving.'}
        </p>
        <div className="pm-items">
          {groups.atEnd.map((i) => (
            <ItemFor key={`${i.achievement.id}-${i.period}`} item={i} c={c} />
          ))}
          {ended && liveCounters.map((i) => <ItemFor key={`review-${i.achievement.id}`} item={i} c={c} review />)}
          {groups.atEnd.length === 0 && !ended && <p className="pm-item-note">These rules have nothing to enter at the end.</p>}
          {sim && !ended && groups.atEnd.some((i) => sim.gauges.includes(i.achievement.id)) && (
            <p className="pm-item-note">
              <Icon name="robot" size={13} /> Sim match: the simulator&rsquo;s counts of what is at rest fill in here when the match ends, never during it.
            </p>
          )}
        </div>
      </div>

      <div className="pm-group panel">
        <div className="pm-group-head">
          <h2>Fouls</h2>
        </div>
        <div className="pm-items">
          <FoulSide side="committed" pack={pack} sheet={sheet} />
          {mode === 'two' && <FoulSide side="received" pack={pack} sheet={sheet} />}
        </div>
      </div>
    </section>
  );
}
