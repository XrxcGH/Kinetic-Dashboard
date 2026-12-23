// "What's missing?" (DEFAULT-TABS-SPEC §2.5): one entry per discovery point of the current layout, across all tabs,
// and whether the robot sends it.  Discovery points are every role bind of every card (deduplicated by bind and role,
// so the Battery on four tabs counts once; statusLevel only colors a glyph and is not counted) plus the cards that
// list what the robot sends (Robot inputs, Mechanisms, Tunables, Camera, Auto choices, Drive, and Field), plus every
// topic a card names itself, unless a bind of any card already finds that topic.  The Robot status card shows the
// summary ("Dashboard data: 9 of 13 found") and the help dialog lists the missing entries.
//
// Pure (no React, no store, no DOM), so tests/slotCoverage.test.mjs runs it in node: keep the runtime imports
// relative, with the .ts suffix.  The React side (useCoverage) is in SlotHelpDialog.tsx.
//
// STABLE INTERFACE (other lanes build on it): CoverageEntry, CoverageRobot, CoverageLayout, CoverageCounters,
// coverageOf(), and summarizeCoverage().  Add fields; do not rename or remove them.
import { ROLE_FALLBACK_NAMES, roleMetaOf, type TopicInfo, type TunableField } from '../../shared/protocol.ts';
import { mechanismGroups } from '../robot/roles.ts';
import { mainPoseTopic } from '../robot/poseRank.ts';
import { configTopics, effectiveConfig, readKey, readRoles, isEmptyValue, type BindId, type RoleBind } from './roleBind.ts';
import { SLOT_HELP, type HelpId } from './slotHelp.ts';

/** true, false, or 'checking' while the robot's full topic list has not arrived yet. */
export type CoverageFound = boolean | 'checking';

export interface CoverageEntry {
  /**
   * Deduplication key: the help id, plus ':' and the role when a bind names one ('mechanism:measured'), or 'topic:' and
   * the name for a topic the card names itself.
   */
  key: string;
  /** The slotHelp.ts entry with the words and the snippet (helpFor(help)). */
  help: HelpId;
  /** The BIND_CATALOG entry, for a role-bound key (absent for a card that lists what the robot sends). */
  bind?: BindId;
  /** The bind's role, when it names one. */
  role?: string;
  /** The topic, for a card that names it itself (help 'pinnedTopic'). */
  topic?: string;
  /** Where the first card that needs it is (for "Go to card"). */
  tabId: string;
  tabName: string;
  cardId: string;
  cardTitle: string;
  /** The card's default-tab slot (config.slot), when it has one. */
  slot?: string;
  found: CoverageFound;
}

/** The parts of the robot store coverage reads (useRobot.getState() fits). */
export interface CoverageRobot {
  topics: Record<string, TopicInfo>;
  tunableById?: Record<string, TunableField>;
  hello?: { cameras?: readonly unknown[] } | null;
  /** The robot's full topic list arrived (until then every entry is 'checking'). */
  topicsListed: boolean;
  /** A replay has its whole topic list from the start. */
  source?: 'live' | 'replay';
}

/** The parts of a widget instance coverage reads. */
export interface CoverageWidget {
  id: string;
  type: string;
  title?: string;
  config?: Record<string, unknown>;
  children?: CoverageWidget[];
}

/** The parts of a layout coverage reads (the store's DashboardLayout fits). */
export interface CoverageLayout {
  tabs: readonly { id: string; name: string; widgets: readonly CoverageWidget[] }[];
}

/** Exact counts the app can give where this pure module only approximates (the Robot inputs card's own rows). */
export interface CoverageCounters {
  /** How many rows (buttons, toggles, numbers, tunable sliders) a Robot inputs card with this config shows. */
  inputRows?(config: Record<string, unknown>, robot: CoverageRobot): number;
}

export interface CoverageSummary {
  /** Entries found. */
  found: number;
  /** All entries. */
  total: number;
  /** true while any entry is 'checking'. */
  checking: boolean;
  /** Entries not found (empty while checking). */
  missing: CoverageEntry[];
  /** Distinct cards (by card id) that the missing entries point at: the Robot status card's "{n} cards are waiting". */
  missingCards: number;
  /**
   * How many of the missing entries may still come: all of them until an OpMode has run on this connection (many topics
   * appear only then), else absent.
   */
  notSentYet?: number;
}

