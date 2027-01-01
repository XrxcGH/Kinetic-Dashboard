// What stays on screen when a part of the window fails while it draws: the rest of the window, with STOP, Esc, and the
// other pages.  Without it, React takes the whole window away.
import { Component, type ReactNode } from 'react';
import { WidgetState } from '../components/WidgetState';
import { ToastHost } from '../components/toast';
import { StopButton, StopOff } from '../robot/StopButton';
import { useLostRobot } from '../robot/lastOpMode';

/** Shows `fallback` (nothing by default) in place of children that failed; its argument draws them again. */
export class CrashGuard extends Component<{ children: ReactNode; fallback?: (retry: () => void) => ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback?.(() => this.setState({ failed: false })) ?? null;
  }
}

export const pageCrash = (retry: () => void) => (
  <WidgetState
    kind="error"
    title="This page stopped working"
    hint="The other pages still work. While the robot is connected, STOP and Esc work, too."
    action={{ label: 'Try again', icon: 'refresh', onClick: retry }}
  />
);

/** STOP where the connection bar is gone.  With the robot lost it stays, off, as on the bar, and says what to do. */
function CrashStop({ className }: { className?: string }) {
  const { lost } = useLostRobot();
  return (
    <>
      <StopButton className={className} off={lost ? <StopOff lost /> : null} />
      {lost && <span className="connbar-status">Not connected: press STOP on the Driver Station.</span>}
    </>
  );
}

export const connectionBarCrash = (retry: () => void) => (
  <section className="connbar connbar-crashed" aria-label="Robot connection">
    <div className="connbar-group">
      <span className="connbar-status">The connection bar stopped working.</span>
      <button type="button" className="btn small" onClick={retry}>
        Try again
      </button>
      <CrashStop className="connbar-stop" />
    </div>
  </section>
);

/** In place of the whole window. */
export const windowCrash = () => (
  <main className="shell" aria-label="Kinetic stopped working">
    <div className="page-wrap">
      <WidgetState
        kind="error"
        title="Kinetic stopped working"
        hint="While the robot is connected, Esc still sends STOP. If it runs on, press STOP on the Driver Station."
        action={{ label: 'Reload', icon: 'refresh', onClick: () => window.location.reload() }}
      />
      <div className="crash-stop">
        <CrashStop />
      </div>
    </div>
    <ToastHost />
  </main>
);