// The "Running alongside" card's rows (INTEROP-SPEC §3, in the words of docs/integrations.md "Running alongside other
// tools"): one row per tool the robot found in its code (hello.coexist), with the ports it uses on the robot, what
// Kinetic does about it, and what the team does.  Ids that belong to one tool share a row (FTC Dashboard and its
// Limelight proxy; Panels and its LimelightProxy plugin; NextFTC's telemetry server, commands, NextControl, and OpMode
// base class).  Ivy is Pedro Pathing's command library, so it gets its own row.  An id this version does not know gets
// a generic row, so a newer robot library never hides a tool.
//
// Pure, with runtime imports only from shared/ with the .ts suffix, so node tests load it directly.
import type { CoexistEntry, ServerPortInfo } from '../../../shared/protocol.ts';
import { compareVersions, extractVersion } from '../../../shared/semver.ts';

/** One tool: the ids that belong to it and its texts (functions of the detected ids where the facts depend on them). */
export interface CoexistTool {
  /** Stable key (React key, tests). */
  key: string;
  ids: string[];
  name: string;
  /** What each id is, shown under the tool's name ("Limelight proxy"); null = the tool itself (not listed). */
  parts: Record<string, string | null>;
  ports(ids: string[], ctx: CoexistContext): string;
  kinetic(ids: string[], ctx: CoexistContext): string;
  advice(ids: string[], ctx: CoexistContext): string;
}

/**
 * What else the robot reported that changes the card's words: hello.serverPort (its port, why, and its settings), and
 * for an absent report, hello.server (the library version) and hello.robot.sim (a simulator).
 */
export interface CoexistContext {
  serverPort?: ServerPortInfo | null;
  server?: string | null;
  sim?: boolean;
}

/** One table row: a tool and what the robot reported about it. */
export interface CoexistRow {
  key: string;
  name: string;
  /** The detected ids of this tool, in the robot's order. */
  ids: string[];
  /** What was found besides the tool itself ("Limelight proxy"), with any versions, or '' when nothing more. */
  found: string;
  ports: string;
  kinetic: string;
  advice: string;
  /** The robot's notes for this tool ("LimelightProxy plugin: owns 5800 and 5801; …."), in the robot's order. */
  notes: string[];
  /** True for an id this version of the app does not know. */
  unknown: boolean;
}

/** The advice when nothing needs changing (the card drops its What to do column when every row says this). */
export const NOTHING = 'Nothing.';

/**
 * The robot is on 5810 with NextFTC in the code because its settings say so (nextFtc 'keep'; with 'yield' the robot
 * reports 'configured' on 5810 only under 'keep', ServerConfig.portOrder).
 */
function keeps5810(sp: ServerPortInfo | null | undefined): boolean {
  return !!sp && sp.port === 5810 && (sp.config?.nextFtc === 'keep' || sp.reason === 'configured');
}

/**
 * The robot is on 5810 with NextFTC in the code although its settings say yield: it tried its fallback port first, that
 * port was in use, so it took 5810 (reason 'fallback-busy').
 */
function stuckOn5810(sp: ServerPortInfo | null | undefined): boolean {
  return !!sp && sp.port === 5810 && sp.reason === 'fallback-busy' && sp.config?.nextFtc !== 'keep';
}
const LISTS_IT = 'Lists it.';
const NO_PORTS = 'None';

