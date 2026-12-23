// The 3D Field page's source bar (SourceBar.tsx), its pure half: the words each source chip shows, the robot
// address the Robot chip connects to, the project's sim command setting, the first-run confirmation key, and the
// wrong-season check (the camera keys 1 to 6 are views.ts VIEW_PRESET_KEYS).
// Node-importable: type-only imports, runtime imports with the .ts suffix.
import type { TopicInfo } from '../../../shared/protocol.ts';
import { parseSimCommand, simCommandText } from '../../../shared/ipc.ts';

// ------------------------------------------------------------------------------------------------ chips

/** How a chip looks: on (connected or playing), quiet (connected, but not responding), busy (connecting or running), found (ready to use), off. */
export type ChipTone = 'on' | 'quiet' | 'busy' | 'found' | 'off';

export interface ChipState {
  tone: ChipTone;
  /** The state in words, always shown (never color alone). */
  word: string;
}

/** Addresses on this laptop (the simulator's). */
export function isLocalHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

/** The robot store fields the chips read. */
export interface LinkLike {
  status: 'disconnected' | 'connecting' | 'reconnecting' | 'connected';
  source: 'live' | 'replay';
  host: string;
  lastError?: string | null;
  /** The hello's robot.sim: true for a simulator, false for a robot, absent until the hello arrives. */
  sim?: boolean;
  /** Connected, but the robot has gone silent. */
  notResponding?: boolean;
}

/** The chip of the robot or simulator Kinetic is connected to. */
function connectedChip(s: LinkLike): ChipState {
  return s.notResponding ? { tone: 'quiet', word: 'Not responding' } : { tone: 'on', word: 'Connected' };
}

/**
 * Where a live link goes: 'sim' or 'robot' once connected (by the hello's sim flag, on any host: a robot over USB is
 * on localhost too), and by the address only while connecting (before the hello). null for no live link.
 */
function linkTarget(s: LinkLike): { to: 'sim' | 'robot'; connected: boolean } | null {
  if (s.source !== 'live' || s.status === 'disconnected') return null;
  const connected = s.status === 'connected' && s.sim !== undefined;
  const to = connected ? (s.sim ? 'sim' : 'robot') : isLocalHost(s.host) ? 'sim' : 'robot';
  return { to, connected };
}

/**
 * The Robot chip: Connected or Connecting while the app's link goes to a robot, "Using the simulator" while it goes
 * to a simulator, Not found after a failed try at a robot address, else Not connected.
 */
export function robotChip(s: LinkLike): ChipState {
  const t = linkTarget(s);
  if (t?.to === 'robot') return t.connected ? connectedChip(s) : { tone: 'busy', word: 'Connecting' };
  if (t?.to === 'sim' && t.connected) return { tone: 'off', word: 'Using the simulator' };
  if (!t && s.source === 'live' && !isLocalHost(s.host) && s.lastError) return { tone: 'off', word: 'Not found' };
  return { tone: 'off', word: 'Not connected' };
}

/** The Sim chip: Connected or Connecting to a simulator, else Found when one answers on this laptop, else Not found. */
export function simChip(s: LinkLike, found: boolean | null): ChipState {
  const t = linkTarget(s);
  if (t?.to === 'sim') return t.connected ? connectedChip(s) : { tone: 'busy', word: 'Connecting' };
  if (found) return { tone: 'found', word: 'Found' };
  return { tone: 'off', word: found === null ? 'Looking' : 'Not found' };
}

/** true while the app is connected to a simulator (the Robot chip then switches to the robot). */
export function usingSim(s: LinkLike): boolean {
  const t = linkTarget(s);
  return !!t && t.to === 'sim' && t.connected;
}

/** The address the Robot chip connects to: the app's address when it is a robot's, else the last robot one, else the hub's. */
export function robotAddress(current: string, recent: readonly unknown[], fallback: string): string {
  if (current.trim() && !isLocalHost(current)) return current.trim();
  for (const r of recent) if (typeof r === 'string' && r.trim() && !isLocalHost(r.trim().replace(/:\d+$/, ''))) return r.trim();
  return fallback;
}

// ------------------------------------------------------------------------------------------------ sim command

