import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_PORT } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { useTheme } from '../lib/theme';
import { navigate } from '../lib/nav';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { getAppSetting, setAppSetting } from '../lib/appSettings';
import { useRecorder } from '../robot/recorder';
import { formatDuration } from '../lib/format';
import { sendStop } from '../robot/stopOpMode';
import { cssZoomFactor } from '../lib/uiScale';
import { openDoc, SETUP_DOC } from '../components/notConnected';
import { PRODUCT } from '@shared/names';

const PRESET_HOSTS: { host: string; label: string }[] = [
  { host: '192.168.43.1', label: 'Control Hub Wi-Fi' },
  { host: '192.168.49.1', label: 'Phone Robot Controller (Wi-Fi Direct)' },
  { host: 'localhost', label: 'Simulator on this laptop' },
];

function addrText(host: string, port: number) {
  return `${host}${port !== DEFAULT_PORT ? ':' + port : ''}`;
}

/**
 * Fits a one-line bar to its width by levels instead of by clipping.  Level 0 shows everything; each higher level
 * is a more compact form that the component renders (shorter text, a detail moved into a popover).  After every
 * render the bar is measured and, while its content is wider than the bar, the level goes up one step.  When the
 * bar's width or `contentKey` (what is shown: names, states) changes, it starts again from level 0, so a wider
 * window gets the full form back (a content change while the focus is on the bar, or while `hold` is set, only steps
 * further, so a focused part is not re-mounted).  Changes inside the bar that are not in `contentKey` (a timer, a
 * reading) are watched too and step further when they no longer fit.  The steps run in layout effects, before the
 * browser paints, so nothing flickers.
 *
 * It measures the bar itself (scrollWidth against clientWidth), so it works for any team's robot and OpMode names,
 * in any UI scale (page zoom in the desktop app, CSS zoom in a browser), where a @media breakpoint would guess.
 * The bar's parts must not shrink below their content on levels under `max`, or the overflow would not show.
 */
export function useFitLevel(ref: RefObject<HTMLElement | null>, max: number, contentKey: string, hold = false): number {
  const [level, setLevel] = useState(0);
  const [width, setWidth] = useState(0);
  const [fonts, setFonts] = useState(0);
  const [grew, setGrew] = useState(0);
  const sizeRef = useRef('');
  const contentRef = useRef('');
  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setWidth(Math.round(w));
    });
    ro.observe(el);
    // A part that changes on its own (a timer, a reading, a chip that appears later) can outgrow the bar without a
    // new contentKey: after any change inside the bar, check once and step further if it no longer fits.
    const mo = new MutationObserver(() => {
      if (levelRef.current < max && el.scrollWidth > el.clientWidth + 1) setGrew((n) => n + 1);
    });
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    // Text widths change once the web fonts arrive (and again if a face loads later).
    const bump = () => {
      if (alive) setFonts((n) => n + 1);
    };
    document.fonts?.ready.then(bump).catch(() => {
      /* measured again on the next resize */
    });
    document.fonts?.addEventListener?.('loadingdone', bump);
    return () => {
      alive = false;
      ro.disconnect();
      mo.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', bump);
    };
  }, [ref, max]);

  const sizeKey = `${width}|${fonts}`;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const resized = sizeRef.current !== sizeKey;
    const changed = contentRef.current !== contentKey;
    sizeRef.current = sizeKey;
    contentRef.current = contentKey;
    // Starting again from the full form re-mounts the parts that give way, so while the focus is on the bar (or the
    // caller holds it, e.g. with a popover open) a content change only steps further; the next resize starts over.
    const focused = !!document.activeElement && document.activeElement !== el && el.contains(document.activeElement);
    if ((resized || (changed && !hold && !focused)) && level !== 0) {
      setLevel(0);
      return;
    }
    if (level < max && el.scrollWidth > el.clientWidth + 1) setLevel(level + 1);
  }, [sizeKey, contentKey, hold, grew, level, max, ref]);

  return level;
}