export const COEXIST_TOOLS: readonly CoexistTool[] = [
  {
    key: 'ftcDashboard',
    ids: ['ftcDashboard', 'ftcDashboardLimelight'],
    name: 'FTC Dashboard',
    parts: { ftcDashboard: null, ftcDashboardLimelight: 'Limelight proxy' },
    ports: (ids) =>
      ids.includes('ftcDashboardLimelight')
        ? '8000, plus its page at :8080/dash. Its Limelight proxy uses 5800, 5801, 5805, and 5807.'
        : '8000, plus its page at :8080/dash.',
    kinetic: (ids) =>
      ids.includes('ftcDashboardLimelight')
        ? 'Keeps its own Limelight forwarders. Whichever tool starts first serves the Limelight UI; the other one logs a warning and keeps running.'
        : 'Runs next to it with no setup. They share no ports.',
    advice: (ids) =>
      ids.includes('ftcDashboardLimelight')
        ? 'Use one Limelight UI address. Turn FTC Dashboard off before an event.'
        : 'Turn FTC Dashboard off before an event.',
  },
  {
    key: 'panels',
    ids: ['panels', 'panelsLimelight'],
    name: 'Panels',
    parts: { panels: null, panelsLimelight: 'LimelightProxy plugin' },
    ports: (ids) =>
      ids.includes('panelsLimelight') ? '8001 and 8002. Its LimelightProxy plugin uses 5800, 5801, 5805, and 5807.' : '8001 and 8002.',
    kinetic: (ids) =>
      ids.includes('panelsLimelight')
        ? 'Leaves 5800 and 5801 to Panels while the LimelightProxy plugin is enabled.'
        : 'Runs next to it with no setup. They share no ports.',
    advice: () => 'Turn Panels off before an event.',
  },
  {
    key: 'nextFtc',
    ids: ['nextFtc', 'nextFtcCore', 'nextControl', 'nextFtcV2OpMode'],
    name: 'NextFTC',
    parts: { nextFtc: 'telemetry server', nextFtcCore: 'commands', nextControl: 'NextControl', nextFtcV2OpMode: 'OpMode base class' },
    // Only NextFTC v2's telemetry server (FtcTelemetry) uses a port; its commands and NextControl use none.
    ports: (ids) => (ids.includes('nextFtc') ? '5810' : NO_PORTS),
    kinetic: (ids, { serverPort }) => {
      if (!ids.includes('nextFtc')) return LISTS_IT;
      // The robot moves to its fallback port (5812 by default) unless its settings keep 5810 (nextFtc 'keep') or that
      // port was in use when the robot app started.
      if (keeps5810(serverPort)) return "Stays on 5810, as the robot's server settings say, so NextFTC's telemetry server cannot start there.";
      if (stuckOn5810(serverPort)) {
        const fb = serverPort?.config?.fallbackPort;
        return `Is on 5810, because ${typeof fb === 'number' ? fb : 'its other port'} was in use when the robot app started, so NextFTC's telemetry server cannot start there.`;
      }
      const port = serverPort && typeof serverPort.port === 'number' && serverPort.port !== 5810 ? serverPort.port : null;
      if (port != null && serverPort?.reason !== 'fallback-nextftc') return `Uses ${port}, so NextFTC's telemetry server gets 5810.`;
      return `Starts on ${port ?? 5812} instead, so NextFTC's telemetry server gets 5810.`;
    },
    advice: (ids, { serverPort }) => {
      if (!ids.includes('nextFtc')) return NOTHING;
      if (keeps5810(serverPort)) return 'Nothing, or let NextFTC have 5810 in Settings > Network > Robot server port.';
      if (stuckOn5810(serverPort)) return "Nothing, or free that port and restart the robot app if you need NextFTC's telemetry server.";
      return NOTHING;
    },
  },
  {
    key: 'ivy',
    ids: ['ivy'],
    name: 'Ivy (Pedro Pathing commands)',
    parts: { ivy: null },
    ports: () => NO_PORTS,
    kinetic: () => LISTS_IT,
    advice: () => NOTHING,
  },
  {
    key: 'ftclib',
    ids: ['ftclib'],
    name: 'FTCLib',
    parts: { ftclib: null },
    ports: () => NO_PORTS,
    kinetic: () => 'Reads its motors with Kinetic.motor and drives them in Kinetic autos.',
    advice: () => NOTHING,
  },
  {
    key: 'solverslib',
    ids: ['solverslib'],
    name: 'SolversLib',
    parts: { solverslib: null },
    ports: () => NO_PORTS,
    kinetic: () => 'Reads its motors with Kinetic.motor and drives them in Kinetic autos.',
    advice: () => NOTHING,
  },
  {
    key: 'pedroAutoTune',
    ids: ['pedroAutoTune'],
    name: 'Pedro Pathing AutoTune',
    parts: { pedroAutoTune: null },
    ports: () => '10158 and 12649, while the Robot Controller app runs.',
    kinetic: () => 'Lists it. The Pedro Pathing tuner card opens its page.',
    advice: () => NOTHING,
  },
];

