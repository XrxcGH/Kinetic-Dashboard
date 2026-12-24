// Small presentational pieces shared by the specialized widgets and their pages: line icons, the friendly empty
// state, the one-row inline state, stat tiles, tool chips, and the page panel with a purple header.  Styles: panelKit.css (sp- prefix).
import { forwardRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { Icon as SharedIcon, type IconName as SharedIconName } from './icons';
import { useNotConnectedText } from './notConnected';
import { WidgetState, type StateIconName, type WidgetStateKind } from './WidgetState';
import './panelKit.css';

// ------------------------------------------------------------------------------------------------ icons

const ICONS = {
  ruler: 'M4 20 20 4M4 15v5h5M15 4h5v5',
  flag: 'M6 21V4M6 4h11l-2.5 4 2.5 4H6',
  crosshair: 'M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12M12 2v5M12 17v5M2 12h5M17 12h5',
  eraser: 'M9 20h11M5.5 15.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 20H8l-2.5-2.5a1.4 1.4 0 0 1 0-2z',
  rotate: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5',
  mirror: 'M12 3v18M8 7l-5 5 5 5zM16 7l5 5-5 5z',
  sliders: 'M4 7h8M16 7h4M4 17h4M12 17h8M14 5v4M10 15v4',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7',
  power: 'M12 3v8M6.3 6.8a8 8 0 1 0 11.4 0',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6 6 18',
  send: 'M12 19V5M6 11l6-6 6 6',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  code: 'M9 7l-5 5 5 5M15 7l5 5-5 5',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  sort: 'M7 4v16M3 16l4 4 4-4M13 6h8M13 12h6M13 18h4',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  target: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  history: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5M12 8v4l3 2',
  // a hatched square: no-go areas on the field
  nogo: 'M5 5h14v14H5zM5 12l7-7M5 19 19 5M12 19l7-7',
  more: 'M5 10.6a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 1 0 0-2.8M12 10.6a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 1 0 0-2.8M19 10.6a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 1 0 0-2.8',
} as const;

const FILLED = {
  play: 'M8 5.5v13a.6.6 0 0 0 .9.5l10.4-6.5a.6.6 0 0 0 0-1L8.9 5a.6.6 0 0 0-.9.5z',
  stop: 'M7.5 6h9A1.5 1.5 0 0 1 18 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 16.5v-9A1.5 1.5 0 0 1 7.5 6z',
  record: 'M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12z',
} as const;

export type IconName = keyof typeof ICONS | keyof typeof FILLED;

/** A small line icon in the current text color (decorative: the button or label next to it carries the words). */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const filled = name in FILLED;
  const d = filled ? FILLED[name as keyof typeof FILLED] : ICONS[name as keyof typeof ICONS];
  return (
    <svg
      className="sp-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

// ------------------------------------------------------------------------------------------------ empty state

/**
 * Friendly "nothing here yet": an icon, a short title, and an optional hint, centered.  Inside a widget it is the
 * compact .sp-empty; with `page` it is the app's shared .empty block (for the panels of a page).
 */
export function Empty({
  icon,
  title,
  children,
  small,
  page,
  style,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  small?: boolean;
  /** Use the shared page-size empty state (.empty) instead of the compact widget one. */
  page?: boolean;
  style?: CSSProperties;
}) {
  if (page)
    return (
      <div className="empty" style={style}>
        {icon != null && (
          <div className="empty-icon" aria-hidden>
            {icon}
          </div>
        )}
        <div className="empty-title">{title}</div>
        {children != null && <div className="empty-hint">{children}</div>}
      </div>
    );
  return (
    <div className={`sp-empty ${small ? 'small' : ''}`} style={style}>
      {icon != null && (
        <span className="ico" aria-hidden>
          {icon}
        </span>
      )}
      <span className="ttl">{title}</span>
      {children != null && <span className="sub">{children}</span>}
    </div>
  );
}

/**
 * A state as one group for auto-height panels and status lines (a non-compact WidgetState is a size container that
 * needs the fixed height of a dashboard cell): the state's tinted tile at the left edge, and beside it the title with
 * the hint written out under it, so the words line up with each other and the whole group is one row of its panel.
 * The tile is the compact WidgetState in its tile-only form: it keeps the status role, so the title is announced from
 * there (the visible copy is hidden from screen readers); the compact form drops its own hint, so the hint written
 * out here is the one everybody reads.
 * An offline state whose robot answers without the Kinetic library says so instead (the shared not-connected words,
 * with `what` the robot would show here, such as "its OpModes"), like WidgetState's own offline title does.
 */
export function InlineState({
  kind,
  title,
  hint,
  icon,
  what = 'its data',
}: {
  kind: WidgetStateKind;
  title: string;
  hint: string;
  icon?: StateIconName;
  what?: string;
}) {
  const nc = useNotConnectedText(what);
  const noLib = kind === 'offline' && nc.noLibrary;
  const t = noLib ? nc.title : title;
  const h = noLib ? nc.hint : hint;
  return (
    <div className="sp-inline-state">
      <WidgetState kind={kind} title={t} hint={h} icon={icon} compact className="ws-tile-only" action={null} />
      <div className="sp-inline-state-text">
        <span className="sp-inline-state-title" aria-hidden>
          {t}
        </span>
        <span className="hint">{h}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ stat tile

export function Stat({
  label,
  children,
  title,
  tone,
  big,
  valueClass,
}: {
  label: ReactNode;
  children: ReactNode;
  title?: string;
  tone?: 'go' | 'warn' | 'stop';
  big?: boolean;
  valueClass?: string;
}) {
  return (
    <div className={`sp-stat ${big ? 'big' : ''} ${tone ?? ''}`} title={title}>
      <span className="k">{label}</span>
      <span className={`v ${valueClass ?? ''}`}>{children}</span>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ tool chip

/** A rounded tool chip: icon + label; with `iconOnly` the label is kept for screen readers and as the tooltip. */
export const Tool = forwardRef<
  HTMLButtonElement,
  {
    icon: IconName;
    label: string;
    /** A muted value after the label (left out when icon only: put it in the title too). */
    note?: string;
    on?: boolean;
    iconOnly?: boolean;
  } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>
>(function Tool({ icon, label, note, on, iconOnly, title, className, ...rest }, ref) {
  return (
    <button ref={ref} type="button" className={`sp-tool ${on ? 'on' : ''} ${iconOnly ? 'icon-only' : ''} ${className ?? ''}`} title={title ?? label} {...rest}>
      <Icon name={icon} size={15} />
      <span className={iconOnly ? 'sp-sr-only' : undefined}>{label}</span>
      {note && !iconOnly && <span className="sp-tool-note">{note}</span>}
    </button>
  );
});

// ------------------------------------------------------------------------------------------------ page panel

/** A button for the purple header of a page panel (a ghost button that takes the header's text color). */
export function HeadButton({
  icon,
  label,
  showLabel,
  on,
  className,
  title,
  ...rest
}: {
  icon?: IconName;
  label: string;
  /** Show the words next to the icon (default: icon only, the words are the accessible name). */
  showLabel?: boolean;
  on?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  const iconOnly = !!icon && !showLabel;
  return (
    <button type="button" className={`btn ghost small sp-head-btn ${iconOnly ? 'icon' : ''} ${on ? 'on' : ''} ${className ?? ''}`} title={title ?? label} aria-label={iconOnly ? label : undefined} {...rest}>
      {icon && <Icon name={icon} size={16} />}
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}

/**
 * Page panel with the card look: the shared .panel with its purple .panel-head (icon, title, optional note, actions at
 * the right) and a body.  `pad` changes the panel padding (px) for content that wants more room, such as the field.
 *
 * Card header rule (keep pages consistent):
 *  - Tier A, the purple .panel-head bar (this component): LIVE ROBOT panels that echo dashboard widgets, such as
 *    Shooter & Vision, Autos & Field, Hardware, the Test Day "Live robot" side panel, and OpMode Control's live
 *    telemetry and gamepad cards.
 *  - Tier B, CardHead (components/pageKit.tsx, .pg-head): tool, form, and settings cards (Code & Deploy, Robot Web Apps, Logs &
 *    Recordings, Settings, the OpMode chooser of OpMode Control).
 * Header icons come from the shared line-icon set (components/icons), never emoji, so every card head uses one icon style.
 */
export function PanelCard({
  icon,
  title,
  sub,
  actions,
  children,
  className,
  style,
  pad,
  bodyClassName,
  bodyStyle,
}: {
  /** A name from the shared line-icon set (components/icons). */
  icon?: SharedIconName;
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  pad?: number;
  bodyClassName?: string;
  bodyStyle?: CSSProperties;
}) {
  const panelStyle = pad != null ? ({ ...style, ['--panel-pad' as string]: `${pad}px` } as CSSProperties) : style;
  return (
    <section className={`panel sp-panel slide-up ${className ?? ''}`} style={panelStyle} aria-label={title}>
      <header className="panel-head">
        {icon != null && (
          <span className="sp-panel-ico" aria-hidden>
            <SharedIcon name={icon} size={17} />
          </span>
        )}
        <h2 className="sp-panel-title">{title}</h2>
        {sub != null && <span className="sp-panel-sub">{sub}</span>}
        {actions != null && <div className="sp-panel-actions">{actions}</div>}
      </header>
      <div className={`sp-panel-body ${bodyClassName ?? ''}`} style={bodyStyle}>
        {children}
      </div>
    </section>
  );
}
