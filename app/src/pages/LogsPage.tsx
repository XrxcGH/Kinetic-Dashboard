// Logs & Recordings: the live Kinetic message log, the robot controller log, and the session recorder
// (record everything the robot sends, plot it, export CSV, or replay it through every page).
import { useEffect, useState } from 'react';
import { robotRequestsBlocked, useRobot } from '../robot/store';
import { useNav } from '../lib/nav';
import { isElectron } from '../lib/ipc';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/hooks';
import { useRecordToggle, useRecorder } from '../robot/recorder';
import { Icon, type IconName } from '../components/icons';
import { EmptyState } from '../components/pageKit';
import { setTab, useLogsUi, type TabId } from './logs/logsUi';
import { LiveLog } from './logs/LiveLog';
import { RobotLog } from './logs/RobotLog';
import { RecordingsTab } from './logs/Recordings';
import './logs/logs.css';

const TABS: { id: TabId; label: string; hint: string; icon: IconName }[] = [
  { id: 'live', label: 'Kinetic log', hint: 'Messages from the robot code and Kinetic, live', icon: 'list' },
  { id: 'robot', label: 'Robot log', hint: 'The Robot Controller log on the Control Hub, and log files over Wi-Fi or a USB cable', icon: 'cpu' },
  { id: 'recordings', label: 'Recordings', hint: 'Record a session, plot it, export CSV, or replay it', icon: 'record' },
];

export default function LogsPage() {
  const tab = useLogsUi((s) => s.tab);
  // Keyed on the params object, not params.tab: every navigate('logs', {tab}) makes a new one, so a second
  // "Show in robot log" switches back to the tab even when params.tab was already 'robot'.
  const navParams = useNav((s) => s.params);
  // Competition mode: the robot log is never asked for over Wi-Fi (it comes straight from the Control Hub).  The desktop
  // app still offers its USB source (after a confirmation); the browser has no USB, so it shows a notice.
  const blocked = useRobot(robotRequestsBlocked);
  // The Robot log tab stays mounted once shown (hidden while another tab is), so its loaded log, filters, and search
  // survive a tab switch.  The other tabs keep their state in stores and mount fresh.
  const [robotKept, setRobotKept] = useState(tab === 'robot');

  useEffect(() => {
    const t = navParams.tab;
    if (t === 'live' || t === 'robot' || t === 'recordings') setTab(t);
  }, [navParams]);

  useEffect(() => {
    if (tab === 'robot') setRobotKept(true);
  }, [tab]);

  return (
    <div className="logs-page page-anim">
      <div className="page-header">
        <h1>Logs &amp; Recordings</h1>
        <span className="page-sub">Robot messages, the controller log, and recorded sessions you can replay.</span>
        <div className="toolbar">
          <RecordButton />
        </div>
      </div>
      <div
        className="tabs logs-tabs"
        role="tablist"
        aria-label="Logs and recordings"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const i = TABS.findIndex((t) => t.id === tab);
          const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
          setTab(next.id);
          e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
          e.preventDefault();
        }}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            data-tab={t.id}
            className={`tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
            title={t.hint}
          >
            <Icon name={t.icon} size={14} />
            {t.label}
          </button>
        ))}
      </div>
      {tab !== 'robot' && (
        <div className="logs-tab-body fade-in" key={tab}>
          {tab === 'live' && <LiveLog />}
          {tab === 'recordings' && <RecordingsTab />}
        </div>
      )}
      {(robotKept || tab === 'robot') && (
        <div className="logs-tab-body fade-in" hidden={tab !== 'robot'}>
          {blocked && !isElectron ? (
            <div className="panel">
              <EmptyState icon="cpu" title="Competition mode is on">
                The robot log comes straight from the Control Hub, and Kinetic makes no robot connection in competition mode.
                Turn it off in Settings &gt; Network or on the banner to load the log, or use the desktop app to read it over a
                USB cable in the pits.
              </EmptyState>
            </div>
          ) : (
            <RobotLog active={tab === 'robot'} competition={blocked} />
          )}
        </div>
      )}
    </div>
  );
}

// ================================================================================================ record button

function RecordButton() {
  const recording = useRecorder((s) => s.recording);
  const startedAt = useRecorder((s) => s.startedAt);
  const replaying = useRobot((s) => s.source === 'replay');
  const now = useNow(1000, recording);
  const { busy, toggle: click } = useRecordToggle();
  if (recording) {
    return (
      <button className={`btn stop rec-header-btn ${busy ? 'busy' : ''}`} onClick={click} title="Stop recording and save the file">
        {!busy && <Icon name="stop" size={12} />} Stop recording <span className="mono">{formatDuration(now - (startedAt ?? now))}</span>
      </button>
    );
  }
  return (
    <button
      className={`btn rec-header-btn ${busy ? 'busy' : ''}`}
      onClick={click}
      disabled={replaying}
      title={replaying ? 'You cannot record while replaying a recording' : 'Record everything the robot sends, from any page'}
    >
      {!busy && <span className="rec-dot" aria-hidden />} Record
    </button>
  );
}
