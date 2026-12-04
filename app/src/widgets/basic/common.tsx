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
import { useLayoutEffect, useRef } from 'react';
import type { WidgetStateKind, WidgetStateProps } from '../../components/WidgetState';
import { WidgetState as BaseWidgetState } from '../../components/WidgetState';
import { useRobot } from '../../robot/store';
import { useRobotLive } from '../../robot/selectors';
import { isIdleOpMode } from '../../robot/opMode';
import { useOpenSettings } from '../../dashboard/widgetEnv';
import { leafName } from '../../lib/format';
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
 * true while an OpMode is active or after one ran on this connection.  Many topics only appear once an OpMode creates
 * them, so before that a missing topic is "not published yet" rather than "not published".
 */
export function useOpModeSeen(): boolean {
  return useRobot((s) => !isIdleOpMode(s.opModeState?.name));
}

/** WidgetState for a topic-based widget, with the topic's name in the words. */
export function TopicState({ kind, topic, ...rest }: { kind: WidgetStateKind; topic?: string } & Omit<WidgetStateProps, 'kind'>) {
  const opModeSeen = useOpModeSeen();
  const short = shortName(topic) || 'This topic';
  if (kind === 'unbound') return <Unbound {...rest} />;
  if (kind === 'missing')
    return (
      <WidgetState
        kind="missing"
        title={opModeSeen ? `${short} isn't published` : `${short} isn't published yet`}
        hint={`${topic ?? 'This topic'} appears when the robot code publishes it, usually once an OpMode runs. Choose another topic, or remove this card.`}
        {...rest}
      />
    );
  if (kind === 'waiting')
    return <WidgetState kind="waiting" hint={`Connected. ${short} shows here as soon as the robot sends it, usually once an OpMode runs.`} {...rest} />;
  if (kind === 'offline') return <WidgetState kind="offline" hint={`Connect to the robot, or replay a recording, to see ${short}.`} {...rest} />;
  return <WidgetState kind={kind} {...rest} />;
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
      hint={hint ?? (droppable ? 'Drop a topic here, or choose one in the settings.' : 'Choose it in the settings of this widget.')}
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
