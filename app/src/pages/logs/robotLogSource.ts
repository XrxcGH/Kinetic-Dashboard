// The robot's logs over the network, for the Robot log tab (RobotLog.tsx) and its Wi-Fi file list (UsbLogs.tsx): every
// request goes through the robot files service (robot/files; plan item 12 P1), never to a robot URL directly.  Each
// checks competition mode first (R704) and has its own timeout.
import { robotRequestsBlocked } from '../../robot/store';
import { robotFiles, type RobotFilesInit } from '../../robot/files';

/** Runs one request with a timeout; an answer that is not 2xx is an error, and the timeout says so in words. */
async function withTimeout(timeoutMs: number, call: (init: RobotFilesInit) => Promise<Response>): Promise<Response> {
  if (robotRequestsBlocked()) throw new Error('Competition mode is on');
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await call({ signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    return res;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The robot did not answer in time');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The robot log: its tail, or the whole log (a robot that cannot send the whole log answers 404, and the tail is
 * fetched instead; `source` says which arrived).  truncated = the whole log was over 32 MB, so its last 32 MB came.
 */
export async function fetchRobotLog(source: 'tail' | 'full'): Promise<{ text: string; source: 'tail' | 'full'; truncated: boolean }> {
  if (robotRequestsBlocked()) throw new Error('Competition mode is on');
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), source === 'full' ? 120_000 : 12_000);
  try {
    const res = await robotFiles().robotLog(source === 'full', { signal: ctrl.signal, cache: 'no-store' });
    if (source === 'full' && res.status === 404) return await fetchRobotLog('tail');
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const truncated = res.headers.get('X-Kinetic-Truncated') === '1';
    return { text: await res.text(), source, truncated };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The robot did not answer in time');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** The robot's log file list as the robot sent it (JSON; the caller checks each entry). */
export async function fetchRobotLogList(): Promise<unknown> {
  const res = await withTimeout(12_000, (init) => robotFiles().listLogs(init));
  return res.json();
}

/** One listed robot file; the robot sends at most its last 32 MB (truncated). */
export async function fetchRobotFile(name: string): Promise<{ text: string; truncated: boolean }> {
  const res = await withTimeout(120_000, (init) => robotFiles().logFile(name, init));
  return { text: await res.text(), truncated: res.headers.get('X-Kinetic-Truncated') === '1' };
}
