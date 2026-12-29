// Season rules: which season pack is active, the one timing source
// for the app (`useSeasonTiming()` in components, `getSeasonTiming()` outside React), the team's pack params, and the
// packs themselves.
//
//   Shipped packs  bundled JSON (`@shared/seasons/*.season.json`), validated once at load, never written.
//   Imported packs `seasons.*` IPC (<userData>/seasons) in the desktop app; localStorage in a plain browser.
//   Choice         app setting `season.active`: a pack id, 'none', or unset (automatic: the shipped pack whose
//                  activeFrom..activeTo holds today, else the newest shipped pack).  A `season` key in the project's
//                  kinetic.project.json (a pack id or 'none') wins.  A pack with validation errors is never active.
//   Params         app setting `season.params.<packId>` ({paramId: number}), merged over the pack's defaults.
//
// With no pack ("None") every caller gets NO_SEASON_TIMING: AUTO 30 s, TELEOP 120 s, and "Endgame" at 20 s.
//
// Layer note (a deliberate exception, like appSettings -> robot/powerLimits): this lib
// module imports the pure `field/presets/index.ts` for `presetZoneIds`, so a pack's zone ids are checked against its
// field preset.  The pure helpers at the top take their inputs as arguments, so node tests can run them.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { SeasonError, SeasonPack, SeasonTiming, TimingCue } from '@shared/season';
import { AUTO_PROJECT_FILE } from '../../shared/protocol.ts';
import { NO_SEASON_TIMING, endgameCue, seasonTiming, validateSeason } from '../../shared/season.ts';
import biobuzz2026 from '@shared/seasons/ftc-2026-biobuzz.season.json';
import { fieldPreset, presetZoneIds, seasonFieldPreset } from '../field/presets/index.ts';
import { OWN_TAGS, TEAM_TAGS_KEY, isTagLayoutId, ownTagList, readTeamTags, tagLayout, withTeamTags, type TagLayout, type TagLayoutId } from '../field/tagLayouts.ts';
import { isElectron, native } from './ipc';
import { loadAppSettings, peekAppSetting, setAppSetting, useAppSetting, useFieldAppDefaults, useProjectDir, type FieldAppDefaults } from './appSettings';
import { readJSON, writeJSON } from './storage';

// ------------------------------------------------------------------------------------------------ keys and constants

/** App setting: the chosen pack id, 'none', or unset (automatic). */
export const SEASON_CHOICE_KEY = 'season.active';
/** The choice and the project value that mean "no season rules". */
export const SEASON_NONE = 'none';
/** App setting prefix of a pack's params: `season.params.<packId>`. */
export const SEASON_PARAMS_PREFIX = 'season.params.';
/** Imported packs in a plain browser: {packId: file text}. */
export const SEASON_LS_KEY = 'kinetic.seasons.user';
/** After this many days since `source.checkedOn`, the Season rules card reminds the user to check for Team Updates. */
export const SEASON_STALE_DAYS = 14;

export const seasonParamsKey = (packId: string) => `${SEASON_PARAMS_PREFIX}${packId}`;

// ------------------------------------------------------------------------------------------------ pure helpers

/** One pack Kinetic knows: shipped or imported, valid (pack set) or not (errors set). */
export interface SeasonEntry {
  /** The pack id, or the file name when the file has no usable id. */
  id: string;
  /**
   * Where an imported pack is stored: its seasons.* file name (desktop) or its localStorage key (browser).  It is the
   * pack id for packs Kinetic imported, but a file someone copied into the folder by hand can have another name.
   */
  file: string;
  origin: 'shipped' | 'imported';
  /** The validated pack, or null when it has errors (a pack with errors cannot be chosen). */
  pack: SeasonPack | null;
  errors: SeasonError[];
  warnings: SeasonError[];
  /** "BIOBUZZ 2026-27", or the id when the file has no name. */
  label: string;
  /** The file text, for Export pack. */
  text: string;
}

