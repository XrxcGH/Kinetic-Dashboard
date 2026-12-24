// "Turn on device readings to see ...", with a button that turns them on right here: the switch itself is at the top of
// the page, out of view.  The same request as that switch (robot/hw.ts), at its rate.
import type { ReactNode } from 'react';
import { useHwMonitor } from '../../robot/hw';
import { useRobot } from '../../robot/store';

export function ReadingsOffNote({ children }: { /** The rest of the sentence: "to see power and position." */ children: ReactNode }) {
  const { busy, set } = useHwMonitor();
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  return (
    <div className="sp-note" style={{ alignItems: 'center', flexWrap: 'wrap', gap: '4px 12px' }}>
      <span>Turn on device readings {children}</span>
      <button type="button" className="btn small" disabled={busy || !connected} onClick={() => void set(true)}>
        Turn on
      </button>
    </div>
  );
}
