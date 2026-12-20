/**
 * Program, units, and platform tags in persisted files (FRC-SPEC §2.4; item 12 plan P19).
 *
 * A file Kinetic saves can say which program it is for (`program`: "ftc" or "frc"), the unit of its lengths (`units`:
 * "in" or "m"), and, for a file about one robot controller, the platform (`platform`: "ftc-rc", "roborio", or
 * "systemcore"). A missing tag reads as FTC, inches, and the FTC Robot Controller, so every file saved before 2.0 still
 * opens as it did.
 *
 * Writers stamp a tag only when it differs from those defaults (`stampFileTag`), so FTC files stay byte for byte what
 * 1.x writes, and a 1.x reader ignores the extra keys. Readers keep the tag (`pickFileTag`) so a save writes it back,
 * and `fileTagMismatch` gives the sentence for a file saved for the other program.
 *
 * Where the tag lives, per file type (`FILE_TAG_KINDS`):
 *   - JSON files: top-level `program`, `units`, and `platform` keys.
 *   - Markdown files: one `<!-- kinetic-file: program=frc units=m -->` line at the top (`stampMarkdownTag`), invisible
 *     in Markdown viewers like Test Day's `kinetic-check` lines.
 *   - Recordings (one JSON object per line): a `{"lt": <time>, "tag": {...}}` line, a line kind 1.x skips.
 *   - `robot.glb`: binary, so its tag is the `robot3d.json` sidecar's; the folder follows the platform
 *     (`robotModelDir`).
 *
 * Pure and node-importable: only pure `@shared` imports, no DOM.
 */
import type { LengthUnit } from './frame.ts';
import { FTC_RC_PLATFORM_ID } from './platform/ftc-rc.ts';
import { FTC_FIELD_UNITS, FTC_PROGRAM_ID } from './program/ftc.ts';

/** A file's tag. `program` and `platform` are ids (`ProgramId` and `PlatformId` in FRC-SPEC §3.1). */
export interface FileTag {
  program: string;
  units: LengthUnit;
  /** Only in files about one robot controller (layouts on the robot, the robot model, autos). */
  platform?: string;
}

/** The keys a tag adds to a JSON file, in the order they are written. */
export const FILE_TAG_KEYS = ['program', 'units', 'platform'] as const;

/** What a file without a tag is: FTC, inches, and the FTC Robot Controller. */
export const FILE_TAG_DEFAULTS: Readonly<Required<FileTag>> = Object.freeze({
  program: FTC_PROGRAM_ID,
  units: FTC_FIELD_UNITS,
  platform: FTC_RC_PLATFORM_ID,
});

/** Every file type that carries a tag (FRC-SPEC §2.4), where the tag lives, and whether it names a platform. */
export interface FileTagKind {
  id: string;
  /** The file, in words. */
  label: string;
  carrier: 'json' | 'markdown' | 'jsonLines' | 'sidecar';
  /** True when the file is about one robot controller, so its tag names the platform. */
  robotSpecific: boolean;
}