// ------------------------------------------------------------------------------------------------ cards without binds

const INPUT_KINDS = ['button', 'toggle', 'number'] as const;

/** The input kind of a topic (the same rule as inputKindOf in InputGroupWidget.tsx). */
function inputKindOf(t: TopicInfo | undefined): string | null {
  if (!t) return null;
  if (t.kind === 'button' || t.kind === 'toggle' || t.kind === 'number') return t.kind;
  if (t.kind && t.kind !== 'value') return null;
  if (t.writable && t.type === 'boolean') return 'toggle';
  if (t.writable && t.type === 'double') return 'number';
  return null;
}

/** Rows of a Robot inputs card, approximately: published input topics of its kinds (or its list), plus setpoint tunables. */
function approxInputRows(config: Record<string, unknown>, robot: CoverageRobot): number {
  const topics = robot.topics ?? {};
  const items = Array.isArray(config.items) ? (config.items as { topic?: unknown }[]) : [];
  if (items.length) return items.filter((it) => typeof it?.topic === 'string' && !!inputKindOf(topics[it.topic])).length;
  let n = 0;
  if (Array.isArray(config.topics) && config.topics.length) {
    n = (config.topics as unknown[]).filter((name) => typeof name === 'string' && !!inputKindOf(topics[name])).length;
  } else {
    const kinds = new Set<string>(Array.isArray(config.kinds) ? (config.kinds as string[]) : INPUT_KINDS);
    const group = typeof config.group === 'string' ? config.group.trim().toLowerCase() : '';
    for (const t of Object.values(topics)) {
      if (!t?.writable || !kinds.has(inputKindOf(t) ?? '')) continue;
      if (group) {
        const meta = typeof t.meta?.group === 'string' ? t.meta.group.toLowerCase() : '';
        const folder = t.name.includes('/') ? t.name.split('/')[0].toLowerCase() : '';
        if (meta !== group && folder !== group) continue;
      }
      n++;
    }
  }
  const roles = Array.isArray(config.tunableRoles) ? (config.tunableRoles as string[]) : [];
  if (roles.length) {
    for (const f of Object.values(robot.tunableById ?? {})) {
      if (f && !f.readOnly && f.declared === true && typeof f.role === 'string' && roles.includes(f.role) && Number.isFinite(f.min) && Number.isFinite(f.max)) n++;
    }
  }
  return n;
}

const SHORT_WHEELS: Readonly<Record<string, string>> = { fl: 'fl', lf: 'fl', fr: 'fr', rf: 'fr', bl: 'bl', lb: 'bl', br: 'br', rb: 'br' };

/** The wheel a motor name means ("frontLeft", "lf", "rear_right"), or l / r for one side only, else null. */
function wheelOfName(dev: string): string | null {
  const toks = dev
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  for (const t of toks) {
    const w = SHORT_WHEELS[t];
    if (w) return w;
  }
  const front = toks.includes('front');
  const back = toks.includes('back') || toks.includes('rear');
  const left = toks.includes('left');
  const right = toks.includes('right');
  if (left === right) return null;
  if (front === back) return left ? 'l' : 'r';
  return front ? (left ? 'fl' : 'fr') : left ? 'bl' : 'br';
}

/** Four wheels, or a two-sided drive (left and right). */
function isDrive(wheels: Set<string>): boolean {
  return ['fl', 'fr', 'bl', 'br'].every((w) => wheels.has(w)) || (wheels.has('l') && wheels.has('r'));
}