/** App setting key: the sim command of each project folder, on this laptop ({ [projectDir]: SimSetting }). */
export const SIM_SETTING_KEY = 'field3d.simRun';

export interface SimSetting {
  /** The command as the user typed it ('' = none). */
  command: string;
  /** The run's log folder, relative to the project folder ('' = none). */
  logDir: string;
  /** confirmKey() of the command the user confirmed to run (absent until the first run is confirmed). */
  confirmed?: string;
}

export const EMPTY_SIM: SimSetting = { command: '', logDir: '' };

/** The sim setting of `dir` from the app setting's value (empty for anything malformed). */
export function readSimSetting(raw: unknown, dir: string): SimSetting {
  if (!dir || !raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_SIM;
  const v = (raw as Record<string, unknown>)[dir];
  if (!v || typeof v !== 'object' || Array.isArray(v)) return EMPTY_SIM;
  const o = v as Record<string, unknown>;
  const out: SimSetting = { command: typeof o.command === 'string' ? o.command : '', logDir: typeof o.logDir === 'string' ? o.logDir : '' };
  if (typeof o.confirmed === 'string') out.confirmed = o.confirmed;
  return out;
}

/** The app setting's value with `dir`'s setting replaced (an empty setting removes the folder). */
export function writeSimSetting(raw: unknown, dir: string, next: SimSetting): Record<string, SimSetting> {
  const all: Record<string, SimSetting> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const s = readSimSetting({ [k]: v }, k);
      if (s.command || s.logDir) all[k] = s;
    }
  }
  if (next.command.trim() || next.logDir.trim()) all[dir] = next;
  else delete all[dir];
  return all;
}

/** The key a confirmation is saved under: the folder and the exact arguments (any change asks again). */
export function confirmKey(dir: string, argv: readonly string[]): string {
  return JSON.stringify([dir, ...argv]);
}

/** The command ready to run, or why not: none set, or not readable. */
export type SimPlan = { kind: 'none' } | { kind: 'error'; message: string } | { kind: 'ok'; argv: string[]; text: string; confirmed: boolean };

export function simPlan(dir: string, s: SimSetting): SimPlan {
  if (!dir || !s.command.trim()) return { kind: 'none' };
  const p = parseSimCommand(s.command);
  if ('error' in p) return { kind: 'error', message: p.error };
  return { kind: 'ok', argv: p.argv, text: simCommandText(p.argv), confirmed: s.confirmed === confirmKey(dir, p.argv) };
}

/** "0:07" or "1:02:03": the time a run has taken. */
export function runTimeText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// ------------------------------------------------------------------------------------------------ season

/** The entry name (under any prefix) that may carry the code's view settings as JSON, the season among them. */
export const VIEW_ENTRY_NAME = 'Kinetic/View';

function seasonIn(v: unknown): string | null {
  let o = v;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const s = (o as Record<string, unknown>).season;
  return typeof s === 'string' && s.trim() ? s.trim() : null;
}

/**
 * The season the robot code or log declares: a Kinetic/View entry's `season` (its value as JSON, or its metadata),
 * else any topic metadata `season`. null when nothing declares one.
 */
export function declaredSeason(topics: readonly TopicInfo[], valueOf: (name: string) => unknown): string | null {
  for (const t of topics) {
    if (t.name !== VIEW_ENTRY_NAME && !t.name.endsWith(`/${VIEW_ENTRY_NAME}`)) continue;
    const s = seasonIn(valueOf(t.name)) ?? seasonIn(t.meta);
    if (s) return s;
  }
  for (const t of topics) {
    const s = seasonIn(t.meta);
    if (s) return s;
  }
  return null;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * true when a declared season names the app's pack: its id or name, with or without the year ("BIOBUZZ-2026",
 * "biobuzz", and "ftc-2026-biobuzz" all name a pack with id ftc-2026-biobuzz and name BIOBUZZ).
 */
export function seasonMatches(declared: string, pack: { id: string; name: string }): boolean {
  const d = squash(declared);
  const id = squash(pack.id);
  const name = squash(pack.name);
  if (!d) return true;
  return d === id || d === name || (!!name && d.includes(name)) || id.includes(d);
}