/** Today as YYYY-MM-DD in local time. */
export function todayIso(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole days from ISO date `from` to ISO date `to` (negative when `to` is earlier); NaN for a bad date. */
export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** "BIOBUZZ 2026-27" from a raw or validated pack (best effort for a pack with errors). */
export function packLabel(raw: unknown, fallback: string): string {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : '';
  const years = typeof o.years === 'string' && o.years.trim() ? o.years.trim() : '';
  return name ? (years ? `${name} ${years}` : name) : fallback;
}

/** Validates a pack (zone ids checked against its field preset) and wraps it as an entry. */
export function makeEntry(raw: unknown, text: string, origin: SeasonEntry['origin'], fallbackId: string): SeasonEntry {
  const v = validateSeason(raw, { zonesFor: presetZoneIds });
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const id = v.pack?.id ?? (typeof o.id === 'string' && o.id ? o.id : fallbackId);
  return { id, file: fallbackId, origin, pack: v.pack, errors: v.errors, warnings: v.warnings, label: packLabel(raw, id), text };
}

/** Parses and validates a pack file's text. Bad JSON is an error with a plain fix, never a throw. */
export function parseSeasonText(text: string, origin: SeasonEntry['origin'], fallbackId: string): SeasonEntry {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return {
      id: fallbackId,
      file: fallbackId,
      origin,
      pack: null,
      errors: [{ path: '', message: `The file is not valid JSON (${why}).`, fix: 'Open it in a text editor and fix the JSON, or export the pack again.' }],
      warnings: [],
      label: fallbackId,
      text,
    };
  }
  return makeEntry(raw, text, origin, fallbackId);
}

/** true when the pack names its dates and they hold `today`. */
function coversDate(p: SeasonPack, today: string): boolean {
  return !!(p.activeFrom || p.activeTo) && (!p.activeFrom || p.activeFrom <= today) && (!p.activeTo || today <= p.activeTo);
}

/**
 * The automatic pack: the shipped pack whose activeFrom..activeTo holds today (the latest start wins when several
 * do), else the newest shipped pack (latest activeFrom, then latest years).  Null when no shipped pack is valid.
 */
export function defaultPackId(shipped: readonly SeasonEntry[], today: string): string | null {
  const packs = shipped.map((e) => e.pack).filter((p): p is SeasonPack => !!p);
  if (!packs.length) return null;
  const newestFirst = [...packs].sort((a, b) => (b.activeFrom ?? '').localeCompare(a.activeFrom ?? '') || b.years.localeCompare(a.years));
  const current = newestFirst.find((p) => coversDate(p, today));
  return (current ?? newestFirst[0]).id;
}

/** What the project's kinetic.project.json says (desktop app, with a project folder). */
export interface ProjectSeason {
  dir: string;
  /** The `season` key: a pack id, 'none', or null when absent. */
  season: string | null;
  /** The project's `fieldPreset`, or null. */
  fieldPreset: string | null;
}

/** The `season` and `fieldPreset` keys of kinetic.project.json text (null for anything else). */
export function readProjectSeason(text: string | null, dir: string): ProjectSeason {
  let o: Record<string, unknown> = {};
  try {
    const v = text ? JSON.parse(text) : null;
    if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>;
  } catch {
    /* a broken project file names no season */
  }
  const s = (k: string) => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim() : null);
  return { dir, season: s('season'), fieldPreset: s('fieldPreset') };
}

export interface ActiveSeason {
  /** The active pack, or null for "None". */
  pack: SeasonPack | null;
  /** How it was chosen. */
  source: 'project' | 'choice' | 'automatic' | 'none';
  /** The project's `season` value, when the project names one. */
  projectSeason: string | null;
  /** The project names a pack that is not installed or has errors, so the app's own choice is used. */
  projectMissing: boolean;
  /** The app setting names a pack that is gone or has errors, so the automatic pack is used. */
  choiceMissing: boolean;
}