/** The Drive card finds its wheels: by role (wheelPower / wheelVelocity with meta.wheel, per group), then by motor names. */
export function driveFound(topics: Record<string, TopicInfo>): boolean {
  const byGroup = new Map<string, Set<string>>();
  const hw = new Set<string>();
  for (const name in topics) {
    const m = roleMetaOf(topics[name]);
    if ((m.role === 'wheelPower' || m.role === 'wheelVelocity') && typeof m.wheel === 'string') {
      const g = `${m.role}:${typeof m.group === 'string' ? m.group.toLowerCase() : ''}`;
      const set = byGroup.get(g) ?? new Set<string>();
      set.add(m.wheel);
      byGroup.set(g, set);
      continue;
    }
    const hit = /^HW\/(.+)\/(power|velocity)$/.exec(name);
    if (hit) {
      const w = wheelOfName(hit[1]);
      if (w) hw.add(w);
    }
  }
  for (const set of byGroup.values()) if (isDrive(set)) return true;
  return isDrive(hw);
}

/** A mechanism group (by role), or the older Shooter names. */
function mechanismsFound(topics: Record<string, TopicInfo>): boolean {
  if (mechanismGroups(topics).length) return true;
  return [...(ROLE_FALLBACK_NAMES.measured ?? []), ...(ROLE_FALLBACK_NAMES.setpoint ?? [])].some((n) => !!topics[n]);
}

/** The help id a Robot inputs card shows: its slot's, else buttons or sliders by its kinds. */
function inputHelp(config: Record<string, unknown>): HelpId {
  const slot = typeof config.slot === 'string' ? config.slot : '';
  const fromSlot = slot && Object.prototype.hasOwnProperty.call(SLOT_HELP, slot) ? SLOT_HELP[slot][0] : undefined;
  if (fromSlot) return fromSlot;
  const kinds = Array.isArray(config.kinds) ? (config.kinds as string[]) : [];
  return kinds.length && kinds.every((k) => k === 'number') ? 'setpoints' : 'robotButtons';
}

interface CardRule {
  help(config: Record<string, unknown>): HelpId;
  found(config: Record<string, unknown>, robot: CoverageRobot, counters: CoverageCounters): boolean;
}

/** Cards that list what the robot sends, by widget type (DEFAULT-TABS-SPEC §2.5 table). */
const CARD_RULES: Readonly<Record<string, CardRule>> = {
  'input-group': {
    help: inputHelp,
    found: (c, r, k) => (k.inputRows ?? approxInputRows)(c, r) > 0,
  },
  mechanisms: { help: () => 'mechanism', found: (_c, r) => mechanismsFound(r.topics ?? {}) },
  tunableList: { help: () => 'tunables', found: (_c, r) => Object.keys(r.tunableById ?? {}).length > 0 },
  camera: { help: () => 'camera', found: (_c, r) => (r.hello?.cameras?.length ?? 0) > 0 },
  chooserGroup: { help: () => 'autoChoices', found: (_c, r) => Object.values(r.topics ?? {}).some((t) => t?.kind === 'chooser') },
  mecanum: { help: () => 'drive', found: (_c, r) => driveFound(r.topics ?? {}) },
  field: { help: () => 'position', found: (_c, r) => !!mainPoseTopic(r.topics ?? {}) },
};

/** "Robot buttons" and "Commands" are the same thing from the robot (Kinetic.button), so they count once. */
function keyOfHelp(help: HelpId): string {
  return help === 'commands' ? 'robotButtons' : help;
}

// ------------------------------------------------------------------------------------------------ coverage

/** Whether a key the user chose (a hand-edited layout keeps its bind) points at something the robot sends. */
function chosenFound(value: unknown, robot: CoverageRobot): boolean {
  if (typeof value === 'string') return !!robot.topics?.[value];
  if (value && typeof value === 'object') {
    const b = value as { kind?: unknown; name?: unknown; id?: unknown };
    if (b.kind === 'tunable' && typeof b.id === 'string') return !!robot.tunableById?.[b.id];
    if (typeof b.name === 'string') return !!robot.topics?.[b.name];
  }
  return false;
}

/** The topic name a key's value holds (a plain name, or a topic binding), else ''. */
function topicNameOf(value: unknown): string {
  if (typeof value === 'string') return value;
  const b = value as { kind?: unknown; name?: unknown } | null | undefined;
  return b && typeof b === 'object' && b.kind !== 'tunable' && typeof b.name === 'string' ? b.name : '';
}

function bindKey(b: RoleBind): string {
  return b.role ? `${b.bind}:${b.role}` : b.bind;
}

