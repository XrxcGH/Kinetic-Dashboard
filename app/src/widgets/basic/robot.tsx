// Robot widgets: match timer, OpMode control, telemetry mirror, log, and alerts.
//
// An exception to the rule that widgets import no feature module: the Match timer's `practice` mode imports
// practice/clockStore.ts (one practice clock for the whole app), so a Dashboard tab can show the practice match.
// clockStore imports nothing from widgets or pages.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { LogLevel, LogMsg } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { robotNowMs, useRobot } from '../../robot/store';
import { useRobotLive, useThrottledRobot } from '../../dashboard/widgetEnv';
import { formatClock } from '../../lib/format';
import { OPMODE_PICK_KEY, usePersistentState } from '../../lib/storage';
import { listText, plural } from '../../lib/text';
import { initSwapText, pickOpMode, useConfirmInit, useInitSwap } from '../../robot/initGuard';
import { UseInit } from '../../components/UseInit';
import { isIdleOpMode, matchTimerTotal, OFF_NOT_RESPONDING, opModeButtonTitles } from '../../robot/opMode';
import { OPMODE } from '../../robot/contact';
import { useLastOpMode } from '../../robot/lastOpMode';
import { autoNoticeText, useAutoNotice } from '../../robot/autoNotice';
import { useNotResponding } from '../../robot/reach';
import { useOldSince } from '../../robot/selectors';
import { useCompetitionOffKind } from '../../components/notConnected';
import { opModeGroups } from '../../lib/opModeOrder';
import { notifyOpModeFailed } from '../../robot/stopOpMode';
import { useEscStops } from '../../robot/autoStop';
import { matchTimerEndgame, secondsLabel, useSeasonTiming } from '../../lib/season';
import type { SeasonTiming } from '@shared/season';
import { armPracticeClock, practiceCaption, practiceClockNow, useFollowActive, usePracticeClock, usePracticeClockView } from '../../practice/clockStore';
import { flowFace } from '../../practice/matchFlow';
import { PICK_UP_LINE, timerCueSchedule, toneName } from '../../practice/soundCues';
import { useTimerCues } from '../../practice/timerCues';
import '../../practice/matchRuntime';
import { Check, Field, FieldGrid, NumberInput, Seg, StateIcon, WidgetState, clamp, measureEm, useFontsVersion } from './common';

// ------------------------------------------------------------------------------------------------ match timer

/** Period lengths and the endgame threshold: unset (the default) follows Settings > Project > Season rules. */
interface TimerCfg {
  /** `robot`: counts down the running OpMode's period; `stopwatch`: counts up; `practice`: the practice match clock. */
  mode: 'robot' | 'stopwatch' | 'practice';
  /** Mode `robot`: the period whose length shows while no OpMode runs.  Unset: 0:00. */
  period?: 'auto' | 'teleop';
  autoSec?: number;
  teleopSec?: number;
  endgameSec?: number;
  /** Mode `robot`: play the endgame and end sounds (practice/timerCues.ts).  Off by default. */
  cues?: boolean;
}

type TimerTimes = Pick<TimerCfg, 'autoSec' | 'teleopSec' | 'endgameSec'>;

/**
 * The numbers set in the widget.  Layouts saved before the season rules stored the old defaults (30, 120, and 20) in
 * every Match timer, so that exact set means "not changed" and follows the season like an empty one.
 */
function timerOverrides(c: TimerCfg): TimerTimes {
  if (c.autoSec === 30 && c.teleopSec === 120 && c.endgameSec === 20) return {};
  return { autoSec: c.autoSec, teleopSec: c.teleopSec, endgameSec: c.endgameSec };
}

/**
 * Giant digits that fill the card, colored by the time left (calm while waiting, green while running, amber in the
 * endgame, red in the last 10 seconds), with the match phase in a pill above and the time left as a thin bar below.
 * The period lengths and the endgame (its threshold and label, from the pack's `style: endgame` cue) come from the
 * season timing (lib/season.ts); numbers set in the widget's settings still win.  Mode `practice` shows the practice
 * match clock instead (PracticeTimer).
 */
function MatchTimer(props: WidgetProps<TimerCfg>) {
  return props.config.mode === 'practice' ? <PracticeTimer {...props} /> : <RobotTimer {...props} />;
}