export interface PickInput {
  shipped: readonly SeasonEntry[];
  imported: readonly SeasonEntry[];
  /** The app setting value (anything; only a string counts). */
  choice: unknown;
  project: ProjectSeason | null;
  today: string;
}

/** A valid pack by id: shipped packs first (an imported file can never shadow a shipped pack). */
export function findPack(id: string, shipped: readonly SeasonEntry[], imported: readonly SeasonEntry[]): SeasonPack | null {
  return shipped.find((e) => e.pack?.id === id)?.pack ?? imported.find((e) => e.pack?.id === id)?.pack ?? null;
}

/** The active season from the project, the app's choice, and the automatic default, in that order. */
export function pickActiveSeason({ shipped, imported, choice, project, today }: PickInput): ActiveSeason {
  const projectSeason = project?.season ?? null;
  let projectMissing = false;
  if (projectSeason) {
    if (projectSeason === SEASON_NONE) return { pack: null, source: 'project', projectSeason, projectMissing, choiceMissing: false };
    const p = findPack(projectSeason, shipped, imported);
    if (p) return { pack: p, source: 'project', projectSeason, projectMissing, choiceMissing: false };
    projectMissing = true;
  }
  const c = typeof choice === 'string' && choice ? choice : null;
  if (c === SEASON_NONE) return { pack: null, source: 'none', projectSeason, projectMissing, choiceMissing: false };
  if (c) {
    const p = findPack(c, shipped, imported);
    if (p) return { pack: p, source: 'choice', projectSeason, projectMissing, choiceMissing: false };
  }
  const id = defaultPackId(shipped, today);
  const pack = id ? findPack(id, shipped, imported) : null;
  return { pack, source: pack ? 'automatic' : 'none', projectSeason, projectMissing, choiceMissing: !!c };
}

/** What to say while the automatic pack is not for today's date (no shipped pack is); null otherwise. */
export function seasonGapText({ pack, source }: Pick<ActiveSeason, 'pack' | 'source'>, today: string): string | null {
  if (source !== 'automatic' || !pack || coversDate(pack, today)) return null;
  return `No season rules cover today's date, so Kinetic uses ${pack.name} ${pack.years}. Update Kinetic, or import a pack and choose it.`;
}

/** The params a pack's estimates use: stored team values over the pack's defaults (null = not set). */
export function mergeSeasonParams(pack: SeasonPack | null, stored: unknown): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  if (!pack) return out;
  const s = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  for (const p of pack.params) {
    const v = s[p.id];
    out[p.id] = typeof v === 'number' && Number.isFinite(v) ? v : p.default;
  }
  return out;
}

/** True when the pack's rules were checked more than SEASON_STALE_DAYS ago. */
export function isSeasonStale(pack: SeasonPack, today: string): boolean {
  const d = daysBetween(pack.source.checkedOn, today);
  return Number.isFinite(d) && d > SEASON_STALE_DAYS;
}

/** The staleness hint of the Season rules card. */
export function staleHint(pack: SeasonPack): string {
  const tu = pack.source.teamUpdatesThrough ?? pack.source.version;
  return `Team Updates come out weekly. Check the manual for changes since ${tu}.`;
}

/** The official FTC Score Calculator for the pack's season (event portal season id), or null. */
export function scoreCalculatorUrl(pack: SeasonPack): string | null {
  const id = pack.seasonIds?.eventPortal;
  if (pack.program.toUpperCase() !== 'FTC' || id === undefined || !/^\d{4}$/.test(String(id))) return null;
  return `https://event-portal.firstinspires.org/ftc/${id}/scoreCalculator`;
}

/** "30 s" for timing labels (whole seconds stay whole; fractions keep one decimal). */
export function secondsLabel(s: number): string {
  return `${Number.isInteger(s) ? s : s.toFixed(1)} s`;
}

/** "30 seconds" (and "1 second") for sentences. */
export function secondsWords(s: number): string {
  const n = Number.isInteger(s) ? String(s) : s.toFixed(1);
  return `${n} ${s === 1 ? 'second' : 'seconds'}`;
}

