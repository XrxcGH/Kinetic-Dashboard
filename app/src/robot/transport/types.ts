// The robot transport boundary (FRC-SPEC §3.2, plan item 12 prerequisite P1).  robot/store.ts owns the robot state
// (topics, values, OpModes, the reconnect loop, the link record, replay) and speaks to the robot only through a
// RobotTransport; the transport owns the connection itself.  KineticTransport (transport/kinetic.ts) is the Kinetic
// WebSocket of the FTC robot library, moved out of the store without a behavior change.  An NT4 transport (plan S4)
// implements the same interface, and maps NetworkTables messages onto the same ServerMsg shapes.
//
// Type-only module.
import type { ClientMsg, ServerMsg } from '@shared/protocol';

/** Where to connect: the robot address and the ports to try in order (robot/portProbe.ts portCandidates). */
export interface TransportTarget {
  host: string;
  /** Tried in order; the last one is the last chance (no hello wait on it). */
  ports: number[];
  /** The URL of the robot server on `port` over the current route (Wi-Fi or the USB forwards), read when each try starts. */
  url(port: number): string;
}

/**
 * What a transport tells the store, in the order the old WebSocket code did it.  Every callback belongs to the one
 * connect() that passed it; after close() or the next connect() none of them is called again.
 */
export interface TransportEvents {
  /** A try on `port` starts (the store's `port` follows it). */
  port(port: number): void;
  /** The server on `port` proved to be the robot (Kinetic: its hello): remember the port and the connection. */
  answered(host: string, port: number): void;
  /** The link is up: the store marks itself connected (the ping timer, the link record). */
  open(host: string): void;
  /** One message from the robot, with its local arrival time (performance.now()). */
  message(msg: ServerMsg, localTime: number): void;
  /** The last port never opened: the store explains why (unreachable, no library, competition mode). */
  unreachable(host: string, ports: number[]): void;
  /** The connection ended by itself (after it opened, or the last try failed): the store starts its reconnect loop. */
  closed(): void;
  /** The connection could not even start (an invalid URL): the store shows the message. */
  failed(message: string): void;
}

export interface RobotTransport {
  /** Which protocol this is. */
  readonly kind: 'kinetic' | 'nt4';
  /** Starts connecting (closing any connection first); events arrive through `events`. */
  connect(target: TransportTarget, events: TransportEvents): void;
  /** Closes the connection without any event (the store has already decided what happens next). */
  close(): void;
  /** true while a connection is open and can send. */
  isOpen(): boolean;
  /** Sends one command; false when nothing is open.  The store has already applied its checks (status, the write gate). */
  send(msg: ClientMsg): boolean;
}
