// The robot connection's status words.  Pure (no imports): node tests and the title bar's text modules load it.
//
//   disconnected   no connection, and none is being tried (the person pressed Disconnect, competition mode, a replay
//                  ended, or automatic reconnect is off)
//   connecting     a connection the person asked for (Connect, a new address, start-up) is being tried
//   reconnecting   the automatic reconnect loop: it stays this, steady, from the first failed or lost connection until
//                  the robot connects or the loop stops (Disconnect, reconnect off, competition mode); it never flips
//                  back to disconnected between tries
//   connected      Kinetic's server answered; robot commands can go out
//
// Every surface treats reconnecting like connecting (the words, the loaders, and the gates), and no robot command goes
// out until the status is connected.

export type ConnStatus = 'disconnected' | 'connecting' | 'reconnecting' | 'connected';

/** true while a connection is being tried: connecting, or the reconnect loop. */
export function isConnecting(status: string | null | undefined): boolean {
  return status === 'connecting' || status === 'reconnecting';
}