/** The Match timer's endgame threshold (s left in TELEOP) and label from the timing; null when there is none. */
export function matchTimerEndgame(timing: SeasonTiming): { seconds: number; label: string } | null {
  const cue: TimingCue | null = endgameCue(timing);
  if (!cue || cue.kind !== 'teleop') return null;
  // remainingS counts down inside the cue's period; for a TELEOP cue that is the time left in TELEOP.
  return { seconds: cue.remainingS, label: cue.label };
}

// ------------------------------------------------------------------------------------------------ store

const SHIPPED: SeasonEntry[] = [biobuzz2026 as unknown].map((raw) => makeEntry(raw, `${JSON.stringify(raw, null, 2)}\n`, 'shipped', 'shipped'));

interface SeasonStoreState {
  shipped: SeasonEntry[];
  /** Imported packs (newest first). */
  imported: SeasonEntry[];
  importedLoaded: boolean;
  /** kinetic.project.json of the project folder (null in a browser, without a folder, or before it is read). */
  project: ProjectSeason | null;
}

/** The season packs (zustand). Use `useActiveSeason()` for the active one. */
export const useSeason = create<SeasonStoreState>(() => ({ shipped: SHIPPED, imported: [], importedLoaded: false, project: null }));

let importedLoading: Promise<void> | null = null;

function readBrowserPacks(): Record<string, string> {
  const v = readJSON<unknown>(SEASON_LS_KEY, {});
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) if (typeof t === 'string') out[k] = t;
  return out;
}

/** Loads the imported packs (once; `force` reads them again). Read errors leave the list empty, never throw. */
export function loadImportedSeasons(force = false): Promise<void> {
  if (importedLoading && !force) return importedLoading;
  importedLoading = (async () => {
    const out: SeasonEntry[] = [];
    if (isElectron) {
      try {
        for (const f of await native.seasons.list()) {
          try {
            out.push(parseSeasonText(await native.seasons.read(f.name), 'imported', f.name));
          } catch {
            /* a file that vanished between list and read */
          }
        }
      } catch {
        /* no seasons folder, or an older main process */
      }
    } else {
      for (const [name, text] of Object.entries(readBrowserPacks())) out.push(parseSeasonText(text, 'imported', name));
    }
    useSeason.setState({ imported: out, importedLoaded: true });
  })();
  return importedLoading;
}

let projectToken = 0;
/** The folder whose kinetic.project.json is being read (many components mount useActiveSeason at once). */
let projectPending: string | null = null;

/** Reads the project's `season` key (desktop app). Same folder again is a no-op unless `force`. */
export async function refreshProjectSeason(dir: string, force = false): Promise<void> {
  const cur = useSeason.getState().project;
  if (!isElectron || !dir) {
    if (cur) useSeason.setState({ project: null });
    return;
  }
  if (!force && (cur?.dir === dir || projectPending === dir)) return;
  const token = ++projectToken;
  projectPending = dir;
  let text: string | null = null;
  try {
    const root = await native.autos.projectRoot(dir);
    if (root.exists) text = await native.autos.read(root.root, AUTO_PROJECT_FILE);
  } catch {
    text = null; // no project file: the project names no season
  }
  if (token !== projectToken) return;
  projectPending = null;
  useSeason.setState({ project: readProjectSeason(text, dir) });
}

function currentProject(dir: string): ProjectSeason | null {
  const p = useSeason.getState().project;
  return p && p.dir === dir ? p : null;
}

/** The active season now (outside React; before the settings and packs load: the automatic pack). */
export function activeSeason(): ActiveSeason {
  const s = useSeason.getState();
  const dir = peekAppSetting<string>('projectDir') ?? '';
  return pickActiveSeason({ shipped: s.shipped, imported: s.imported, choice: peekAppSetting(SEASON_CHOICE_KEY), project: currentProject(typeof dir === 'string' ? dir : ''), today: todayIso() });
}