/**
 * One entry per discovery point in the layout, across all tabs, in tab and card order (list layouts included),
 * deduplicated by key: the first card that needs it is the one "Go to card" opens.  An entry is found when any card
 * that needs it finds it.  Everything is 'checking' until the robot's full topic list arrived.
 */
export function coverageOf(layout: CoverageLayout, robot: CoverageRobot, counters: CoverageCounters = {}): CoverageEntry[] {
  const listed = robot.topicsListed || robot.source === 'replay';
  const src = { topics: robot.topics ?? {}, tunables: robot.tunableById ?? {} };
  const out: CoverageEntry[] = [];
  const byKey = new Map<string, CoverageEntry>();
  const add = (e: Omit<CoverageEntry, 'found'>, found: boolean) => {
    const prev = byKey.get(e.key);
    if (prev) {
      if (listed && found) prev.found = true;
      return;
    }
    const entry: CoverageEntry = { ...e, found: listed ? found : 'checking' };
    byKey.set(e.key, entry);
    out.push(entry);
  };

  // Every topic a bind of any card found (or was given): a card that names the same topic itself adds no second entry.
  const covered = new Set<string>();
  const cover = (w: CoverageWidget) => {
    const config = (w.config ?? {}) as Record<string, unknown>;
    const binds = readRoles(config);
    if (binds.length) {
      const eff = effectiveConfig(config, src);
      for (const b of binds) {
        const value = readKey(config, b.key);
        const name = topicNameOf(isEmptyValue(b.key, value) ? eff.resolved.get(b.key)?.value : value);
        if (name) covered.add(name);
      }
    }
    for (const c of w.children ?? []) cover(c);
  };
  for (const tab of layout.tabs ?? []) for (const w of tab.widgets ?? []) cover(w);

  const visit = (tab: CoverageLayout['tabs'][number], w: CoverageWidget) => {
    const config = (w.config ?? {}) as Record<string, unknown>;
    const pinned = configTopics(config);
    const slot = typeof config.slot === 'string' && config.slot ? config.slot : undefined;
    const where = { tabId: tab.id, tabName: tab.name, cardId: w.id, cardTitle: w.title || w.type, ...(slot ? { slot } : {}) };
    const binds = readRoles(config);
    if (binds.length) {
      const eff = effectiveConfig(config, src);
      for (const b of binds) {
        if (b.role === 'statusLevel') continue;
        const value = readKey(config, b.key);
        const found = isEmptyValue(b.key, value) ? !!eff.resolved.get(b.key) : chosenFound(value, robot);
        add({ key: bindKey(b), help: b.bind, bind: b.bind, ...(b.role ? { role: b.role } : {}), ...where }, found);
      }
    }
    const rule = CARD_RULES[w.type];
    // An input card with its own list of topics needs those, not "any robot button".
    if (rule && !(w.type === 'input-group' && pinned.length)) {
      const help = rule.help(config);
      add({ key: keyOfHelp(help), help, ...where }, rule.found(config, robot, counters));
    }
    for (const name of pinned) {
      if (!covered.has(name)) add({ key: `topic:${name}`, help: 'pinnedTopic', topic: name, ...where }, !!robot.topics?.[name]);
    }
    for (const c of w.children ?? []) visit(tab, c);
  };

  for (const tab of layout.tabs ?? []) for (const w of tab.widgets ?? []) visit(tab, w);
  return out;
}

/**
 * The numbers for "Dashboard data: 9 of 13 found" and the list behind "What's missing?".  `opModeSeen`: an OpMode has run
 * on this connection, so what is missing now is really missing.
 */
export function summarizeCoverage(entries: readonly CoverageEntry[], opModeSeen = true): CoverageSummary {
  const checking = entries.some((e) => e.found === 'checking');
  const found = entries.filter((e) => e.found === true).length;
  const missing = checking ? [] : entries.filter((e) => e.found === false);
  return { found, total: entries.length, checking, missing, missingCards: new Set(missing.map((e) => e.cardId)).size, ...(!opModeSeen && missing.length ? { notSentYet: missing.length } : {}) };
}
