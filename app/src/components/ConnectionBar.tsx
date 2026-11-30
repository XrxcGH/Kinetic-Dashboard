import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PORT } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { useTheme } from '../lib/theme';
import { navigate } from '../lib/nav';
import { PopupMenu, type MenuEntry } from './Menu';
import { getAppSetting, setAppSetting } from './appSettings';
import { useRecorder } from './recorder';
import { formatDuration } from './format';
import { notifyError } from './toast';

const PRESET_HOSTS: { host: string; label: string }[] = [
  { host: '192.168.43.1', label: 'Control Hub Wi-Fi' },
  { host: '192.168.49.1', label: 'Phone Robot Controller (Wi-Fi Direct)' },
  { host: 'localhost', label: 'Simulator on this laptop' },
];

function addrText(host: string, port: number) {
  return `${host}${port !== DEFAULT_PORT ? ':' + port : ''}`;
}

/**
 * Top bar: robot address (with recent addresses), connect / disconnect, link status, robot + build info, active
 * OpMode with a global STOP, battery, recording / replay status, and the theme switch.
 */
export function ConnectionBar() {
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const status = useRobot((s) => s.status);
  const latencyMs = useRobot((s) => s.latencyMs);
  const hello = useRobot((s) => s.hello);
  const opModeState = useRobot((s) => s.opModeState);
  const lastError = useRobot((s) => s.lastError);
  const source = useRobot((s) => s.source);
  const battery = useRobot((s) => s.values['Robot/Battery'] as number | undefined);
  const recording = useRecorder((s) => s.recording);
  const recStarted = useRecorder((s) => s.startedAt);
  const { theme, toggle } = useTheme();
  const [addr, setAddr] = useState(addrText(host, port));
  const [recent, setRecent] = useState<string[]>([]);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [stopping, setStopping] = useState(false);
  const addrRef = useRef<HTMLDivElement>(null);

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
      const r = await useRobot.getState().opMode('stop');
      if (!r.ok) throw new Error(r.error || 'The robot refused to stop');
    } catch (e) {
      notifyError('STOP failed', e);
    } finally {
      setStopping(false);
    }
  };

  const replay = source === 'replay';
  const connected = status === 'connected';
  const dot = replay ? 'info' : connected ? 'ok' : status === 'connecting' ? 'warn live' : 'err';
  const opName = opModeState?.name && !opModeState.name.startsWith('$') ? opModeState.name : null;
  const opActive = !!opName && (opModeState?.state === 'INIT' || opModeState?.state === 'RUNNING');
  const statusText = replay
    ? 'Replaying a recording (not connected)'
    : connected
      ? `${hello?.robot.name ?? 'Robot'}${hello?.robot.sim ? ' (simulator)' : ''} · ${latencyMs ?? '–'} ms`
      : status === 'connecting'
        ? 'Connecting…'
        : 'Not connected';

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

  return (
    <header className="connbar" aria-label="Robot connection">
      <span className={`dot ${dot}`} aria-hidden />
      <div className="connbar-addr" ref={addrRef}>
        <input
          className="input mono"
          value={addr}
          onChange={(e) => setAddr(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && connectTo(addr)}
          aria-label="Robot address"
          title="Robot address (Control Hub Wi-Fi: 192.168.43.1). Add :port if it is not 5810."
          spellCheck={false}
        />
        <button
          className="btn ghost icon small connbar-recent"
          aria-label="Recent robot addresses"
          aria-haspopup="menu"
          title="Recent and common robot addresses"
          onClick={() => {
            const r = addrRef.current?.getBoundingClientRect();
            setMenuAt({ x: r?.left ?? 0, y: (r?.bottom ?? 40) + 4 });
          }}
        >
          ▾
        </button>
      </div>
      {status === 'disconnected' || replay ? (
        <button className="btn primary small" onClick={() => connectTo(addr)} disabled={replay} title={replay ? 'Exit the replay first' : 'Connect to the robot'}>
          Connect
        </button>
      ) : (
        <button className="btn small" onClick={() => useRobot.getState().disconnect()}>
          Disconnect
        </button>
      )}
      <span className="connbar-status truncate" role="status" aria-live="polite" title={lastError ?? statusText}>
        <span className={connected && !replay ? 'text-go' : replay ? 'text-accent' : status === 'connecting' ? 'text-warn' : 'muted'} aria-hidden>
          {replay ? '⟲ ' : connected ? '✓ ' : status === 'connecting' ? '… ' : '✕ '}
        </span>
        {statusText}
      </span>
      <div className="sep" />
      {(connected || replay) && (
        <>
          <span
            className={`badge ${opModeState?.state === 'RUNNING' ? 'ok' : opModeState?.state === 'INIT' ? 'warn' : 'off'} connbar-op truncate`}
            title={opName ? `${opModeState?.state}: ${opName}` : 'No OpMode is running'}
          >
            {opName ? (
              <>
                <span aria-hidden>{opModeState?.state === 'RUNNING' ? '▶' : '◐'}</span> <strong>{opModeState?.state}</strong>&nbsp;{opName}
              </>
            ) : (
              'No OpMode'
            )}
          </span>
          {opActive && !replay && (
            <button className={`btn stop small connbar-stop ${stopping ? 'busy' : ''}`} onClick={() => void stopOpMode()} title="Stop the OpMode now">
              ■ STOP
            </button>
          )}
          {typeof battery === 'number' && (
            <span
              className={`badge ${battery < 12 ? 'err' : battery < 12.6 ? 'warn' : 'ok'}`}
              title={`Battery ${battery.toFixed(2)} V (${battery < 12 ? 'low: charge it' : battery < 12.6 ? 'getting low' : 'good'})`}
            >
              <span aria-hidden>{battery < 12 ? '✕' : battery < 12.6 ? '!' : '✓'}</span> {battery.toFixed(2)} V
            </span>
          )}
          {hello?.build?.commit && (
            <span
              className="chip connbar-build"
              title={`Code on the robot: ${hello.build.branch ?? ''} ${hello.build.commit} built ${hello.build.time ?? ''}${hello.build.dirty ? ' with uncommitted changes' : ''}`}
            >
              {hello.build.branch ?? '?'}@{hello.build.commit.slice(0, 7)}
              {hello.build.dirty ? '*' : ''}
            </span>
          )}
        </>
      )}
      <div className="spacer" />
      {recording && <RecIndicator startedAt={recStarted} />}
      {replay && (
        <span className="badge info pulse" title="The data on every page comes from a recording">
          ⟲ REPLAY
        </span>
      )}
      <button
        className="btn ghost icon"
        onClick={toggle}
        aria-label={`Switch to the ${theme === 'dark' ? 'paper (light)' : 'ink (dark)'} theme`}
        title={`Switch to the ${theme === 'dark' ? 'paper (light)' : 'ink (dark)'} theme`}
      >
        <span aria-hidden>{theme === 'dark' ? '☾' : '☀'}</span>
      </button>
      {menuAt && <PopupMenu x={menuAt.x} y={menuAt.y} items={recentItems} onClose={() => setMenuAt(null)} label="Robot addresses" minWidth={260} />}
    </header>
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
      REC {startedAt ? formatDuration(Date.now() - startedAt) : ''}
    </button>
  );
}