/** "a", "a and b", or "a, b, and c" (the Oxford comma). */
export function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  if (words.length === 2) return `${words[0]} and ${words[1]}`;
  return `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
}

/** "8000 and 8001" from a port list, or '' for none. */
function portList(ports: unknown): string {
  if (!Array.isArray(ports)) return '';
  const ok = ports.filter((p): p is number => typeof p === 'number' && Number.isInteger(p) && p > 0 && p <= 65535);
  return joinWords([...new Set(ok)].map(String));
}

/** A robot note as a sentence: the part's name first, a capital letter, and a full stop. */
function noteSentence(label: string | null, note: string): string {
  const t = note.trim().replace(/[.\s]+$/, '');
  const body = label ? `${label}: ${t}` : t;
  return `${body.charAt(0).toUpperCase()}${body.slice(1)}.`;
}

/** The entries the robot sent that are well formed (an id that is a non-empty string), first of each id only. */
function cleanEntries(entries: readonly CoexistEntry[] | null | undefined): CoexistEntry[] {
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  const out: CoexistEntry[] = [];
  for (const e of entries) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string') continue;
    const id = e.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ ...e, id });
  }
  return out;
}

/**
 * The table rows for hello.coexist: the known tools in the order of COEXIST_TOOLS (only those with a detected id),
 * then one generic row per unknown id in the robot's order.  Each row carries the robot's notes for its ids.
 */
export function rowsFor(entries: readonly CoexistEntry[] | null | undefined, ctx: CoexistContext = {}): CoexistRow[] {
  const list = cleanEntries(entries);
  const rows: CoexistRow[] = [];
  const known = new Set<string>();
  for (const tool of COEXIST_TOOLS) {
    const mine = list.filter((e) => tool.ids.includes(e.id));
    for (const id of tool.ids) known.add(id);
    if (!mine.length) continue;
    const ids = mine.map((e) => e.id);
    const found = mine
      .map((e) => {
        const label = tool.parts[e.id] ?? null;
        const version = typeof e.version === 'string' && e.version.trim() ? e.version.trim() : '';
        if (label) return version ? `${label} ${version}` : label;
        return version ? `version ${version}` : '';
      })
      .filter(Boolean);
    const notes = mine.filter((e) => typeof e.note === 'string' && e.note.trim()).map((e) => noteSentence(tool.parts[e.id] ?? null, e.note as string));
    rows.push({
      key: tool.key,
      name: tool.name,
      ids,
      found: joinWords(found),
      ports: tool.ports(ids, ctx),
      kinetic: tool.kinetic(ids, ctx),
      advice: tool.advice(ids, ctx),
      notes,
      unknown: false,
    });
  }
  for (const e of list) {
    if (known.has(e.id)) continue;
    const version = typeof e.version === 'string' && e.version.trim() ? `version ${e.version.trim()}` : '';
    rows.push({
      key: `other:${e.id}`,
      name: e.id,
      ids: [e.id],
      found: version,
      ports: portList(e.ports) || 'Not reported',
      kinetic: 'Lists it. This version of the Kinetic app has no details about this tool yet.',
      advice: 'Nothing. Update the Kinetic app for details.',
      notes: typeof e.note === 'string' && e.note.trim() ? [noteSentence(null, e.note)] : [],
      unknown: true,
    });
  }
  return rows;
}

/** The first robot library version that reports hello.coexist (an absent report from it or newer is not "older"). */
export const COEXIST_SINCE = '1.5.0';

/**
 * What the card shows: no report from an older robot library (or one that gives no version), no report from a current
 * one (its code was not checked: a simulator without --coexist, or a robot that found nothing to say), nothing found,
 * or rows.
 */
export type CoexistState =
  | { kind: 'unreported' }
  | { kind: 'unchecked'; sim: boolean }
  | { kind: 'none' }
  | { kind: 'rows'; rows: CoexistRow[] };

/** hello.coexist absent (older or current library, by hello.server), empty, or the rows. */
export function coexistState(coexist: readonly CoexistEntry[] | null | undefined, ctx: CoexistContext = {}): CoexistState {
  if (!Array.isArray(coexist)) {
    const v = extractVersion(ctx.server);
    return v && compareVersions(v, COEXIST_SINCE) >= 0 ? { kind: 'unchecked', sim: !!ctx.sim } : { kind: 'unreported' };
  }
  const rows = rowsFor(coexist, ctx);
  return rows.length ? { kind: 'rows', rows } : { kind: 'none' };
}