/** The phase pill, the digits, and the time-left bar that every timer mode draws. */
function TimerFace({ cls, phase, glyph, text, left, muted, bar: wantBar, label, width, height }: {
  cls: string;
  /** The pill text: the phase in words (the state is never color alone). */
  phase: string;
  glyph: string;
  /** "2:30". */
  text: string;
  /** Share of the time left, 0..1 (the bar). */
  left: number;
  /** Nothing runs: the digits are a placeholder, so they are muted. */
  muted?: boolean;
  /** Draw the bar (when the card is tall enough). */
  bar: boolean;
  /** The screen reader text. */
  label: string;
  width: number;
  height: number;
}) {
  // Every digit sits in a cell of the same width, so the time does not wobble as it counts.
  const em = [...text].reduce((w, ch) => w + (ch === ':' ? 0.3 : 0.62), 0);
  const pill = height >= 44;
  const pillH = !pill ? 0 : height >= 96 ? 30 : 22;
  const bar = wantBar && height >= 110;
  // The pill, the bar, and the 4 px gaps between the parts come off the height, and the digits get one pixel of font
  // size per pixel left: their text box is taller than the 0.9 em line they sit on, so this keeps it out of the
  // card's padding.
  const parts = (pill ? 1 : 0) + 1 + (bar ? 1 : 0);
  const gaps = (parts - 1) * 4;
  const font = clamp(Math.min((width * 0.94) / em, height - pillH - (bar ? 10 : 0) - gaps), 14, 440);
  return (
    <div className={`bw-timer ${cls}`} role="timer" aria-label={label}>
      {pill && (
        <span className={`bw-timer-phase ${height >= 96 ? '' : 'small'}`}>
          <span aria-hidden>{glyph}</span>
          <span className="truncate" title={phase}>
            {phase}
          </span>
        </span>
      )}
      <span className="bw-timer-time" style={{ fontSize: font, color: muted ? 'var(--muted)' : undefined }} aria-hidden>
        {[...text].map((ch, i) => (
          <span key={i} className={ch === ':' ? 'colon' : 'digit'}>
            {ch}
          </span>
        ))}
      </span>
      {bar && (
        <span className="bw-timer-bar" aria-hidden>
          <span style={{ transform: `scaleX(${left})` }} />
        </span>
      )}
    </div>
  );
}

/**
 * The countdown of the running OpMode's period (mode `robot`), or a count-up while it runs (mode `stopwatch`).  With
 * `cues` on (mode `robot` only), the endgame and end sounds play as the countdown reaches them.  While the robot is silent,
 * and after the connection is lost, it holds the time of the last contact; the sounds still follow a silent robot's OpMode.
 */
function RobotTimer({ config, width, height }: WidgetProps<TimerCfg>) {
  const timing = useSeasonTiming();
  const seasonEndgame = matchTimerEndgame(timing);
  const set = timerOverrides(config);
  const reported = useRobot((s) => s.opModeState);
  const lastOp = useLastOpMode((s) => s.last);
  const oldAt = useOldSince([OPMODE]);
  const old = oldAt != null;
  const state = reported ?? (old ? lastOp : null);
  const opModes = useRobot((s) => s.opModes);
  const [, tick] = useState(0);
  const flavor = useMemo(() => opModes.find((o) => o.name === state?.name)?.flavor, [opModes, state?.name]);
  const running = state?.state === 'RUNNING' && !isIdleOpMode(state.name);
  const inInit = state?.state === 'INIT' && !isIdleOpMode(state.name);
  // The clock only needs to redraw while an OpMode runs.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => tick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, [running]);

  const stopwatch = config.mode === 'stopwatch';
  const active = running || inInit;
  const auto = active && flavor === 'AUTONOMOUS';
  const known = matchTimerTotal(active ? (auto ? 'auto' : 'teleop') : null, config.period, {
    auto: set.autoSec ?? timing.autoS,
    teleop: set.teleopSec ?? timing.teleopS,
  });
  const total = known ?? 0;
  const endgameSec = set.endgameSec ?? seasonEndgame?.seconds;
  const endgameLabel = seasonEndgame?.label ?? 'Endgame';
  const runS = running ? Math.max(0, (robotNowMs() - state!.ts) / 1000) : 0;
  const elapsed = running && old ? Math.max(0, runS - (performance.now() - oldAt) / 1000) : runS;
  const seconds = stopwatch ? elapsed : running ? Math.max(0, total - elapsed) : total;
  const over = !stopwatch && running && seconds <= 0;
  const last = !stopwatch && running && seconds <= 10;
  const endgame = !stopwatch && running && !auto && endgameSec != null && seconds <= endgameSec;
  const cls = old ? 'idle' : over ? 'over' : last ? 'last' : endgame ? 'endgame' : running ? 'running' : inInit ? 'init' : 'idle';
  const cueTone = timing.cues.find((c) => c.style === 'endgame')?.tone;
  const cueSchedule = useMemo(
    () => timerCueSchedule({ auto, totalS: total, endgameS: endgameSec, endgameLabel, endgameTone: cueTone ? toneName(cueTone) : undefined }),
    [auto, total, endgameSec, endgameLabel, cueTone],
  );
  // Live robot only: a replay or a log scrubbed past 0:00 never sounds.  A practice match plays its own sounds.
  const live = useRobot((s) => s.source === 'live');
  const practiceBusy = usePracticeClock((s) => s.clock.status === 'running' || s.flow.phase !== 'idle');
  useTimerCues(!stopwatch && live && !!config.cues, running && reported ? `${reported.name}:${reported.ts}` : null, runS, cueSchedule, practiceBusy);

  let phase: string;
  if (!reported) phase = 'OpMode unknown';
  else if (stopwatch) phase = running ? 'Running' : inInit ? 'INIT' : 'Stopped';
  else if (!running && !inInit) phase = 'Stopped';
  else phase = `${auto ? 'Autonomous' : 'TeleOp'}${inInit ? ' · INIT' : over ? ' · Time' : endgame ? ` · ${endgameLabel}` : ''}`;
  const glyph = !reported ? '○' : over ? '■' : running ? '●' : inInit ? '◐' : '■';

  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const left = stopwatch || total <= 0 ? 0 : clamp(seconds / total, 0, 1);
  return (
    <TimerFace
      cls={cls}
      phase={phase}
      glyph={glyph}
      text={`${m}:${String(s).padStart(2, '0')}`}
      left={left}
      muted={!active || old}
      bar={!stopwatch}
      label={!stopwatch && known == null ? phase : `${phase}, ${plural(m, 'minute')} ${plural(s, 'second')}${stopwatch || !active ? '' : ' left'}`}
      width={width}
      height={height}
    />
  );
}