// Connection bar levels, in the order details give way.  The connection state, the OpMode state and name, and the
// battery stay; the robot name, round-trip time, and code build move into the "Robot details" popover.
const LV_DETAILS = 1; // the build chip moves into the details popover (and the details button appears)
const LV_NO_LATENCY = 2; // "Kinetic Simulator (simulator) · 22 ms" -> "Kinetic Simulator (simulator)"
const LV_SHORT_STATUS = 3; // -> "Connected"
const LV_COMPACT_ADDR = 4; // the address field shrinks to fit the address
const LV_ICON_STATUS = 5; // the status shows its icon only (the status bar below still says it in words)
const LV_TIGHT = 6; // last resort: the OpMode name may shorten (full name in its tooltip and in the details)

/**
 * Top bar (56 px), in three groups: connection (address well with the link dot and recent addresses, connect /
 * disconnect, link status), robot (active OpMode with a global STOP, battery, build), and tools (recording / replay
 * status and the theme switch).  It degrades by levels as the window narrows (see useFitLevel): nothing is cut or
 * drawn over something else at any width the app supports.
 */
export function ConnectionBar() {
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const status = useRobot((s) => s.status);
  const latencyMs = useRobot((s) => s.latencyMs);
  const hello = useRobot((s) => s.hello);
  const opModeState = useRobot((s) => s.opModeState);
  const lastError = useRobot((s) => s.lastError);
  const noLibrary = useRobot((s) => s.noLibrary);
  const source = useRobot((s) => s.source);
  const battery = useRobot((s) => s.values['Robot/Battery'] as number | undefined);
  const recording = useRecorder((s) => s.recording);
  const recStarted = useRecorder((s) => s.startedAt);
  const { theme, toggle } = useTheme();
  const [addr, setAddr] = useState(addrText(host, port));
  const [recent, setRecent] = useState<string[]>([]);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const barRef = useRef<HTMLElement>(null);
  const addrRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLButtonElement>(null);

  useEffect(() => setAddr(addrText(host, port)), [host, port]);
  useEffect(() => {
    void getAppSetting<string[]>('recentHosts').then((r) => Array.isArray(r) && setRecent(r.filter((x) => typeof x === 'string')));
  }, []);

  // Remember addresses that connected.
  useEffect(() => {
    if (status !== 'connected' || source === 'replay') return;
    const a = addrText(host, port);
    setRecent((r) => {
      const next = [a, ...r.filter((x) => x !== a)].slice(0, 6);
      void setAppSetting('recentHosts', next);
      return next;
    });
  }, [status, host, port, source]);

  const connectTo = (text: string) => {
    const t = text.trim();
    const m = /^(.*?)(?::(\d+))?$/.exec(t);
    const h = (m?.[1] || t).trim();
    const p = m?.[2] ? parseInt(m[2], 10) || DEFAULT_PORT : DEFAULT_PORT;
    setAddr(addrText(h, p));
    useRobot.getState().connect(h, p);
  };

  const stopOpMode = async () => {
    setStopping(true);
    try {
      await sendStop();
    } finally {
      setStopping(false);
    }
  };

  const replay = source === 'replay';
  const connected = status === 'connected';
  const hasRobot = connected || replay;
  // The robot app answered on port 8080 but Kinetic did not: the robot's code has no Kinetic library.
  const missingLib = noLibrary && !connected && !replay;
  const dot = replay ? 'info' : connected ? 'ok' : status === 'connecting' ? 'warn live' : 'err';
  const opName = opModeState?.name && !opModeState.name.startsWith('$') ? opModeState.name : null;
  const opActive = !!opName && (opModeState?.state === 'INIT' || opModeState?.state === 'RUNNING');
  const robotName = `${hello?.robot.name ?? 'Robot'}${hello?.robot.sim ? ' (simulator)' : ''}`;
  const latencyText = `${latencyMs != null ? Math.round(latencyMs) : '–'} ms`;
  const build = hello?.build?.commit ? `${hello.build.branch ?? '?'}@${hello.build.commit.slice(0, 7)}${hello.build.dirty ? '*' : ''}` : null;
  const buildTip = hello?.build?.commit
    ? `Code on the robot: ${hello.build.branch ?? ''} ${hello.build.commit} built ${hello.build.time ?? ''}${hello.build.dirty ? ' with uncommitted changes' : ''}`
    : '';
  const batteryWord = typeof battery === 'number' ? (battery < 12 ? 'low: charge it' : battery < 12.6 ? 'getting low' : 'good') : '';

  // What is shown, for the fit: a change here measures the bar again from the full form.
  const fitKey = [
    status,
    source,
    missingLib,
    robotName,
    // The reading has a fixed slot for up to "999 ms" (.connbar-latency), so only a longer one needs a new fit.
    latencyMs != null && Math.round(latencyMs) >= 1000,
    opName ?? '',
    opModeState?.state ?? '',
    opActive && !replay,
    typeof battery === 'number',
    build ?? '',
    recording,
    addr.length,
  ].join('|');
  // While the details popover is open, the bar keeps its level (the button it hangs from must stay mounted).
  const level = useFitLevel(barRef, LV_TIGHT, fitKey, detailsOpen);
  // The fit only applies while the robot group is on the bar; without it the bar is short.
  const lv = hasRobot ? level : Math.min(level, LV_COMPACT_ADDR);

  const fullStatus = replay
    ? 'Replaying a recording (not connected)'
    : connected
      ? `${robotName} · ${latencyText}`
      : missingLib
        ? `No ${PRODUCT} library on the robot`
        : status === 'connecting'
          ? 'Connecting…'
          : 'Not connected';
  const statusText = replay
    ? lv >= LV_SHORT_STATUS
      ? 'Replaying'
      : fullStatus
    : connected
      ? lv >= LV_SHORT_STATUS
        ? 'Connected'
        : lv >= LV_NO_LATENCY
          ? robotName
          : fullStatus
      : missingLib && lv >= LV_SHORT_STATUS
        ? `No ${PRODUCT} library`
        : fullStatus;
  // On screen, the round trip sits in a fixed-width slot so the bar does not jump (or need a new fit) as it changes.
  const statusShown =
    connected && !replay && lv < LV_NO_LATENCY ? (
      // One inline run (a flex container would drop the space before the slot).
      <span>
        {robotName} · <span className="connbar-latency">{latencyText}</span>
      </span>
    ) : (
      statusText
    );
  const iconOnly = hasRobot && lv >= LV_ICON_STATUS;
  const showDetails = hasRobot && lv >= LV_DETAILS;
  const showBuild = !!build && lv < LV_DETAILS;
  const compactAddr = lv >= LV_COMPACT_ADDR;
  const tight = lv >= LV_TIGHT;

  useEffect(() => {
    if (!showDetails) setDetailsOpen(false);
  }, [showDetails]);

  const recentItems: MenuEntry[] = [
    { kind: 'title', label: 'Robot addresses' },
    ...PRESET_HOSTS.map((p) => ({ label: p.host, text: p.host, desc: p.label, checked: addr === p.host, onSelect: () => connectTo(p.host) })),
    ...(recent.filter((r) => !PRESET_HOSTS.some((p) => p.host === r)).length
      ? [
          { kind: 'title' as const, label: 'Recent' },
          ...recent
            .filter((r) => !PRESET_HOSTS.some((p) => p.host === r))
            .map((r) => ({ label: r, text: r, checked: addr === r, onSelect: () => connectTo(r) })),
        ]
      : []),
  ];

  const statusIcon = replay ? '⟲' : connected ? '✓' : missingLib ? '!' : status === 'connecting' ? '…' : '✕';
  const statusTone = connected && !replay ? 'text-go' : replay ? 'text-accent' : missingLib || status === 'connecting' ? 'text-warn' : 'muted';
  const themeLabel = `Switch to the ${theme === 'dark' ? 'paper (light)' : 'ink (dark)'} theme`;
  const opWord = opModeState?.state ?? '';
  const opTip = opName ? `${opWord}: ${opName}` : 'No OpMode is running';

  const detailRows: { k: string; v: string }[] = hasRobot
    ? [
        { k: replay ? 'Source' : 'Robot', v: replay ? 'A recording (not connected)' : robotName },
        ...(connected && !replay ? [{ k: 'Address', v: addrText(host, port) }, { k: 'Round trip', v: latencyText }] : []),
        { k: 'OpMode', v: opName ? `${opWord}: ${opName}` : 'None running' },
        ...(typeof battery === 'number' ? [{ k: 'Battery', v: `${battery.toFixed(2)} V (${batteryWord})` }] : []),
        ...(build ? [{ k: 'Code on the robot', v: `${build}${hello?.build?.time ? `, built ${hello.build.time}` : ''}` }] : []),
      ]
    : [];

  return (
    <header ref={barRef} className={`connbar${tight ? ' connbar-tight' : ''}`} aria-label="Robot connection">
      <div className="connbar-group">
        <div className="connbar-addr" ref={addrRef}>
          <span className={`dot ${dot}`} aria-hidden />
          <input
            className="input mono"
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && connectTo(addr)}
            aria-label="Robot address"
            title="Robot address (Control Hub Wi-Fi: 192.168.43.1). Add :port if it is not 5810."
            spellCheck={false}
            // Compact: as wide as the address (the font is monospaced), at least "localhost" wide.
            style={compactAddr ? { width: `${Math.min(Math.max(addr.length, 9), 21) + 1}ch` } : undefined}
          />
          <button
            className="btn ghost icon small connbar-recent"
            aria-label="Recent robot addresses"
            aria-haspopup="menu"
            aria-expanded={!!menuAt}
            title="Recent and common robot addresses"
            onClick={() => {
              const r = addrRef.current?.getBoundingClientRect();
              setMenuAt({ x: r?.left ?? 0, y: (r?.bottom ?? 40) + 6 });
            }}
          >
            <span aria-hidden>▾</span>
          </button>
        </div>
        {status === 'disconnected' || replay ? (
          <button className="btn primary" onClick={() => connectTo(addr)} disabled={replay} title={replay ? 'Exit the replay first' : 'Connect to the robot'}>
            Connect
          </button>
        ) : (
          <button className="btn" onClick={() => useRobot.getState().disconnect()} title="Disconnect from the robot and stop reconnecting">
            Disconnect
          </button>
        )}
      </div>
      {/* The status bar at the bottom of the window announces connection changes (aria-live), so this copy stays quiet. */}
      {missingLib ? (
        // Same look as the status text, but it opens the setup guide.  The status bar announces the change.
        <button
          type="button"
          className="connbar-status connbar-status-link"
          title={`${lastError ?? fullStatus}\nClick for how to add it.`}
          onClick={() => void openDoc(SETUP_DOC)}
        >
          <span className={`connbar-status-icon ${statusTone}`} aria-hidden>
            {statusIcon}
          </span>
          {statusText}
        </button>
      ) : (
        <span className={`connbar-status${iconOnly ? ' icon-only' : ''}`} title={lastError ?? fullStatus}>
          <span className={`connbar-status-icon ${statusTone}`} aria-hidden>
            {statusIcon}
          </span>
          {iconOnly ? <span className="sr-only">{statusText}</span> : statusShown}
        </span>
      )}
      {hasRobot && (
        <>
          <div className="sep" />
          <div className="connbar-group connbar-robot">
            <span
              className={`badge ${opModeState?.state === 'RUNNING' ? 'ok' : opModeState?.state === 'INIT' ? 'warn' : 'off'} connbar-op`}
              title={opTip}
            >
              {opName ? (
                <>
                  <span aria-hidden>{opModeState?.state === 'RUNNING' ? '▶' : opModeState?.state === 'INIT' ? '◐' : '■'}</span>
                  <strong>{opWord}</strong>
                  {/* Shortened only on the last level, with the full name in the badge's tooltip and the details. */}
                  <span className={`connbar-op-name${tight ? ' truncate' : ''}`} data-audit-allow-truncate={tight ? '' : undefined} title={tight ? opName : undefined}>
                    {opName}
                  </span>
                </>
              ) : (
                <span>No OpMode</span>
              )}
            </span>
            {opActive && !replay && (
              <button className={`btn stop small connbar-stop ${stopping ? 'busy' : ''}`} onClick={() => void stopOpMode()} title="Stop the OpMode now">
                <span aria-hidden>■</span> STOP
              </button>
            )}
            {typeof battery === 'number' && (
              <span className={`badge ${battery < 12 ? 'err' : battery < 12.6 ? 'warn' : 'ok'} connbar-battery`} title={`Battery ${battery.toFixed(2)} V (${batteryWord})`}>
                <span aria-hidden>{battery < 12 ? '✕' : battery < 12.6 ? '!' : '✓'}</span> {battery.toFixed(2)} V
              </span>
            )}
            {showBuild && (
              <span className="chip connbar-build" title={buildTip}>
                {build}
              </span>
            )}
            {showDetails && (
              <button
                ref={detailsRef}
                className="btn ghost icon connbar-more"
                aria-label="Robot details"
                aria-haspopup="dialog"
                aria-expanded={detailsOpen}
                title="Robot details: name, round trip, battery, and the code on the robot"
                onClick={() => setDetailsOpen((v) => !v)}
              >
                <span aria-hidden>⋯</span>
              </button>
            )}
          </div>
        </>
      )}
      <div className="spacer" />
      <div className="connbar-group">
        {recording && <RecIndicator startedAt={recStarted} />}
        {replay && (
          <span className="badge info pulse" title="The data on every page comes from a recording">
            <span aria-hidden>⟲</span> Replay
          </span>
        )}
        <button className="btn ghost icon" onClick={toggle} aria-label={themeLabel} title={themeLabel}>
          <span key={theme} className="connbar-theme-icon" aria-hidden>
            {theme === 'dark' ? <MoonIcon /> : <SunIcon />}
          </span>
        </button>
      </div>
      {menuAt && <PopupMenu x={menuAt.x} y={menuAt.y} items={recentItems} onClose={() => setMenuAt(null)} label="Robot addresses" minWidth={260} />}
      {detailsOpen && showDetails && detailsRef.current && (
        <DetailsPopover anchor={detailsRef.current} rows={detailRows} onClose={() => setDetailsOpen(false)} />
      )}
    </header>
  );
}

