// The simulator over its WebSocket: OpModes, values, faults, and the demo gamepad.
import { SIM } from './options.mjs';

function simCall(send, { waitFor, timeoutMs = 4000 } = {}) {
  return new Promise((resolve) => {
    let ws;
    const got = { opmodes: null, state: null, result: null };
    const done = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(got);
    };
    const timer = setTimeout(done, timeoutMs);
    try {
      ws = new WebSocket(SIM);
    } catch {
      clearTimeout(timer);
      resolve(null);
      return;
    }
    ws.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    ws.onopen = () => send && ws.send(JSON.stringify(send));
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'opmodes') got.opmodes = m.list;
      if (m.t === 'opmodeState') got.state = m;
      if (m.t === 'result') got.result = m;
      if (waitFor && waitFor(got)) {
        clearTimeout(timer);
        done();
      }
    };
  });
}
let reqId = 100;
export const simState = () => simCall(null, { waitFor: (g) => g.opmodes && g.state, timeoutMs: 2500 });
export const simOp = (action, name) => simCall({ t: 'opmode', action, name, req: ++reqId }, { waitFor: (g) => !!g.result, timeoutMs: 5000 });
/** Turns one of the simulator's made-up hardware faults on or off. */
export const simFault = (flag, on) => simCall({ t: 'simFault', flag, on, req: ++reqId }, { waitFor: (g) => !!g.result, timeoutMs: 3000 });
export const activeName = (st) => (st?.name && !st.name.startsWith('$') && st.state !== 'STOPPED' ? st.name : null);

/** "Sim/Demo gamepad" (the simulator walks every control of gamepad 1) while any combo is on the Controllers page. */
const DEMO_GAMEPAD = 'Sim/Demo gamepad';
let demoUsers = 0;
export const simSet = (name, value) => simCall({ t: 'set', name, value, req: ++reqId }, { waitFor: (g) => !!g.result, timeoutMs: 3000 });
export async function demoGamepad(on) {
  if (on) {
    if (demoUsers++ === 0) await simSet(DEMO_GAMEPAD, true);
  } else if (demoUsers > 0 && --demoUsers === 0) await simSet(DEMO_GAMEPAD, false);
}
/** At the end of the run: the demo gamepad off, whoever still holds it. */
export async function stopDemoGamepad() {
  if (demoUsers > 0) {
    demoUsers = 0;
    await simSet(DEMO_GAMEPAD, false).catch(() => {});
  }
}