/**
 * The practice match clock (practice/clockStore.ts): AUTO, the transition, and TELEOP of the
 * season rules in field style (2:30 to 2:00 through AUTO, 0:08 to 0:01 in the transition, 2:00 to 0:00 in TELEOP).
 * The phase name and the cue text are always in the pill (never color alone), and nothing pulses (reduced motion needs
 * no special case).  It shares the Practice page's flow: Setup, the 6 s countdown after Ready ("6" to "1", then
 * "Go"), and the match, with the spoken lines written in the pill; the sounds and Kinetic's STOPs run while it is on screen
 * (practice/matchRuntime.ts).  With Follow the robot on (off by default), an Autonomous OpMode start on the robot starts
 * the match, unless competition mode is on.  The widget's own period numbers do not apply: a practice match follows
 * the season.
 */
function PracticeTimer({ width, height }: WidgetProps<TimerCfg>) {
  const timing = useSeasonTiming();
  const view = usePracticeClockView(timing);
  const follow = useFollowActive();
  const flow = usePracticeClock((st) => st.flow);
  useEffect(() => armPracticeClock(), []);
  const face = flowFace(flow, practiceClockNow());
  const caption = practiceCaption();
  // The spoken lines are written in the pill (cues are already in the status text).
  const spokenLine = caption && (caption === PICK_UP_LINE || /^(\d|Go)$/.test(caption)) ? caption : null;
  const running = view.status === 'running';
  const ended = view.status === 'ended';
  const last = running && view.phase !== 'transition' && view.displayS <= 10;
  const cls = face ? (flow.phase === 'setup' ? 'idle' : 'init') : ended ? 'over' : last ? 'last' : view.endgame ? 'endgame' : view.handsOff ? 'init' : running ? 'running' : 'idle';
  const phase = face
    ? face.label
    : view.status === 'ready'
      ? follow
        ? 'Ready · Follows the robot'
        : 'Ready'
      : spokenLine && running
        ? `${view.phaseLabel} · ${spokenLine}`
        : view.statusText;
  const glyph = face ? (flow.phase === 'setup' ? '○' : '◐') : ended ? '■' : view.handsOff ? '◐' : running ? '●' : '○';
  const shown = Math.max(0, Math.ceil(view.displayS - 1e-6));
  const m = Math.floor(shown / 60);
  const s = shown % 60;
  return (
    <TimerFace
      cls={cls}
      phase={phase}
      glyph={glyph}
      text={face?.digits ?? view.clockText}
      left={view.status === 'ready' || face ? 1 : clamp(1 - view.progress, 0, 1)}
      bar
      label={face?.digits ? `Practice match countdown, ${face.digits}` : `Practice match, ${phase}, ${plural(m, 'minute')} ${plural(s, 'second')}${ended ? '' : ' left'}`}
      width={width}
      height={height}
    />
  );
}

export const matchTimer: WidgetDefinition<TimerCfg> = {
  type: 'match-timer',
  name: 'Match timer',
  category: 'Robot',
  description:
    'Counts down the Autonomous or TeleOp period of the season rules (Settings > Project) from the moment the OpMode starts; turns amber in the endgame and red in the last 10 seconds. Practice match mode shows the whole practice match: AUTO, the transition, and TELEOP.',
  icon: 'clock',
  bodyPadding: 8,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: () => ({ mode: 'robot' }),
  component: MatchTimer,
  settings: ({ config, setConfig }) => <MatchTimerSettings config={config} setConfig={setConfig} />,
};

const ROBOT_MODE_HINT = 'The countdown starts when an OpMode starts; the stopwatch counts up while it runs.';
const MODE_HINTS: Record<TimerCfg['mode'], string> = {
  robot: ROBOT_MODE_HINT,
  stopwatch: ROBOT_MODE_HINT,
  practice: 'The whole practice match. Start it on the Practice Match page with Set up match and Ready, or turn on Follow the robot there to start it with the robot’s Autonomous START.',
};

/** "AUTO <n> s, Transition <n> s, and TELEOP <n> s" from the season timing (the period labels and lengths). */
function practiceSummary(timing: SeasonTiming): string {
  return listText(timing.periods.map((p) => `${p.label} ${secondsLabel(p.seconds)}`));
}