/** The active season's timing now (outside React). */
export function getSeasonTiming(): SeasonTiming {
  return seasonTiming(activeSeason().pack);
}

/** React hook: the active season (loads the imported packs and the project's `season` key on first use). */
export function useActiveSeason(): ActiveSeason {
  const [choice] = useAppSetting<unknown>(SEASON_CHOICE_KEY, undefined);
  const [dir] = useProjectDir();
  const shipped = useSeason((s) => s.shipped);
  const imported = useSeason((s) => s.imported);
  const project = useSeason((s) => s.project);
  useEffect(() => {
    void loadImportedSeasons();
  }, []);
  useEffect(() => {
    void refreshProjectSeason(dir);
  }, [dir]);
  const today = todayIso();
  return useMemo(
    () => pickActiveSeason({ shipped, imported, choice, project: project && project.dir === dir ? project : null, today }),
    [shipped, imported, choice, project, dir, today],
  );
}

/**
 * The AprilTag layout of a season: the pack's own, else its field's (no pack: the current field's).  `drawing` names
 * the field drawing in use instead of the pack's.  Undefined when Kinetic has none for it.
 */
export function seasonTagLayoutId(pack: SeasonPack | null, drawing = seasonFieldPreset(pack)): TagLayoutId | undefined {
  if (isTagLayoutId(pack?.tagLayout)) return pack.tagLayout;
  const id = fieldPreset(drawing)?.tagLayout;
  return isTagLayoutId(id) ? id : undefined;
}

/** The season's own list of measured tags, used while Kinetic has no layout for it. */
export const seasonOwnTagList = (pack: SeasonPack | null): string => ownTagList(pack?.id ?? SEASON_NONE);

/** The list a season's measured tags are saved in: its layout's, or one of its own when Kinetic has no layout for it. */
export function seasonTagList(pack: SeasonPack | null): string {
  return seasonTagLayoutId(pack) ?? seasonOwnTagList(pack);
}

/** The tags of one list (a layout's id, or a season's own list), with the ones the team measured.  Read anew each time. */
export function savedTags(listId: string | undefined): TagLayout {
  return withTeamTags(tagLayout(listId) ?? OWN_TAGS, readTeamTags(readJSON<unknown>(TEAM_TAGS_KEY, null), listId ?? ''));
}

/**
 * The tags of a season on the field drawing in use: the layout's, if it has one, and always the ones the team measured.
 * Every reader of measured tags uses it.  It reads the saved tags anew each time.
 */
export function seasonTags(pack: SeasonPack | null, drawing?: string): TagLayout {
  const id = seasonTagLayoutId(pack, drawing);
  return withTeamTags(tagLayout(id) ?? OWN_TAGS, readTeamTags(readJSON<unknown>(TEAM_TAGS_KEY, null), seasonTagList(pack), id));
}

/** seasonTags, or undefined when the season has no layout and the team measured no tag. */
export function seasonTagsIfAny(pack: SeasonPack | null): TagLayout | undefined {
  const l = seasonTags(pack);
  return l.id === OWN_TAGS.id && !l.tags.length ? undefined : l;
}

/**
 * React hook: the app's field defaults with the drawing filled in: the team's choice, else the active season's.  Every
 * 2D and 3D field reads it, so they show the same field.
 */
export function useFieldDefaults(): FieldAppDefaults & { preset: string } {
  const [app] = useFieldAppDefaults();
  const { pack } = useActiveSeason();
  return useMemo(() => ({ ...app, preset: app.preset ?? seasonFieldPreset(pack) }), [app, pack]);
}

/** React hook: the one timing source. "None" gives NO_SEASON_TIMING. */
export function useSeasonTiming(): SeasonTiming {
  return seasonTiming(useActiveSeason().pack);
}

/** Sets the app's choice: a pack id, SEASON_NONE, or null for automatic. */
export function setSeasonChoice(id: string | null): Promise<void> {
  return setAppSetting(SEASON_CHOICE_KEY, id ?? undefined);
}