export const FILE_TAG_KINDS: readonly FileTagKind[] = Object.freeze([
  { id: 'layout', label: 'dashboard layout', carrier: 'json', robotSpecific: true },
  { id: 'project', label: 'project file (kinetic.project.json)', carrier: 'json', robotSpecific: true },
  { id: 'path', label: 'path (.kpath)', carrier: 'json', robotSpecific: true },
  { id: 'auto', label: 'auto (.kauto)', carrier: 'json', robotSpecific: true },
  { id: 'controls', label: 'controls file (controls.json)', carrier: 'json', robotSpecific: false },
  { id: 'recording', label: 'recording', carrier: 'jsonLines', robotSpecific: true },
  { id: 'practice', label: 'practice match log', carrier: 'json', robotSpecific: false },
  { id: 'robot3d', label: 'robot model (robot3d.json and robot.glb)', carrier: 'sidecar', robotSpecific: true },
  { id: 'views3d', label: 'saved 3D views', carrier: 'json', robotSpecific: false },
  { id: 'testDayReport', label: 'Test Day report', carrier: 'markdown', robotSpecific: true },
  { id: 'selfCheck', label: 'pre-match self-check (PRE_MATCH_SELF_CHECK.md)', carrier: 'markdown', robotSpecific: true },
] satisfies FileTagKind[]);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function text(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function unitOf(v: unknown): LengthUnit | null {
  return v === 'in' || v === 'm' ? v : null;
}

/** The tag keys a parsed file carries (only the readable ones), for a reader to keep on what it returns. */
export function pickFileTag(raw: unknown): Partial<FileTag> {
  if (!isObj(raw)) return {};
  const out: Partial<FileTag> = {};
  const program = text(raw.program);
  const units = unitOf(raw.units);
  const platform = text(raw.platform);
  if (program) out.program = program;
  if (units) out.units = units;
  if (platform) out.platform = platform;
  return out;
}

/** The tag of a parsed file; a missing or unreadable key reads as its default (FTC, inches, the FTC Robot Controller). */
export function readFileTag(raw: unknown): Required<FileTag> {
  return { ...FILE_TAG_DEFAULTS, ...pickFileTag(raw) };
}

/** True when the tag says what a file without a tag says. */
export function isDefaultFileTag(tag: Partial<FileTag> | null | undefined): boolean {
  const t = { ...FILE_TAG_DEFAULTS, ...(tag ?? {}) };
  return t.program === FILE_TAG_DEFAULTS.program && t.units === FILE_TAG_DEFAULTS.units && t.platform === FILE_TAG_DEFAULTS.platform;
}

/**
 * A copy of `obj` with the tag keys set from `tag` and placed last, or without them when the tag is the default (the
 * FTC file stays what 1.x writes). `platform` is written only when the tag has one.
 */
export function stampFileTag<T extends object>(obj: T, tag: Partial<FileTag> | null | undefined): T {
  const out: Record<string, unknown> = { ...(obj as Record<string, unknown>) };
  for (const k of FILE_TAG_KEYS) delete out[k];
  if (!tag || isDefaultFileTag(tag)) return out as T;
  const full = { ...FILE_TAG_DEFAULTS, ...pickFileTag(tag) };
  out.program = full.program;
  out.units = full.units;
  if (tag.platform !== undefined) out.platform = full.platform;
  return out as T;
}

// ------------------------------------------------------------------------------------------------ Markdown

/** The tag line of a Markdown file: `<!-- kinetic-file: program=frc units=m platform=systemcore -->`. */
export const MARKDOWN_TAG_LINE = /^<!--\s*kinetic-file:((?:\s+[a-z]+=[A-Za-z0-9-]+)*)\s*-->$/;

function markdownTagOf(line: string): Partial<FileTag> | null {
  const m = MARKDOWN_TAG_LINE.exec(line.trim());
  if (!m) return null;
  const raw: Record<string, string> = {};
  for (const pair of m[1].trim().split(/\s+/).filter(Boolean)) {
    const [k, v] = pair.split('=');
    raw[k] = v;
  }
  return pickFileTag(raw);
}

/** The tag of a Markdown file (its first line), or the defaults when it has none. */
export function readMarkdownTag(markdown: string): Required<FileTag> {
  const first = markdown.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  return { ...FILE_TAG_DEFAULTS, ...(markdownTagOf(first) ?? {}) };
}

/** True for a Markdown tag line, so a reader can leave it out of what it shows. */
export function isMarkdownTagLine(line: string): boolean {
  return MARKDOWN_TAG_LINE.test(line.trim());
}

/**
 * A Markdown file with its tag line set from `tag` (first line, replacing an old one), or without one when the tag is
 * the default. Everything after the tag line is kept exactly, so an FTC file comes back unchanged.
 */
export function stampMarkdownTag(markdown: string, tag: Partial<FileTag> | null | undefined): string {
  const first = /^([^\r\n]*)(\r?\n|$)/.exec(markdown)!;
  const body = isMarkdownTagLine(first[1]) ? markdown.slice(first[0].length) : markdown;
  if (!tag || isDefaultFileTag(tag)) return body;
  const eol = first[2] || '\n';
  const full = { ...FILE_TAG_DEFAULTS, ...pickFileTag(tag) };
  const pairs = [`program=${full.program}`, `units=${full.units}`];
  if (tag.platform !== undefined) pairs.push(`platform=${full.platform}`);
  return `<!-- kinetic-file: ${pairs.join(' ')} -->${eol}${body}`;
}

// ------------------------------------------------------------------------------------------------ recordings

/** A recording's tag line (one JSON object per line), or '' when the tag is the default. `lt`: the first line's time. */
export function fileTagLine(tag: Partial<FileTag> | null | undefined, lt: number): string {
  const t = stampFileTag({}, tag);
  return Object.keys(t).length ? JSON.stringify({ lt, tag: t }) : '';
}

/** The tag of a recording line `{"lt": ..., "tag": {...}}`, or null when the line is not one. */
export function fileTagOfLine(o: unknown): Partial<FileTag> | null {
  return isObj(o) && isObj(o.tag) ? pickFileTag(o.tag) : null;
}

// ------------------------------------------------------------------------------------------------ robot model

/** Where the robot model (robot.glb and robot3d.json) lives in the robot project, per platform (FRC-SPEC §2.4). */
export function robotModelDir(platform: string = FILE_TAG_DEFAULTS.platform): string {
  return platform === FTC_RC_PLATFORM_ID ? 'TeamCode/src/main/assets/kinetic/robot' : 'src/main/deploy/kinetic/robot';
}

// ------------------------------------------------------------------------------------------------ mismatch

const PROGRAM_NAMES: Record<string, string> = { ftc: 'FTC', frc: 'FRC' };
const PLATFORM_NAMES: Record<string, string> = { 'ftc-rc': 'the FTC Robot Controller', roborio: 'the roboRIO', systemcore: 'SystemCore' };

function programName(id: string): string {
  return PROGRAM_NAMES[id] ?? id.toUpperCase();
}

/**
 * The sentence for a file saved for another program, or null when it matches. Pass `active.platform` only for a file
 * about one robot controller: then a file for another platform (an untagged file is for the FTC Robot Controller) gets
 * a sentence too. The caller decides to refuse or convert (FRC-SPEC §2.4: never silently).
 */
export function fileTagMismatch(file: Partial<FileTag> | null | undefined, active: { program: string; platform?: string }, what = 'file'): string | null {
  const t = { ...FILE_TAG_DEFAULTS, ...(file ?? {}) };
  if (t.program !== active.program) {
    return `This ${what} was saved for ${programName(t.program)}, and Kinetic is set to ${programName(active.program)}.`;
  }
  if (active.platform !== undefined && t.platform !== active.platform) {
    const name = (id: string) => PLATFORM_NAMES[id] ?? id;
    return `This ${what} was saved for ${name(t.platform)}, and this robot is ${name(active.platform)}.`;
  }
  return null;
}
