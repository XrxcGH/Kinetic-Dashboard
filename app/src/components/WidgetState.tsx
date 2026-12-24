// The shared empty / waiting state of every widget (WidgetState) and its line icons (StateIcon).  The widgets use
// it through widgets/basic/common.tsx (which re-exports it with TopicState and useTopicState; the usage note is
// there); panelKit uses it directly.  Styles: the ws- rules in widgets/basic/basic.css.  This file does not import
// that stylesheet (adding the import would reorder the CSS bundle); it loads through widgets/basic/common.tsx and
// widgets/basic/index.ts, which are in the eager module graph.  A code split that loads panelKit without the widgets
// would need to import basic.css here.
import { useEffect, useState, type ReactNode } from 'react';
import { useRobot } from '../robot/store';
import { useOpenSettings, useWidgetEnv } from '../dashboard/widgetEnv';

// Line icons for the states (16 px grid, currentColor, the same stroke style as the dashboard's DashIcon set).  They
// are decorative: the state's title is real text next to them.
const IS = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const IF = { fill: 'currentColor', stroke: 'none' } as const;

const STATE_ICONS = {
  /** No robot connection: Wi-Fi with a slash. */
  offline: (
    <>
      <path {...IS} d="M2.6 6.3a8 8 0 0 1 3-1.8M13.4 6.3a8 8 0 0 0-3.9-2.1M4.9 8.9a4.7 4.7 0 0 1 2-1.2M11.1 8.9a4.7 4.7 0 0 0-1-.7" />
      <circle {...IF} cx="8" cy="11.6" r="1.1" />
      <path {...IS} strokeWidth={1.8} d="M3 2.6l10 10.8" />
    </>
  ),
  /** Connected, waiting for a value: a pulse line. */
  waiting: <path {...IS} d="M1.8 8.4h2.5l1.5-3.6 2.6 7 1.7-4.6 1 1.2h3" />,
  /** The robot does not publish it: a magnifier that found nothing. */
  missing: (
    <>
      <circle {...IS} cx="7" cy="7" r="4.4" />
      <path {...IS} strokeWidth={1.8} d="M10.3 10.3l3.3 3.3M5.4 5.4l3.2 3.2M8.6 5.4L5.4 8.6" />
    </>
  ),
  plus: <path {...IS} strokeWidth={1.9} d="M8 3.4v9.2M3.4 8h9.2" />,
  list: <path {...IS} d="M5.6 4h7.6M5.6 8h7.6M5.6 12h7.6M2.8 4h.01M2.8 8h.01M2.8 12h.01" />,
  checkCircle: (
    <>
      <circle {...IS} cx="8" cy="8" r="5.9" />
      <path {...IS} strokeWidth={1.8} d="M5.3 8.2l1.9 1.9 3.6-3.9" />
    </>
  ),
  warning: (
    <>
      <path {...IS} d="M8 2.6l5.8 10.2H2.2z" />
      <path {...IS} strokeWidth={1.8} d="M8 6.6v3" />
      <circle {...IF} cx="8" cy="11.3" r="0.85" />
    </>
  ),
  help: (
    <>
      <circle {...IS} cx="8" cy="8" r="5.8" />
      <path {...IS} d="M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.4-.9.8-.9 1.4" />
      <circle {...IF} cx="8" cy="11.3" r="0.9" />
    </>
  ),
  gear: (
    <>
      <circle {...IS} cx="8" cy="8" r="1.8" />
      <path {...IS} d="M6.4 3.7L6.6 1.9L9.4 1.9L9.6 3.7L10.9 4.4L12.6 3.7L14 6.2L12.5 7.3L12.5 8.7L14 9.8L12.6 12.3L10.9 11.6L9.6 12.3L9.4 14.1L6.6 14.1L6.4 12.3L5.1 11.6L3.4 12.3L2 9.8L3.5 8.7L3.5 7.3L2 6.2L3.4 3.7L5.1 4.4z" />
    </>
  ),
  /** One thing connected to another (the link of autobuilder/icons.tsx, drawn on its 24 grid). */
  link: <path {...IS} strokeWidth={2.2} transform="scale(0.6667)" d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  refresh: <path {...IS} d="M13 8a5 5 0 1 1-1.47-3.53L13 5.8M13 3v2.8h-2.8" />,
  chart: <path {...IS} d="M2.6 2.6v9.5a1.3 1.3 0 0 0 1.3 1.3h9.5M5.2 10.2l2.4-3.3 2.1 1.8 3.1-4.3" />,
  camera: (
    <>
      <path {...IS} d="M2 5.9a1.4 1.4 0 0 1 1.4-1.4h1.5l1-1.6h4.2l1 1.6h1.5A1.4 1.4 0 0 1 14 5.9v5.6a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.5z" />
      <circle {...IS} cx="8" cy="8.5" r="2.3" />
    </>
  ),
  battery: (
    <>
      <rect {...IS} x="1.8" y="4.8" width="10.8" height="6.4" rx="1.5" />
      <path {...IS} d="M14.3 7v2" />
    </>
  ),
  robot: (
    <>
      <rect {...IS} x="2.8" y="5.4" width="10.4" height="7.8" rx="1.8" />
      <path {...IS} d="M8 5.4V3M5.9 11h4.2M1.3 8.6v2M14.7 8.6v2" />
      <circle {...IF} cx="8" cy="2.5" r="0.95" />
      <circle {...IF} cx="5.9" cy="8.5" r="0.95" />
      <circle {...IF} cx="10.1" cy="8.5" r="0.95" />
    </>
  ),
  bell: <path {...IS} d="M4.2 11.2V7.4a3.8 3.8 0 0 1 7.6 0v3.8l1.2 1.4H3zM6.6 13.8a1.5 1.5 0 0 0 2.8 0" />,
  /** Telemetry or any stream of lines from the robot. */
  telemetry: (
    <>
      <rect {...IS} x="2" y="2.8" width="12" height="10.4" rx="1.8" />
      <path {...IS} d="M4.8 6.2h2.4M8.8 6.2h2.4M4.8 9.6h2.4M8.8 9.6h1.6" />
    </>
  ),
  sliders: <path {...IS} d="M3 4.6h5.4M11.4 4.6H13M3 11.4h1.6M7.6 11.4H13M9.9 3v3.2M6.1 9.8V13" />,
  target: (
    <>
      <circle {...IS} cx="8" cy="8" r="5.6" />
      <circle {...IS} cx="8" cy="8" r="2.2" />
    </>
  ),
  field: (
    <>
      <rect {...IS} x="2.4" y="2.4" width="11.2" height="11.2" rx="1.6" />
      <path {...IS} d="M6.1 2.4v11.2M9.9 2.4v11.2M2.4 6.1h11.2M2.4 9.9h11.2" />
    </>
  ),
  gauge: <path {...IS} d="M3 11.6a5.6 5.6 0 1 1 10 0M8 9.4l2.6-3" />,
  play: <path {...IF} d="M4.6 3.2a.7.7 0 0 1 1.06-.6l7 4.8a.7.7 0 0 1 0 1.2l-7 4.8a.7.7 0 0 1-1.06-.6z" />,
  toggle: (
    <>
      <rect {...IS} x="1.8" y="4.6" width="12.4" height="6.8" rx="3.4" />
      <circle {...IF} cx="10.8" cy="8" r="2" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type StateIconName = keyof typeof STATE_ICONS;

/** One state icon (decorative). */
export function StateIcon({ name, size = 16, className }: { name: StateIconName; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      {STATE_ICONS[name]}
    </svg>
  );
}

/**
 * offline  the app is not connected to a robot and not replaying     "Waiting for the robot"
 * waiting  connected, the topic exists (or may still come), no value  "No value yet" (shown after 300 ms)
 * missing  connected, the full topic list arrived, topic not in it   "No data from the robot yet"
 * unbound  no topic chosen                                            "Choose a topic"
 * empty    a list with nothing in it yet                              "No messages yet"
 * clear    a good empty (no alerts)                                   "All clear"
 * error    something failed (stream, parse error, wrong type)
 */
export type WidgetStateKind = 'offline' | 'waiting' | 'missing' | 'unbound' | 'empty' | 'clear' | 'error';

export interface WidgetStateAction {
  label: string;
  onClick(): void;
  icon?: StateIconName;
  /**
   * A setup helper (it opens the settings or help, such as Choose topic or Show me how): hidden on a dashboard card
   * while the layout is locked.  Default: true for the gear and help icons (no icon is the gear), false for the others
   * (Reconnect, Turn on readings, Try again).
   */
  setup?: boolean;
  /**
   * The label says what the button does to the card, so it is never an icon alone: a card too small for the label shows
   * `small` instead (null = no button).
   */
  named?: boolean;
  small?: WidgetStateAction | null;
}

function StateButton({ act, className }: { act: WidgetStateAction; className: string }) {
  return (
    <button
      type="button"
      className={`btn small ws-act${className ? ` ${className}` : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        act.onClick();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      title={act.label}
    >
      <StateIcon name={act.icon ?? 'gear'} size={14} />
      <span className="ws-act-label">{act.label}</span>
    </button>
  );
}

/** Whether an action is a setup helper (WidgetStateAction.setup), hidden while the layout is locked. */
export function isSetupAction(a: WidgetStateAction): boolean {
  return a.setup ?? ((a.icon ?? 'gear') === 'gear' || a.icon === 'help');
}

/**
 * The kinds whose hint leaves the view on a dashboard card while the layout is locked (run mode): the icon and the
 * title stay, and the hint stays read out and in the tooltip.  Offline, waiting, missing, and error keep their hint:
 * it says what to do.
 */
export const QUIET_WHEN_LOCKED: readonly WidgetStateKind[] = ['empty', 'clear', 'unbound'];

export interface WidgetStateProps {
  kind: WidgetStateKind;
  /** Short, sentence case, no period.  Default per kind. */
  title?: string;
  /** One or two sentences: what to do.  Shown on large cards; elsewhere it is the tooltip and the accessible description. */
  hint?: string;
  icon?: StateIconName;
  /**
   * A small button under the hint.  Default: "Choose topic" (opens the widget's settings) for 'unbound' and 'missing'
   * when the widget is on a dashboard card.  null = no button.
   */
  action?: WidgetStateAction | null;
  /** Always the one-row form (tile and title), for a status line under other content. */
  compact?: boolean;
  /** Absolutely positioned over a ghost drawing (graphs).  The parent needs position: relative (class ws-host). */
  overlay?: boolean;
  className?: string;
}

const STATE_TITLE: Record<WidgetStateKind, string> = {
  offline: 'Waiting for the robot',
  waiting: 'No value yet',
  missing: 'No data from the robot yet',
  unbound: 'Choose a topic',
  empty: 'Nothing here yet',
  clear: 'All clear',
  error: 'Something went wrong',
};

const STATE_HINT: Partial<Record<WidgetStateKind, string>> = {
  offline: 'Connect to the robot, or replay a recording.',
  waiting: 'Connected. It shows here once the robot sends it.',
  missing: 'It usually appears once an OpMode runs.',
  unbound: 'Drop a topic here, or choose one in the settings.',
};

const STATE_ICON: Record<WidgetStateKind, StateIconName> = {
  offline: 'offline',
  waiting: 'waiting',
  missing: 'missing',
  unbound: 'plus',
  empty: 'list',
  clear: 'checkCircle',
  error: 'warning',
};

const NO_LIBRARY_HINT = 'Install it from Code & Deploy, then deploy.';

/** How long a 'waiting' state stays invisible, so a value that arrives right after connecting causes no flash. */
const WAITING_DELAY_MS = 300;

/**
 * The shared empty / waiting state of every widget: a rounded icon tile tinted by kind, a title, a hint, and an
 * optional action, centered (a little above the middle) and sized to the box with container queries.  See the usage
 * note at the top of this file.
 */
export function WidgetState({ kind, title, hint, icon, action, compact, overlay, className }: WidgetStateProps) {
  const openSettings = useOpenSettings();
  // On a dashboard card (it has an id) while the layout is locked: setup helpers hide, and quiet kinds show no hint.
  const env = useWidgetEnv();
  const runMode = env.id !== '' && !env.editing;
  // 'waiting' appears only WAITING_DELAY_MS after it began (also after a switch from 'offline' at connect); any other
  // kind shows right away.  The kind that finished its delay is remembered, so a switch never flashes for a frame.
  const [settled, setSettled] = useState<WidgetStateKind | null>(kind === 'waiting' ? null : kind);
  useEffect(() => {
    if (kind !== 'waiting') {
      setSettled(kind);
      return;
    }
    const timer = window.setTimeout(() => setSettled('waiting'), WAITING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [kind]);

  // The robot answers but its code has no Kinetic library (store.noLibrary): offline cards say so instead of waiting.
  const noLib = useRobot((s) => kind === 'offline' && s.noLibrary && s.status !== 'connected' && s.source !== 'replay');
  const t = title ?? (noLib ? "Kinetic isn't in the robot's code" : STATE_TITLE[kind]);
  const h = hint ?? (noLib && title === undefined ? NO_LIBRARY_HINT : STATE_HINT[kind]);
  const offered: WidgetStateAction | null =
    action === null
      ? null
      : action ?? ((kind === 'unbound' || kind === 'missing') && openSettings ? { label: 'Choose topic', onClick: openSettings, icon: 'gear' as const } : null);
  const act = offered && runMode && isSetupAction(offered) ? null : offered;
  const quiet = runMode && !!h && QUIET_WHEN_LOCKED.includes(kind);
  const live = kind === 'offline' || kind === 'waiting';
  const cls = ['ws', `ws-${kind}`, compact ? 'ws-compact' : '', overlay ? 'ws-overlay' : '', quiet ? 'ws-quiet' : '', className ?? ''].filter(Boolean).join(' ');

  // Before the delay ends the box keeps its place but shows nothing (and says nothing).
  if (kind === 'waiting' && settled !== 'waiting') return <div className={`${cls} ws-pending`} aria-hidden />;

  // The title and the hint are always real text: where the card is too small to show them they are visually hidden
  // (still read out) and the tooltip carries them.
  return (
    <div className={cls} role={live ? 'status' : undefined} aria-live={live ? 'polite' : undefined}>
      <div className="ws-in" title={h ? `${t}\n${h}` : t}>
        <span className="ws-tile" aria-hidden>
          <StateIcon name={icon ?? STATE_ICON[kind]} className="ws-icon" />
        </span>
        <span className="ws-title">{t}</span>
        {h && <span className="ws-hint">{h}</span>}
        {act?.named && act.small && <StateButton act={act.small} className="ws-act-small" />}
        {act && <StateButton act={act} className={act.named ? 'ws-act-named' : ''} />}
      </div>
    </div>
  );
}
