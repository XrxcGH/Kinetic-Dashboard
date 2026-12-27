// Shared pieces for the basic widgets, in one import: settings-form helpers and topic / tunable pickers (form.tsx),
// value bindings (binding.tsx), the shared empty / waiting state (WidgetState, and the topic states here), text
// fitting (textFit.ts), and the labeled tick scale used by the bar, voltage, and slider widgets (TickScale.tsx).
//
// ---------------------------------------------------------------------------------------------------------------
// USAGE NOTE: empty and waiting states (every widget, basic or special, uses these the same way)
//
//   import { WidgetState, TopicState, useTopicState } from '../basic/common';
//
//   1. A widget that shows ONE topic (or a few) asks which state it is in, BEFORE any early return (it is a hook):
//        const v = useThrottledTopic(config.topic);
//        const st = useTopicState(config.topic, v !== undefined);   // null = draw the value
//        if (st) return <TopicState kind={st} topic={config.topic} />;
//      The kinds it returns:  'unbound' (no topic chosen)  'offline' (no robot and no replay)
//      'waiting' (connected, no value yet; shown only after 300 ms)  'missing' (the robot's full topic list arrived
//      and this topic is not in it).  'missing' and 'unbound' get a "Choose topic" button that opens the settings.
//      TopicState draws 'missing' with MissingState: neutral until an OpMode has run on this connection (many topics
//      appear only then), then amber, with a one-click "Use Drive/HeadingDeg" when one topic clearly stands in for it.
//      A widget with its own words for a missing topic takes them from missingTitle and missingHint.
//   2. Anything else uses WidgetState directly:
//        <WidgetState kind="empty" title="No messages yet" hint="..." icon="list" />
//        <WidgetState kind="clear" title="All clear" />            <WidgetState kind="error" title="Camera not available" />
//        <WidgetState kind="offline" compact title="Connect to the robot to run OpModes." />   (one-row status line)
//        <WidgetState kind="waiting" overlay />   over a ghost drawing (graphs); its parent needs position: relative
//                                                  and the class ws-host (so the offline dim skips it).
//      Props: kind, title?, hint?, icon? (StateIconName), action? ({ label, onClick, icon? } | null = none),
//      compact? (always one row), overlay?.  Text: sentence case, no trailing period on titles, a full sentence for
//      hints.  Never pass emoji or text glyphs as icons: pick a StateIconName (or add one to STATE_ICONS in
//      components/WidgetState.tsx).
//   3. Size: the state fills its box and adapts with container queries (tile only, one row, medium, large); give it
//      the widget's whole content box (height: 100%) and it never clips: a hint longer than its tier's lines is
//      dropped from view (fitStateHint; read out and in the tooltip).  Do not add your own padding around it.
//   Unbound is the 'unbound' state with the usual words and a "Choose topic" button.
// ---------------------------------------------------------------------------------------------------------------
import { useLayoutEffect, useMemo, useRef } from 'react';
import type { WidgetStateAction, WidgetStateKind, WidgetStateProps } from '../../components/WidgetState';
import { WidgetState as BaseWidgetState } from '../../components/WidgetState';
import { useRobot } from '../../robot/store';
import { useOpModeRan } from '../../robot/opModeRan';
import { useRobotLive } from '../../robot/selectors';
import { useEscStops } from '../../robot/autoStop';
import { isIdleOpMode } from '../../robot/opMode';
import { aliasFor } from '../../dashboard/topicAlias';
import { useOpenSettings, useWidgetEnv } from '../../dashboard/widgetEnv';
import { leafName } from '../../lib/format';
import { listText } from '../../lib/text';
// panelKit.css loads before basic.css, the stylesheet order the widgets were tested with (it used to come in through
// components/pickers).
import '../../components/panelKit.css';
import './basic.css';

export * from './form';
export * from './binding';
export * from './textFit';
export * from './TickScale';

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ------------------------------------------------------------------------------------------------ empty states
// WidgetState, StateIcon, and their types live in components/WidgetState.tsx (panelKit uses them too); widgets use
// the WidgetState below, which also fits the hint to the card.