/** The Match timer's settings: an empty number follows the season rules (shown as the placeholder). */
function MatchTimerSettings({ config, setConfig }: { config: TimerCfg; setConfig(patch: Partial<TimerCfg>): void }) {
  const timing = useSeasonTiming();
  const mode: TimerCfg['mode'] = config.mode === 'stopwatch' || config.mode === 'practice' ? config.mode : 'robot';
  const endgame = matchTimerEndgame(timing);
  const times = timerOverrides(config);
  // Changing one number of an old default set keeps the other two following the season.
  const setTime = (patch: TimerTimes) => setConfig({ autoSec: times.autoSec, teleopSec: times.teleopSec, endgameSec: times.endgameSec, ...patch });
  return (
    <>
      <Field label="Mode" group hint={MODE_HINTS[mode]}>
        <Seg
          label="Timer mode"
          value={mode}
          options={[
            { value: 'robot', label: 'Match countdown' },
            { value: 'stopwatch', label: 'Stopwatch' },
            { value: 'practice', label: 'Practice match' },
          ]}
          onChange={(next) => setConfig({ mode: next })}
        />
      </Field>
      {mode === 'practice' ? (
        <span className="hint bw-field-hint">
          The practice match follows the season rules in Settings &gt; Project ({practiceSummary(timing)}), so the numbers of the other modes do not apply.
        </span>
      ) : (
        <>
          <FieldGrid>
            <Field label="Autonomous (s)">
              <NumberInput value={times.autoSec} placeholder={String(timing.autoS)} onChange={(autoSec) => setTime({ autoSec })} />
            </Field>
            <Field label="TeleOp (s)">
              <NumberInput value={times.teleopSec} placeholder={String(timing.teleopS)} onChange={(teleopSec) => setTime({ teleopSec })} />
            </Field>
            <Field label="Endgame, last (s)">
              <NumberInput value={times.endgameSec} placeholder={endgame ? String(endgame.seconds) : 'None'} onChange={(endgameSec) => setTime({ endgameSec })} />
            </Field>
          </FieldGrid>
          <span className="hint bw-field-hint">Leave a number empty to follow the season rules in Settings &gt; Project.</span>
          {mode === 'robot' && (
            <>
              <Field label="Period while no OpMode runs" group>
                <Seg
                  label="Period while no OpMode runs"
                  value={config.period ?? 'none'}
                  options={[
                    { value: 'none', label: 'None' },
                    { value: 'auto', label: 'Autonomous' },
                    { value: 'teleop', label: 'TeleOp' },
                  ]}
                  onChange={(p) => setConfig({ period: p === 'auto' || p === 'teleop' ? p : undefined })}
                />
              </Field>
              <Check checked={!!config.cues} onChange={(cues) => setConfig({ cues: cues || undefined })}>
                Play the endgame and end sounds
              </Check>
              <span className="hint bw-field-hint">Uses the sound settings of the Practice Match page.</span>
            </>
          )}
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ OpMode control

/**
 * How many lines `text` takes when it wraps at spaces in `room` px (Inter at `size` px and `weight`).  A word wider
 * than the room (a long OpMode name) is broken across lines, as overflow-wrap: break-word does.
 */
function wrapLineCount(text: string, room: number, size: number, weight: number): number {
  if (room <= 0) return Infinity;
  const space = measureEm(' ', 'ui', weight) * size;
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = measureEm(word, 'ui', weight) * size;
    if (used > 0 && used + space + w <= room) {
      used += space + w;
      continue;
    }
    if (used > 0) lines++;
    // A word that does not fit on a line of its own takes as many lines as its width needs.
    const extra = Math.max(0, Math.ceil(w / room) - 1);
    lines += extra;
    used = w - extra * room;
  }
  return lines;
}

/** Three steps, top to bottom and left to right: choose the OpMode, INIT it, then START (STOP ends it at any time). */
const INIT_HINT = 'Press START when the robot is clear.';
function OpModeControl({ id, width, height, editing }: WidgetProps<Record<string, never>>) {
  const opModes = useRobot((s) => s.opModes);
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const controlOn = useRobot((s) => s.hello?.features.opmodeControl);
  const competition = !!useCompetitionOffKind();
  const quiet = useNotResponding();
  // Kept on this laptop: the card is gone while another tab shows, and Auto tabs change the tab at INIT.
  const [choice, setChoice] = usePersistentState<string>(`${OPMODE_PICK_KEY}${id}`, '');
  const [busy, setBusy] = useState<string | null>(null);
  useFontsVersion();
  const active = !isIdleOpMode(state?.name) && state?.state !== 'STOPPED' ? state : null;
  // The rule of Esc: also while the state is unknown or an INIT or START is on its way.
  const canStop = useEscStops() || !!active;
  const swap = useInitSwap();
  const { focusRef, confirm } = useConfirmInit<HTMLDivElement>();
  // The OpMode in INIT or running takes the place of the (locked) choice, and never changes it.
  const shown = active?.name || choice;
  const missing = !active && !!choice && opModes.length > 0 && !opModes.some((o) => o.name === choice);
  // TeleOp, then Autonomous; inside each, the pickers' shared group and name order (lib/opModeOrder).
  const groups = useMemo(
    () =>
      (['TELEOP', 'AUTONOMOUS'] as const).flatMap((fl) =>
        opModeGroups(opModes.filter((o) => o.flavor === fl)).map((g) => ({
          key: `${fl}|${g.group}`,
          label: `${fl === 'AUTONOMOUS' ? 'Autonomous' : 'TeleOp'} · ${g.label}`,
          items: g.items,
        })),
      ),
    [opModes],
  );
  const run = async (action: 'init' | 'start' | 'stop') => {
    if (action === 'init') pickOpMode(choice);
    setBusy(action);
    try {
      const r = await useRobot.getState().opMode(action, action === 'init' ? choice : action === 'start' ? active?.name ?? undefined : undefined);
      if (!r.ok) notifyOpModeFailed(action, r.error ?? '');
    } catch (e) {
      notifyOpModeFailed(action, e);
    } finally {
      setBusy(null);
    }
  };

  const isRunning = active?.state === 'RUNNING';
  const isInit = !!active && !isRunning;
  // An autonomous that will not drive: said on the card in every layout, not only in the tooltip.
  const notice = useAutoNotice();
  const titles = opModeButtonTitles({
    connected,
    notResponding: quiet,
    competition,
    controlOn,
    state: active?.state ?? 'STOPPED',
    selected: missing ? null : choice || null,
    inInit: active?.name ?? null,
    initOnce: true,
    missing: missing ? choice : null,
    unconfirmed: swap?.to,
  });
  const hint = !connected
    ? 'Connect to the robot to run OpModes.'
    : quiet
      ? `${OFF_NOT_RESPONDING}, so INIT and START are off until it answers.`
    : isRunning
      ? notice
        ? autoNoticeText(notice)
        : `${active!.name} is running. STOP ends it.`
      : isInit
        ? swap
          ? initSwapText(swap)
        : notice
          ? autoNoticeText(notice)
          : `${active!.name} is initialized. ${INIT_HINT}`
        : groups.length === 0
          ? 'The robot has not listed any OpModes yet.'
          : missing
            ? `${choice} is not on the robot now.`
          : choice
            ? 'Press INIT to get the robot ready.'
            : 'Choose an OpMode, then press INIT.';
  // The hint under the buttons wraps (an OpMode's name can be long): 18 px lines, beside the 24 px state tile when
  // offline (13 px semibold) or across the card (12 px).  Layouts by the room there is: micro (one row), compact
  // (two rows; the hint is the tooltip), or full (two rows and the whole hint).
  // Run mode: while the layout is locked the connected step hint and the step numbers are left out (the state badge
  // and the buttons say it; the hint stays the tooltip), so the buttons get the room.  Offline keeps its line.
  const stepHint = editing || !connected;
  const showHint = stepHint || !!notice || !!swap;
  // Without the OpMode's name, which the list above has: a long one would take lines from the buttons.
  const shownHint = !connected || quiet ? hint : swap ? 'Confirm it above to START.' : notice ? `${notice.title}.` : isRunning ? 'Running. STOP ends it.' : isInit ? INIT_HINT : hint;
  const linesOf = (text: string) => wrapLineCount(text, connected ? width - 2 : width - 34, connected ? 12 : 13, connected ? 400 : 600);
  const hintLines = Math.max(linesOf(shownHint), connected && stepHint ? linesOf(INIT_HINT) : 1);
  const hintH = Math.max(connected ? 18 : 24, hintLines * 18);
  // A warning can come at any time in INIT: its line is kept free, so START and STOP stay as they are.
  const hintRoom = 8 + (showHint ? hintH : 18);
  const micro = height < 52;
  // Full: the list (36), the buttons (28 or more), and the hint, 8 px apart.
  const compact = height < 104 || height - 36 - 8 - hintRoom < 28;
  const numbered = !compact && stepHint && width >= 330;
  const btnH = compact ? clamp(height - 32, 22, 36) : clamp(height - 36 - 8 - hintRoom, 28, 60);
  const stateWord = !connected ? 'Offline' : isRunning ? 'Running' : isInit ? 'INIT' : state ? 'Stopped' : 'Unknown';
  const step = (n: number) =>
    numbered ? (
      <span className="bw-op-step" aria-hidden>
        {n}
      </span>
    ) : null;

  // The OpMode list gets the room it needs first: "Choose an OpMode…" (or the chosen name) must never be cut off.
  // The state badge beside it drops its mark and keeps the word, then leaves the row (it stays in the accessibility
  // tree, and the buttons and the tooltip still say the state).  It never shrinks to a bare mark: a small round shape
  // with no word read like a button.
  const selFont = compact || micro ? 12 : 13;
  const longPlaceholder = 'Choose an OpMode…';
  // Text, the select's 12 px left padding, about 34 px for its arrow and right padding, and slack for the font.
  const selNeed = (text: string) => measureEm(text, 'ui', 400) * selFont + 60;
  const stepW = numbered ? 26 : 0;
  const wordBadgeW = measureEm(stateWord, 'ui', 600) * 12 + 42;
  const plainBadgeW = measureEm(stateWord, 'ui', 600) * 12 + 26;
  const room = width - stepW;
  const need = selNeed(shown || longPlaceholder);
  const badge = room - need - 8 >= wordBadgeW ? 'word' : room - need - 8 >= plainBadgeW ? 'plain' : 'hidden';
  const microInitW = measureEm('INIT', 'ui', 700, 0.03) * 12 + 18;
  const rowH = clamp(height, 22, 28);
  const selRoom = micro ? width - microInitW - 6 - (canStop ? rowH + 6 : 0) : badge === 'hidden' ? room : room - 8 - (badge === 'word' ? wordBadgeW : plainBadgeW);
  // Truly too narrow (the smallest grid at the smallest size): a shorter placeholder instead of a cut-off one.
  const placeholder = selNeed(longPlaceholder) <= selRoom ? longPlaceholder : 'OpMode…';

  const select = (
    <select
      className={`select ${compact ? 'small' : ''}`}
      style={micro ? { height: clamp(height, 22, 28) } : undefined}
      value={shown}
      onChange={(e) => {
        setChoice(e.target.value);
        pickOpMode(e.target.value);
      }}
      disabled={!connected || !!active}
      aria-label="OpMode"
      title={active ? `${active.name}${active.name === choice ? '' : ' (not picked here)'}. Stop it to choose another one` : choice || (connected ? 'Choose an OpMode' : 'Connect to the robot to choose an OpMode')}
    >
      <option value="" disabled>
        {placeholder}
      </option>
      {shown && !opModes.some((o) => o.name === shown) && <option value={shown}>{missing ? `${choice} (not on the robot)` : shown}</option>}
      {groups.map((g) => (
        <optgroup key={g.key} label={g.label}>
          {g.items.map((o) => (
            <option key={o.name} value={o.name}>
              {o.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
  // In the place of the list or the name, away from START: another OpMode took the place of the one initialized here.
  const confirmBtn = swap && (
    <UseInit
      key={swap.to}
      name={swap.to}
      className="bw-opmode-confirm"
      style={{ height: micro ? clamp(height, 22, 28) : compact ? undefined : 36 }}
      onUse={() => confirm(swap.to)}
      title={initSwapText(swap)}
    >
      Use {swap.to}? {swap.replaced ? 'It replaced' : 'You chose'} {swap.from}
    </UseInit>
  );
  // Disabled buttons keep their identity (op-keep: outlined in their own color, the label still readable).
  const initBtn = (
    <button
      type="button"
      className={`btn primary bw-op op-keep ${busy === 'init' ? 'busy' : ''}`}
      disabled={!connected || quiet || !choice || missing || !!active}
      onClick={() => run('init')}
      title={titles.init}
    >
      {step(2)}
      INIT
    </button>
  );
  const startBtn = (
    <button
      type="button"
      className={`btn go bw-op op-keep ${busy === 'start' ? 'busy' : ''}`}
      disabled={!isInit || quiet || !!swap}
      onClick={() => run('start')}
      title={titles.start}
    >
      {step(3)}
      <span className="bw-op-glyph" aria-hidden>
        ▶
      </span>
      {isInit && !micro && btnH >= 30 && active.name !== choice ? (
        <span className={`bw-op-start ${btnH < 36 ? 'low' : ''}`}>
          START <small className="truncate">{active.name}</small>
        </span>
      ) : (
        'START'
      )}
    </button>
  );
  const stopBtn = (
    <button
      type="button"
      className={`btn stop op-stop bw-op op-keep ${busy === 'stop' ? 'busy' : ''}`}
      disabled={!canStop}
      onClick={() => run('stop')}
      title={!connected ? 'Connect to the robot first' : 'Stop the OpMode. The Driver Station stays the emergency stop.'}
    >
      <span className="bw-op-glyph" aria-hidden>
        ■
      </span>
      STOP
    </button>
  );

  if (micro) {
    // One row with only what the current step needs.  Idle: the OpMode list and INIT, and STOP while an OpMode may run.
    // Active: the OpMode's name and state (the list is locked then anyway), START after INIT, and STOP.
    const square = (
      <button
        type="button"
        className={`btn stop op-stop bw-op square ${busy === 'stop' ? 'busy' : ''}`}
        style={{ width: rowH }}
        onClick={() => run('stop')}
        aria-label="STOP"
        title="Stop the OpMode. The Driver Station stays the emergency stop."
      >
        <span aria-hidden>■</span>
      </button>
    );
    if (!active) {
      return (
        <div className="bw-opmode micro narrow" title={hint}>
          <div className="bw-opmode-top" style={{ height: rowH }}>
            {select}
            {initBtn}
            {canStop && square}
          </div>
        </div>
      );
    }
    // Micro buttons: 12 px Inter 700 with 0.03 em tracking, 8 px side padding, and a 1 px border.
    const btnW = (label: string) => measureEm(label, 'ui', 700, 0.03) * 12 + 18;
    const nameRoom = width - (isInit ? btnW('START') + 6 : 0) - btnW('STOP') - 6;
    // Too little room for the name: STOP becomes a square ■ (its name stays in aria-label and the tooltip).
    const squareStop = nameRoom < 60;
    const word = isRunning ? 'running' : 'initialized';
    return (
      <div className="bw-opmode micro narrow" title={hint}>
        <div ref={focusRef} tabIndex={-1} className="bw-opmode-top" role="group" aria-label="OpMode controls" style={{ height: rowH }}>
          {confirmBtn ?? (
            <span className="bw-opmode-active" role="status" aria-label={`OpMode ${active.name}, ${word}`} title={`${active.name} (${word})`}>
              <span className={`bw-opmode-active-mark ${isRunning ? 'running' : 'init'}`} aria-hidden>
                {isRunning ? '●' : '◐'}
              </span>
              <span className="truncate">{active.name}</span>
              {notice && <span className="truncate bw-opmode-notice">{notice.short}</span>}
            </span>
          )}
          {isInit && startBtn}
          {squareStop ? square : stopBtn}
        </div>
      </div>
    );
  }
  return (
    <div className={`bw-opmode ${compact ? 'compact' : ''} ${width < 264 ? 'narrow' : ''} ${width < 200 ? 'tight' : ''}`} title={compact || !stepHint || notice || swap ? hint : undefined}>
      <div className="bw-opmode-top">
        {step(1)}
        {confirmBtn ??
          (notice && compact ? (
            <span className="bw-opmode-active">
              <span className="truncate">{active?.name}</span>
              <span className="truncate bw-opmode-notice">{notice.short}</span>
            </span>
          ) : (
            select
          ))}
        <span
          className={`badge ${isRunning ? 'ok' : isInit ? 'warn' : 'off'} bw-opmode-state ${badge === 'hidden' ? 'sr-only' : ''}`}
          role="status"
          aria-label={`OpMode state: ${stateWord}`}
          title={`OpMode state: ${stateWord}`}
        >
          {badge === 'word' && (connected ? <span aria-hidden>{isRunning ? '●' : isInit ? '◐' : state ? '■' : '○'}</span> : <StateIcon name="offline" size={13} />)}
          {/* A live region announces its text, not its aria-label: the word stays in it (read out only) when the badge
              leaves the row. */}
          {badge === 'hidden' ? <span className="sr-only">{stateWord}</span> : stateWord}
        </span>
      </div>
      <div ref={focusRef} tabIndex={-1} className="bw-opmode-steps" role="group" aria-label="OpMode controls" style={{ height: btnH }}>
        {initBtn}
        {startBtn}
        {stopBtn}
      </div>
      {!compact &&
        showHint &&
        (connected ? (
          <span className={`hint bw-opmode-hint${notice || swap ? ' warn' : ''}`}>{shownHint}</span>
        ) : (
          <WidgetState kind="offline" compact title={hint} hint="The Driver Station app stays the emergency stop." />
        ))}
    </div>
  );
}
export const opModeControl: WidgetDefinition<Record<string, never>> = {
  type: 'opmode-control',
  name: 'OpMode control',
  category: 'Robot',
  description: 'Choose an OpMode, then INIT, START, and STOP it from the laptop. The Driver Station stays the emergency stop.',
  icon: 'play',
  defaultSize: { w: 4, h: 3 },
  // Four cells wide: on the 48 and 56 px grids a 3-cell card leaves the OpMode list only a few px beside INIT and STOP.
  minSize: { w: 4, h: 2 },
  defaultConfig: () => ({}),
  component: OpModeControl,
};

// ------------------------------------------------------------------------------------------------ telemetry

function Telemetry({ config, width }: WidgetProps<{ fontSize?: number }>) {
  const tel = useThrottledRobot((s) => s.telemetry);
  const live = useRobotLive();
  if (!tel || tel.items.length === 0)
    return live ? (
      <WidgetState kind="empty" icon="telemetry" title="No telemetry yet" hint="Start an OpMode to see its telemetry." />
    ) : (
      <WidgetState kind="offline" hint="Connect to the robot, then start an OpMode." />
    );
  const fontSize = clamp(config.fontSize ?? (width > 500 ? 15 : 13), 11, 48);
  return (
    <div className="bw-telemetry mono" style={{ fontSize }} tabIndex={0} role="group" aria-label="Telemetry of the running OpMode">
      {tel.items.map((it, i) =>
        it.k ? (
          <div key={i} className="bw-tel-line">
            <span className="bw-tel-key">{it.k}</span>
            <span className="bw-tel-value">{it.v}</span>
          </div>
        ) : (
          <div key={i} className="bw-tel-line plain">
            <span className="bw-tel-value">{it.v}</span>
          </div>
        ),
      )}
    </div>
  );
}

export const telemetry: WidgetDefinition<{ fontSize?: number }> = {
  type: 'telemetry',
  name: 'Telemetry',
  category: 'Robot',
  description: 'The Driver Station telemetry screen of the running OpMode, larger and easier to read.',
  icon: 'terminal',
  bodyPadding: 0,
  defaultSize: { w: 5, h: 5 },
  minSize: { w: 3, h: 2 },
  defaultConfig: () => ({}),
  component: Telemetry,
  settings: ({ config, setConfig }) => (
    <Field label="Font size (px)" hint="Empty = automatic (13 px, or 15 px on a wide card).">
      <NumberInput value={config.fontSize} onChange={(fontSize) => setConfig({ fontSize })} placeholder="Automatic" />
    </Field>
  ),
};

// ------------------------------------------------------------------------------------------------ log

interface LogCfg {
  minLevel: LogLevel;
  source?: string;
}
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
const LEVEL_NAME: Record<LogLevel, string> = { debug: 'Debug', info: 'Info', warn: 'Warning', error: 'Error' };

/**
 * A stable React key per message.  The store keeps each message object as it is while trimming old ones, so the
 * object itself is the identity (an index or ts + source would shift or collide).  pages/logs/LiveLog.tsx has the same
 * helper.
 */
const logIds = new WeakMap<LogMsg, number>();
let nextLogId = 1;
function logId(m: LogMsg): number {
  let id = logIds.get(m);
  if (id === undefined) {
    id = nextLogId++;
    logIds.set(m, id);
  }
  return id;
}

/** One log row; unchanged rows skip rendering when a new message arrives. */
const LogLine = memo(function LogLine({ l, offset }: { l: LogMsg; offset: number }) {
  return (
    <div className={`bw-log-line ${l.level}`}>
      <span className="bw-log-time">{formatClock(offset + l.ts, false)}</span>{' '}
      <b className="bw-log-level" title={LEVEL_NAME[l.level] ?? l.level}>
        {l.level === 'error' ? '✕' : l.level === 'warn' ? '!' : '·'}
      </b>{' '}
      <span className="bw-log-src">[{l.src}]</span> {l.msg}
    </div>
  );
});

function LogWidget({ config }: WidgetProps<LogCfg>) {
  const logs = useThrottledRobot((s) => s.logs);
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const live = useRobotLive();
  const min = LEVELS.indexOf(config.minLevel ?? 'info');
  const shown = useMemo(
    () => logs.filter((l) => LEVELS.indexOf(l.level) >= min && (!config.source || l.src === config.source)).slice(-400),
    [logs, min, config.source],
  );
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown]);
  if (shown.length === 0)
    return live ? (
      <WidgetState kind="empty" icon="list" title="No messages yet" hint="Messages at this level show up here." />
    ) : (
      <WidgetState kind="offline" hint="Connect to the robot, or replay a recording." />
    );
  // Robot clock to wall clock, rounded to 100 ms so the memoized rows do not all re-render for clock drift; the time
  // shows whole seconds.
  const offset = Math.round((Date.now() - robotNowMs()) / 100) * 100;
  return (
    <div className="bw-log-wrap">
      <div
        className="bw-log mono"
        ref={ref}
        tabIndex={0}
        role="log"
        aria-live="off"
        aria-label="Robot log"
        onScroll={(e) => {
          const el = e.currentTarget;
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          stick.current = atEnd;
          setAway(!atEnd);
        }}
      >
        {shown.map((l) => (
          <LogLine key={logId(l)} l={l} offset={offset} />
        ))}
      </div>
      {away && (
        <button
          type="button"
          className="btn small bw-log-latest"
          onClick={() => {
            const el = ref.current;
            if (el) el.scrollTop = el.scrollHeight;
            stick.current = true;
            setAway(false);
          }}
        >
          ↓ Latest
        </button>
      )}
    </div>
  );
}

export const logWidget: WidgetDefinition<LogCfg> = {
  type: 'log',
  name: 'Log',
  category: 'Robot',
  description: 'Messages from the robot: Kinetic messages, telemetry.log() lines, and OpMode events.',
  icon: 'file',
  bodyPadding: 0,
  defaultSize: { w: 6, h: 3 },
  minSize: { w: 3, h: 2 },
  defaultConfig: () => ({ minLevel: 'info' }),
  component: LogWidget,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Lowest level shown" group>
        <Seg label="Lowest level shown" value={config.minLevel ?? 'info'} options={LEVELS.map((l) => ({ value: l, label: LEVEL_NAME[l] }))} onChange={(minLevel) => setConfig({ minLevel })} />
      </Field>
      <Field label="Only this source" hint="Empty = all sources.">
        <input className="input" value={config.source ?? ''} placeholder="For example: telemetry, opmode, or dashboard" onChange={(e) => setConfig({ source: e.target.value })} />
      </Field>
    </>
  ),
};

// ------------------------------------------------------------------------------------------------ alerts

function Alerts({ id }: WidgetProps<Record<string, never>>) {
  const logs = useThrottledRobot((s) => s.logs);
  const live = useRobotLive();
  const key = `kinetic.alerts.dismissed.${id}`;
  const [dismissed, setDismissed] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(key) || 0);
    } catch {
      return 0;
    }
  });
  const alerts = useMemo(() => logs.filter((l) => l.src === 'notify' && l.ts > dismissed).slice(-50).reverse(), [logs, dismissed]);
  const clear = () => {
    const last = logs.length ? logs[logs.length - 1].ts : 0;
    setDismissed(last);
    try {
      localStorage.setItem(key, String(last));
    } catch {
      /* ignore */
    }
  };
  if (alerts.length === 0)
    return live ? (
      <WidgetState kind="clear" title="All clear" hint="Alerts from the robot stay here until you dismiss them." />
    ) : (
      <WidgetState kind="offline" hint="Connect to the robot to see its alerts." />
    );
  const offset = Date.now() - robotNowMs();
  return (
    <div className="bw-alerts">
      <div className="bw-alerts-head">
        <span className="hint">
          {plural(alerts.length, 'alert')}
        </span>
        <button type="button" className="btn ghost small" onClick={clear}>
          Dismiss all
        </button>
      </div>
      <div className="bw-alert-list" role="list">
        {alerts.map((a) => {
          const [title, ...body] = a.msg.split('\n');
          const word = a.level === 'error' ? 'Error' : a.level === 'warn' ? 'Warning' : 'Note';
          return (
            <div key={logId(a)} className={`bw-alert ${a.level}`} role={a.level === 'error' ? 'alert' : 'listitem'}>
              <span className="bw-alert-icon" role="img" aria-label={word} title={word}>
                {a.level === 'error' ? '✕' : a.level === 'warn' ? '!' : 'i'}
              </span>
              <div className="bw-alert-body">
                <b>{title}</b>
                {body.length > 0 && <div className="hint">{body.join(' ')}</div>}
              </div>
              <span className="mono bw-alert-time">{formatClock(offset + a.ts, false)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const alerts: WidgetDefinition<Record<string, never>> = {
  type: 'alerts',
  name: 'Alerts',
  category: 'Robot',
  description: 'Notifications the robot sent with Kinetic.notify(...), kept until you dismiss them.',
  icon: 'bell',
  bodyPadding: 0,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
  defaultConfig: () => ({}),
  component: Alerts,
};

export const robotWidgets = [matchTimer, opModeControl, telemetry, logWidget, alerts];