/** The stored params of a pack merged over its defaults (outside React). */
export function getSeasonParams(pack: SeasonPack | null): Record<string, number | null> {
  return pack ? mergeSeasonParams(pack, peekAppSetting(seasonParamsKey(pack.id))) : {};
}

/** React hook: a pack's params (stored over defaults) and a setter (null or undefined goes back to the default). */
export function useSeasonParams(pack: SeasonPack | null): [Record<string, number | null>, (id: string, value: number | null | undefined) => void] {
  const [stored] = useAppSetting<unknown>(pack ? seasonParamsKey(pack.id) : `${SEASON_PARAMS_PREFIX}-`, undefined);
  const values = useMemo(() => mergeSeasonParams(pack, stored), [pack, stored]);
  const set = (id: string, value: number | null | undefined) => {
    if (!pack) return;
    const key = seasonParamsKey(pack.id);
    const cur = peekAppSetting<unknown>(key);
    const next: Record<string, number> = {};
    if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
      for (const [k, v] of Object.entries(cur as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) next[k] = v;
    }
    if (typeof value === 'number' && Number.isFinite(value)) next[id] = value;
    else delete next[id];
    void setAppSetting(key, Object.keys(next).length ? next : undefined);
  };
  return [values, set];
}

// ------------------------------------------------------------------------------------------------ import, export, remove

export interface SeasonImportCheck {
  /** The parsed entry (its pack is null when there are errors). */
  entry: SeasonEntry;
  /** 'shipped': a pack shipped with Kinetic already has this id (refused); 'imported': it replaces an imported pack. */
  conflict: 'shipped' | 'imported' | null;
}

/** Checks a file before Import pack: JSON, the validator (with paths and fixes), and id conflicts. */
export function checkSeasonImport(text: string, fileName = 'pack'): SeasonImportCheck {
  const entry = parseSeasonText(text, 'imported', fileName);
  const s = useSeason.getState();
  if (!entry.pack) return { entry, conflict: null };
  if (s.shipped.some((e) => e.id === entry.pack!.id)) {
    entry.errors = [
      {
        path: 'id',
        message: `Kinetic already ships a pack with the id "${entry.pack.id}".`,
        fix: 'Give your copy its own id, for example by adding "-copy" to the end, then import it again.',
      },
    ];
    entry.pack = null;
    return { entry, conflict: 'shipped' };
  }
  return { entry, conflict: s.imported.some((e) => e.id === entry.pack!.id) ? 'imported' : null };
}

/** Saves a checked, valid pack as an imported pack (file name = pack id) and reloads the list. */
export async function saveImportedSeason(entry: SeasonEntry): Promise<void> {
  if (!entry.pack) throw new Error('A pack with errors cannot be imported.');
  if (isElectron) {
    await native.seasons.write(entry.pack.id, entry.text);
  } else {
    const packs = readBrowserPacks();
    packs[entry.pack.id] = entry.text;
    writeJSON(SEASON_LS_KEY, packs);
  }
  await loadImportedSeasons(true);
}

/** Removes an imported pack, valid or not (desktop: to the OS trash). A choice that named it goes back to automatic. */
export async function removeImportedSeason(entry: Pick<SeasonEntry, 'id' | 'file'>): Promise<void> {
  if (isElectron) {
    await native.seasons.delete(entry.file);
  } else {
    const packs = readBrowserPacks();
    delete packs[entry.file];
    writeJSON(SEASON_LS_KEY, packs);
  }
  await loadAppSettings();
  if (peekAppSetting(SEASON_CHOICE_KEY) === entry.id) await setSeasonChoice(null);
  await loadImportedSeasons(true);
}

/** The text Export pack saves (the file as imported, or the shipped JSON). */
export function seasonExportText(entry: SeasonEntry): string {
  return entry.text;
}

export { NO_SEASON_TIMING };