export { StateIcon } from '../../components/WidgetState';
export type { StateIconName, WidgetStateAction, WidgetStateKind, WidgetStateProps } from '../../components/WidgetState';

/**
 * Drops the hint of one WidgetState from view when it does not fit the lines its size tier gives it (it would end in
 * an ellipsis, lose its last lines, or push the button out of the card): the state then steps down to the tile, the
 * title, and the button, and the hint stays read out and in the tooltip.  `data-hint-fit="off"` on the state's root
 * (basic.css) hides it; the hint is measured in its tier's form first, so a card made larger shows it again.
 * Exported for tests.
 */
export function fitStateHint(root: HTMLElement) {
  if (root.dataset.hintFit) delete root.dataset.hintFit;
  const hint = root.querySelector<HTMLElement>('.ws-hint');
  const inner = hint?.parentElement;
  // No hint, or a tier that already hides it (tiny, row, and medium forms).
  if (!hint || !inner || getComputedStyle(hint).position === 'absolute') return;
  const box = inner.getBoundingClientRect();
  const cut = hint.scrollHeight > hint.clientHeight + 1 || hint.scrollWidth > hint.clientWidth + 1;
  const pushed = [...inner.children].some((k) => {
    const r = k.getBoundingClientRect();
    return r.height > 0 && (r.bottom > box.bottom + 0.5 || r.top < box.top - 0.5);
  });
  if (cut || pushed) root.dataset.hintFit = 'off';
}

/**
 * The shared empty / waiting state (components/WidgetState.tsx) for widgets: the same props and look, plus the hint
 * fit above, re-checked whenever the card's size or the state's words change.  The compact one-row form shows no hint,
 * so it is the plain state.
 */
