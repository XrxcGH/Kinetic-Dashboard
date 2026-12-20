// The Kinetic WebSocket transport (FRC-SPEC §3.2, plan item 12 prerequisite P1): the connection code that robot/store.ts
// had inline, moved here without a behavior change.  One JSON message per text frame, both ways (shared/protocol.ts).
//
// The port probe (INTEROP-SPEC T2): connect() tries target.ports in order.  A socket that never opens moves on to the next
// port at once.  While another port is left (automatic mode), a socket that opens but does not send Kinetic's hello
// first, within HELLO_WAIT_MS, is another program's server: it is closed and the next port is tried.  On the last port
// the socket counts as connected when it opens.  After the last port fails, the store explains why and runs its
// reconnect loop (which starts the list again).
import type { ClientMsg, ServerMsg } from '@shared/protocol';
import { HELLO_WAIT_MS, isKineticHello } from '../portProbe';
import type { RobotTransport, TransportEvents, TransportTarget } from './types';

export class KineticTransport implements RobotTransport {
  readonly kind = 'kinetic' as const;
  private ws: WebSocket | null = null;
  /** Automatic port mode: closes a socket that opened but sent no Kinetic hello in time, so the next port is tried. */
  private helloTimer: number | null = null;

  connect(target: TransportTarget, events: TransportEvents): void {
    this.close();
    this.openSocket(target, events, 0);
  }

  close(): void {
    this.clearHelloTimer();
    const s = this.ws;
    if (!s) return;
    this.ws = null;
    s.onopen = null;
    s.onclose = null;
    s.onerror = null;
    s.onmessage = null;
    try {
      s.close();
    } catch {
      /* ignore */
    }
  }

  isOpen(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  send(msg: ClientMsg): boolean {
    if (!this.isOpen()) return false;
    this.ws!.send(JSON.stringify(msg));
    return true;
  }

  private clearHelloTimer() {
    if (this.helloTimer != null) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }
  }

  /** Opens the WebSocket to target.ports[i] (see the header). */
  private openSocket(target: TransportTarget, events: TransportEvents, i: number) {
    const { host: h, ports } = target;
    const p = ports[i];
    const last = i >= ports.length - 1;
    events.port(p);
    let opened = false;
    let kinetic = false;
    let sock: WebSocket;
    try {
      sock = new WebSocket(target.url(p));
    } catch (e) {
      if (!last) {
        this.openSocket(target, events, i + 1);
        return;
      }
      events.failed(String(e));
      return;
    }
    this.ws = sock;
    const tryNext = () => {
      if (this.ws !== sock) return;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close();
      } catch {
        /* ignore */
      }
      this.clearHelloTimer();
      this.openSocket(target, events, i + 1);
    };
    sock.onopen = () => {
      if (this.ws !== sock) return;
      opened = true;
      if (last) {
        events.open(h);
        return;
      }
      this.helloTimer = window.setTimeout(() => {
        this.helloTimer = null;
        if (!kinetic) tryNext();
      }, HELLO_WAIT_MS);
    };
    sock.onmessage = (ev) => {
      if (this.ws !== sock) return;
      let msg: ServerMsg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
      } catch {
        if (!last && !kinetic) tryNext();
        return;
      }
      if (!kinetic) {
        if (isKineticHello(msg)) {
          kinetic = true;
          // The port that answered for this address is tried first next time.
          events.answered(h, p);
          if (!last) {
            this.clearHelloTimer();
            events.open(h);
          }
        } else if (!last) {
          tryNext();
          return;
        }
      }
      events.message(msg, performance.now());
    };
    sock.onerror = () => {
      if (this.ws !== sock) return;
      // Only a connection that never opened says anything about reachability, and only the last port's.
      if (!opened && last) events.unreachable(h, ports);
    };
    sock.onclose = () => {
      if (this.ws !== sock) return;
      // Never opened, or opened without Kinetic's hello: the next port.
      if (!last && !kinetic) {
        tryNext();
        return;
      }
      this.ws = null;
      this.clearHelloTimer();
      // Closed on its own after it connected: the link is lost (a socket that never connected was never up).
      events.closed();
    };
  }
}
