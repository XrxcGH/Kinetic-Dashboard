// Replay transport bar, shown at the bottom of the main area while a recording is replayed:
// play / pause, speed, scrubber, time, recording name, and Exit replay.
import { useEffect, useState } from 'react';
import { useRobot, type ReplayInfo } from '../robot/store';
import { formatDuration } from '../lib/format';
import { baseName } from '../lib/paths';
import './replayBar.css';

const SPEEDS = [0.25, 0.5, 1, 2, 4];

export function ReplayBar() {
  const replay = useRobot((s) => (s.source === 'replay' ? s.replay : null));
  if (!replay) return null;
  return <ReplayBarInner replay={replay} />;
}

function ReplayBarInner({ replay }: { replay: ReplayInfo }) {
  const [drag, setDrag] = useState<number | null>(null);
  const st = useRobot.getState;
  const pos = drag ?? replay.positionMs;
  const atEnd = !replay.playing && replay.positionMs >= replay.durationMs - 1;

  // Space toggles play / pause while the focus is not in a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) return;
      e.preventDefault();
      const r = st().replay;
      if (r?.playing) st().replayPause();
      else st().replayPlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [st]);

  const commit = () => {
    if (drag != null) {
      st().replaySeek(drag);
      setDrag(null);
    }
  };

  return (
    <div className="replay-bar slide-up" role="group" aria-label="Replay controls">
      <span className="replay-tag" title="The data on every page comes from this recording, not from the robot">
        <span className="replay-dot pulse" aria-hidden />
        Replay
      </span>
      <button
        className="btn primary replay-play"
        onClick={() => (replay.playing ? st().replayPause() : st().replayPlay())}
        title={replay.playing ? 'Pause (Space)' : atEnd ? 'Play again from the start (Space)' : 'Play (Space)'}
        aria-label={replay.playing ? 'Pause' : atEnd ? 'Play again from the start' : 'Play'}
      >
        <span aria-hidden>{replay.playing ? '❚❚' : atEnd ? '↻' : '▶'}</span>
      </button>
      <div className="seg replay-speed" role="group" aria-label="Playback speed" title="Playback speed">
        {SPEEDS.map((s) => (
          <button key={s} className={replay.speed === s ? 'active' : ''} aria-pressed={replay.speed === s} onClick={() => st().replaySetSpeed(s)}>
            {s}×
          </button>
        ))}
      </div>
      <span className="mono replay-time">
        {formatDuration(pos, true)} <span className="muted">/ {formatDuration(replay.durationMs, true)}</span>
      </span>
      <input
        className="replay-scrub"
        type="range"
        min={0}
        max={Math.max(1, Math.round(replay.durationMs))}
        step={10}
        value={Math.round(pos)}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        title="Drag to seek"
        aria-label="Replay position"
        aria-valuetext={`${formatDuration(pos, true)} of ${formatDuration(replay.durationMs, true)}`}
      />
      <span className="replay-name truncate" title={replay.name}>
        {baseName(replay.name)}
      </span>
      <button className="btn small replay-exit" onClick={() => st().exitReplay()} title="Stop replaying and reconnect to the robot">
        Exit replay
      </button>
    </div>
  );
}
