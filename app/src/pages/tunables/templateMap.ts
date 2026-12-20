// The Tunables page and the Kinetic starter template's map (item 9 S17a; TEMPLATE-SPEC C2).  A tunable field the map
// lists is written to the file the map names, through the target writer (source.writeTargets), with no search of the
// project; every other field keeps the class search of source.writeTunables.  The map's label and units fill in for a
// field whose robot code sends none.  Nothing here names one template id: a template may add, rename, or drop entries.
//
// Pure module (node tests import it): `import type` only from @shared; runtime imports use .ts suffixes.
import type { TargetEdit, TunableChange } from '@shared/ipc';
import type { TunableField, TunableGroup } from '@shared/protocol';
import type { TemplateProject, TemplateTarget } from '../../lib/templateProject.ts';
import { targetEdit } from '../drivetuning/applyModel.ts';

/** Runtime kinds that name a Java field by its fully qualified path (class + "." + field). */
const FIELD_RUNTIME = new Set(['staticField', 'nestedField']);

const dotted = (className: string) => className.replace(/\$/g, '.');

/** The map writes this target to Java or Kotlin source (not kinetic.project.json). */
function sourceTarget(t: TemplateTarget): boolean {
  return t.shape !== 'projectJson' && /\.(java|kt)$/i.test(t.file);
}

/**
 * The map entry for a tunable field, or null when the map does not list it.  An entry with a field runtime path
 * matches only that exact class and field; one without matches when its class chain ends the field's class and its
 * member is the field's name.  The first entry in file order wins (entries that differ only in `when` share a field).
 */
export function mapTargetFor(field: Pick<TunableField, 'className' | 'name'>, project: TemplateProject | null | undefined): TemplateTarget | null {
  if (!project) return null;
  const cls = dotted(field.className);
  const segs = cls.split('.');
  for (const t of project.targets) {
    if (!sourceTarget(t) || t.member !== field.name) continue;
    if (t.runtime && FIELD_RUNTIME.has(t.runtime.kind)) {
      if (t.runtime.path === `${cls}.${field.name}`) return t;
      continue;
    }
    const chain = t.classChain;
    if (chain.length && chain.length <= segs.length && chain.every((c, i) => c === segs[segs.length - chain.length + i])) return t;
  }
  return null;
}

/** The map's label and units for the fields whose robot code sends none (other fields and groups are kept as they are). */
export function withMapMeta(groups: TunableGroup[], project: TemplateProject | null | undefined): TunableGroup[] {
  if (!project || !project.targets.length) return groups;
  let changedAny = false;
  const out = groups.map((g) => {
    let changed = false;
    const fields = g.fields.map((f) => {
      const t = mapTargetFor(f, project);
      if (!t) return f;
      const label = typeof f.label === 'string' && f.label.trim() ? null : t.label?.trim() || null;
      const units = typeof f.units === 'string' && f.units.trim() ? null : t.units?.trim() || null;
      if (!label && !units) return f;
      changed = true;
      return { ...f, ...(label ? { label } : {}), ...(units ? { units } : {}) };
    });
    if (!changed) return g;
    changedAny = true;
    return { ...g, fields };
  });
  return changedAny ? out : groups;
}

/** A change the map lists, with the target writer's edit for it. */
export interface MappedChange {
  change: TunableChange;
  edit: TargetEdit;
}

/** The writer's value for a tunable value: a finite number, a boolean, or a string (an enum constant's name or text). */
function scalar(v: unknown): number | boolean | string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  return typeof v === 'boolean' || typeof v === 'string' ? v : null;
}

/**
 * Splits the changes: the ones the map lists (with a scalar value and a shape Kinetic writes) go to the map's file;
 * the rest (not listed, an array value, or a shape Kinetic does not write) keep the class search.
 */
export function splitByMap(changes: readonly TunableChange[], project: TemplateProject | null | undefined): { mapped: MappedChange[]; rest: TunableChange[] } {
  const mapped: MappedChange[] = [];
  const rest: TunableChange[] = [];
  for (const c of changes) {
    const t = mapTargetFor({ className: c.className, name: c.field }, project);
    const v = scalar(c.value);
    const edit = t && v !== null ? targetEdit(t, v) : null;
    if (edit) mapped.push({ change: c, edit });
    else rest.push(c);
  }
  return { mapped, rest };
}

/** The key that ties a change to its preview result and back. */
export function changeKey(c: Pick<TunableChange, 'className' | 'field'>): string {
  return `${c.className}#${c.field}`;
}