export function WidgetState(props: WidgetStateProps) {
  const mark = useRef<HTMLSpanElement>(null);
  const { compact, kind, title, hint } = props;
  const withAction = !!props.action;
  useLayoutEffect(() => {
    if (compact) return;
    const root = mark.current?.previousElementSibling;
    if (!(root instanceof HTMLElement) || !root.classList.contains('ws')) return;
    const fit = () => fitStateHint(root);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    // A 'waiting' state draws its words only after its short delay, and a default title or hint can change without a
    // prop change (the no-library words): fit them when they appear or change.
    const mo = new MutationObserver(fit);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [compact, kind, title, hint, withAction]);
  // The state keeps its place in the tree either way, so switching to or from compact does not remount it (and restart
  // the waiting delay).
  return (
    <>
      <BaseWidgetState {...props} />
      {!compact && <span ref={mark} hidden className="ws-fit-mark" />}
    </>
  );
}

/**
 * Which state a widget that draws `topics` shows instead of its value (null = draw the value).  Call it before any
 * early return.  `hasValue` is whether the widget has something to draw.  Several topics: 'missing' only when none of
 * them is published, 'unbound' only when none is chosen.
 */
export function useTopicState(topics: string | readonly (string | undefined)[] | undefined, hasValue: boolean): WidgetStateKind | null {
  const names = (Array.isArray(topics) ? topics : [topics]).filter((n): n is string => !!n);
  const key = names.join('\n');
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const known = useRobot((s) => (key ? key.split('\n').some((n) => n in s.topics || s.values[n] !== undefined) : false));
  if (names.length === 0) return 'unbound';
  if (hasValue) return null;
  if (!live) return 'offline';
  if (listed && !known) return 'missing';
  return 'waiting';
}

/**
 * true while an OpMode is active or after one ran on this connection (robot/opModeRan.ts), and in a replay, whose topic
 * list is complete from the start.  Many topics only appear once an OpMode creates them, so before that a missing topic
 * is nothing to act on.
 */
export function useOpModeSeen(): boolean {
  const ran = useOpModeRan((s) => s.ran);
  const now = useRobot((s) => s.source === 'replay' || !isIdleOpMode(s.opModeState?.name));
  return ran || now;
}

const quoted = (topic: string | readonly string[] | undefined): string[] =>
  (typeof topic === 'string' ? [topic] : (topic ?? [])).filter(Boolean).map((n) => `"${n}"`);

/**
 * The title for data the robot does not send, one wording everywhere: "LoopMs" isn't sent yet until an OpMode has run on
 * this connection, then "No Loop time from the robot yet".  The first names the topic (its last part), never says that
 * it will come: the name may be mistyped.  `name` is what the user calls it (the card's title, a row's or a line's
 * label); without one, the full topic path in quotes.  `row`: one of several rows on a card, so the first form uses the
 * row's own label.
 */
export function missingTitle(topic: string | readonly string[] | undefined, opModeSeen: boolean, name?: string, row = false): string {
  const names = quoted(topic);
  const what = name?.trim() || (names.length > 1 ? 'data' : (names[0] ?? 'data'));
  if (opModeSeen) return `No ${what} from the robot yet`;
  if (row) return `${what} isn't sent yet`;
  return names.length === 1 ? `"${shortName(names[0].slice(1, -1))}" isn't sent yet` : "This data isn't sent yet";
}

/** The sentence that goes with missingTitle (the tooltip on a small card): the full topic path, and what to do. */
export function missingHint(topic: string | readonly string[] | undefined, opModeSeen: boolean): string {
  const names = quoted(topic);
  const what = names.length ? listText(names) : 'this topic';
  if (!opModeSeen) return `The robot does not send ${what} yet. Many robots send it only while an OpMode runs.`;
  return `The robot does not send ${what}. Choose another topic, or remove this card.`;
}

/**
 * The one-click "Use Drive/HeadingDeg" for a missing topic: only on an unlocked dashboard card, once an OpMode has run
 * (before that the topic itself may still come), and when exactly one topic stands in for it (topicAlias.ts).
 * `writable`: the card sends its value, so only an input of the same mechanism is offered.  null = nothing to offer.
 */
export function useAliasAction(topic: string | undefined, writable = false): WidgetStateAction | null {
  const { replaceTopic } = useWidgetEnv();
  const opModeSeen = useOpModeSeen();
  // The topic map changes only when topics are announced, so this stays cheap at the data rate.
  const topics = useRobot((s) => (s.topicsListed ? s.topics : null));
  const wanted = replaceTopic && opModeSeen ? topic : undefined;
  const alias = useMemo(() => (wanted && topics ? aliasFor(wanted, topics, writable) : null), [wanted, topics, writable]);
  if (!alias || !topic || !replaceTopic) return null;
  return { label: `Use ${alias}`, icon: 'link', setup: true, named: true, onClick: () => replaceTopic(topic, alias) };
}

/**
 * The state of a card whose topic (or topics) the robot does not send: neutral until an OpMode has run on this
 * connection, then amber.  `name` defaults to the card's title.  The button is the alias when there is one and the card has
 * room for its name, else the `action` given, else Choose topic.
 */
export function MissingState({
  topic,
  name,
  writable,
  row,
  action,
  ...rest
}: { topic: string | readonly string[] | undefined; name?: string; writable?: boolean; row?: boolean } & Omit<WidgetStateProps, 'kind'>) {
  const opModeSeen = useOpModeSeen();
  const { title: cardTitle, openSettings } = useWidgetEnv();
  const single = typeof topic === 'string' ? topic : topic?.length === 1 ? topic[0] : undefined;
  const alias = useAliasAction(single, writable);
  const choose: WidgetStateAction | null = openSettings ? { label: 'Choose topic', onClick: openSettings, icon: 'gear' } : null;
  const other = action === undefined ? choose : action;
  return (
    <WidgetState
      kind={opModeSeen ? 'missing' : 'waiting'}
      title={missingTitle(topic, opModeSeen, name ?? cardTitle, row)}
      hint={missingHint(topic, opModeSeen)}
      {...rest}
      className={['ws-absent', rest.className].filter(Boolean).join(' ')}
      action={alias ? { ...alias, small: other } : other}
    />
  );
}

/** WidgetState for a topic-based widget, with the topic's name in the words. */
export function TopicState({ kind, topic, ...rest }: { kind: WidgetStateKind; topic?: string } & Omit<WidgetStateProps, 'kind'>) {
  const short = shortName(topic) || 'This topic';
  if (kind === 'unbound') return <Unbound {...rest} />;
  if (kind === 'missing') return <MissingState topic={topic} {...rest} />;
  if (kind === 'waiting')
    return <WidgetState kind="waiting" hint={`Connected. ${short} shows here as soon as the robot sends it, usually once an OpMode runs.`} {...rest} />;
  if (kind === 'offline') return <WidgetState kind="offline" hint={`Connect to the robot, or replay a recording, to see ${short}.`} {...rest} />;
  return <WidgetState kind={kind} {...rest} />;
}

/** The topic holds something that is not a number (a string or an array). */
export function NotANumber({ topic }: { topic: string }) {
  return <WidgetState kind="error" title="Not a number" hint={`${topic} does not hold a number. Choose a number topic in the settings.`} />;
}

/** Empty state of a widget that has nothing to show yet because no topic (or tunable) was chosen. */
export function Unbound({
  what = 'a topic',
  droppable = true,
  title,
  hint,
  ...rest
}: { what?: string; droppable?: boolean } & Omit<WidgetStateProps, 'kind'>) {
  const openSettings = useOpenSettings();
  const isTopic = /topic/.test(what);
  return (
    <WidgetState
      kind="unbound"
      title={title ?? `Choose ${what}`}
      hint={hint ?? (droppable ? 'Drop a topic here, or choose one in the settings.' : 'Choose it in the settings of this card.')}
      action={rest.action !== undefined ? rest.action : openSettings ? { label: isTopic ? 'Choose topic' : 'Open settings', onClick: openSettings, icon: 'gear' } : null}
      {...rest}
    />
  );
}

/** Last part of a topic name ("Shooter/VelocityTps" -> "VelocityTps"). */
export function shortName(name: string | undefined): string {
  return name ? leafName(name) : '';
}

/** The mark shown with a status class: a check for ok, "!" for warn, and a cross for err. */
export const STATUS_GLYPH = { ok: '✓', warn: '!', err: '✕' } as const;
export type StatusKind = keyof typeof STATUS_GLYPH;

/** Colors for numbers against thresholds: 'ok' | 'warn' | 'err' | ''. */
export function thresholdClass(v: number, warnBelow?: number, errBelow?: number, warnAbove?: number, errAbove?: number): string {
  if (errBelow != null && v < errBelow) return 'err';
  if (errAbove != null && v > errAbove) return 'err';
  if (warnBelow != null && v < warnBelow) return 'warn';
  if (warnAbove != null && v > warnAbove) return 'warn';
  return 'ok';
}

/**
 * Text color token that stays readable on a user-chosen "#RRGGBB" fill: the light or the dark "on" color, whichever
 * has the higher contrast.  undefined when the color is not a hex color.
 */
export function readableOn(color: string | undefined): string | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec((color ?? '').trim());
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // Contrast against the light text (luminance about 0.95) and the dark text (about 0.01).
  return 1.0 / (lum + 0.05) >= (lum + 0.05) / 0.06 ? 'var(--on-stop)' : 'var(--on-warn)';
}

// ------------------------------------------------------------------------------------------------ tick scale

// The scale's numbers and label geometry live in ticks.ts (pure, unit-tested); TickScale draws from them.
export { SCALE_H, SCALE_H_TICKS, scaleWidth, tickLabel, tickLabels } from './ticks';

/**
 * What Enter and Esc do in a field that sends its value to the robot: Esc drops the draft, and also stops the robot
 * while an OpMode may be running.  A narrow card keeps the part that matters.
 */
export function useEnterEscHint(width = Infinity): { text: string; stops: boolean } {
  const stops = useEscStops();
  return { stops, text: !stops ? 'Enter sends, Esc cancels' : width < 210 ? 'Esc stops the robot' : 'Enter sends, Esc stops the robot' };
}