/*
 * Theme switch icons: drawn in SVG, since the text glyphs (☀ ☾) depend on the font and the sun reads as an asterisk
 * at 16 px.  They show the current theme; the button's aria-label says what a click does.  Stroked in currentColor,
 * so they follow the button's text color in both themes.
 */
function SunIcon() {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <svg className="connbar-theme-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" focusable="false">
      <circle cx="12" cy="12" r="4" />
      {rays.map((a) => (
        <line key={a} x1="12" y1="2.5" x2="12" y2="5" transform={`rotate(${a} 12 12)`} />
      ))}
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg className="connbar-theme-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" focusable="false">
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  );
}

/**
 * The details that give way on a narrow bar, in a small popover under the "Robot details" button.  Escape, a click
 * outside, or moving the focus out closes it; the focus goes back to the button.
 */
function DetailsPopover({ anchor, rows, onClose }: { anchor: HTMLElement; rows: { k: string; v: string }[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Right-aligned under the button, kept inside the window.  Viewport px -> CSS px (only differs from 1 in a plain
  // browser, where the UI scale is CSS zoom), like PopupMenu.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const z = cssZoomFactor();
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth * z;
    const left = Math.max(6, Math.min(a.right - w, window.innerWidth - w - 6));
    setPos({ left: left / z, top: (a.bottom + 6) / z });
  }, [anchor, rows.length]);

  // Focus moves in once it is placed and visible (a hidden element cannot take the focus), so Escape works at once.
  const placed = pos != null;
  useEffect(() => {
    if (placed) ref.current?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.contains(t)) return;
      onClose();
    };
    const onResize = () => onClose();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', onResize);
    };
    // Set up once per opening: onClose only flips a flag in the bar, so a new function each render changes nothing.
  }, [anchor]); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div
      ref={ref}
      className="menu connbar-details"
      role="dialog"
      aria-label="Robot details"
      tabIndex={-1}
      style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : 'hidden' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
          anchor.focus();
        } else if (e.key === 'Tab') {
          // The popover lives at the end of the page; Tab goes on from its button, as if it sat right after it.
          onClose();
          anchor.focus();
        }
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !e.currentTarget.contains(to) && !anchor.contains(to)) onClose();
      }}
    >
      <div className="menu-title">Robot details</div>
      <dl className="connbar-details-list">
        {rows.map((r) => (
          <div key={r.k} className="connbar-details-row">
            <dt>{r.k}</dt>
            <dd>{r.v}</dd>
          </div>
        ))}
      </dl>
    </div>,
    document.body,
  );
}

function RecIndicator({ startedAt }: { startedAt: number | null }) {
  const [, setT] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setT((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <button className="btn small connbar-rec" onClick={() => navigate('logs')} title="Recording every robot message. Open Logs & Recordings to stop.">
      <span className="rec-dot pulse" aria-hidden />
      <span>REC</span>
      <span className="mono connbar-rec-time">{startedAt ? formatDuration(Date.now() - startedAt) : ''}</span>
    </button>
  );
}
