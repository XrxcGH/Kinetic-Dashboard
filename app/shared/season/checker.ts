// The validator's error collector and its small helpers.
import { ISO_DATE_RE } from './refs.ts';
import { POINT_PARTS } from './schema.ts';
import type { SeasonError } from './schema.ts';

// ------------------------------------------------------------------------------------------------ validator

export type Obj = Record<string, unknown>;

export function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export const RESERVED_ACHIEVEMENT_IDS = new Set<string>(POINT_PARTS);

function at(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

/** Collects errors and warnings. Every error about a key uses the key's own path (`periods[2].seconds`), even when missing. */
export class Checker {
  errors: SeasonError[] = [];
  warnings: SeasonError[] = [];

  err(path: string, message: string, fix: string): void {
    this.errors.push({ path, message, fix });
  }

  warn(path: string, message: string, fix: string): void {
    this.warnings.push({ path, message, fix });
  }

  obj(o: Obj, key: string, path: string, required: boolean): Obj | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as an object.`);
      return undefined;
    }
    if (!isObj(v)) {
      this.err(at(path, key), `"${key}" must be an object.`, `Make "${key}" a JSON object ({ ... }).`);
      return undefined;
    }
    return v;
  }

  arr(o: Obj, key: string, path: string, required: boolean): unknown[] {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as a list ([ ... ]).`);
      return [];
    }
    if (!Array.isArray(v)) {
      this.err(at(path, key), `"${key}" must be a list.`, `Make "${key}" a JSON list ([ ... ]).`);
      return [];
    }
    return v;
  }

  str(o: Obj, key: string, path: string, required: boolean): string | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as text.`);
      return undefined;
    }
    if (typeof v !== 'string' || !v.trim()) {
      this.err(at(path, key), `"${key}" must be non-empty text.`, `Set "${key}" to a short text value.`);
      return undefined;
    }
    return v;
  }

  num(o: Obj, key: string, path: string, required: boolean, opts: { min?: number; int?: boolean; nullable?: boolean } = {}): number | null | undefined {
    const v = o[key];
    const p = at(path, key);
    if (v === undefined) {
      if (required) this.err(p, `"${key}" is missing.`, `Add "${key}" as a number.`);
      return undefined;
    }
    if (v === null && opts.nullable) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.err(p, `"${key}" must be a number${opts.nullable ? ' or null' : ''}.`, `Set "${key}" to a number${opts.nullable ? ', or null for "not set"' : ''}.`);
      return undefined;
    }
    if (opts.int && !Number.isInteger(v)) {
      this.err(p, `"${key}" must be a whole number.`, `Use a whole number such as ${Math.round(v)}.`);
      return undefined;
    }
    if (opts.min !== undefined && v < opts.min) {
      this.err(p, `"${key}" is ${v}; it cannot be below ${opts.min}.`, `Use ${opts.min} or more.`);
      return undefined;
    }
    return v;
  }

  bool(o: Obj, key: string, path: string, required: boolean): boolean | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Add "${key}" as true or false.`);
      return undefined;
    }
    if (typeof v !== 'boolean') {
      this.err(at(path, key), `"${key}" must be true or false.`, `Set "${key}" to true or false.`);
      return undefined;
    }
    return v;
  }

  oneOf<T extends string>(o: Obj, key: string, path: string, allowed: readonly T[], required: boolean): T | undefined {
    const v = o[key];
    if (v === undefined) {
      if (required) this.err(at(path, key), `"${key}" is missing.`, `Set "${key}" to one of: ${allowed.join(', ')}.`);
      return undefined;
    }
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      this.err(at(path, key), `"${key}" is ${JSON.stringify(v)}, which is not allowed.`, `Use one of: ${allowed.join(', ')}.`);
      return undefined;
    }
    return v as T;
  }

  date(o: Obj, key: string, path: string, required: boolean): string | undefined {
    const v = this.str(o, key, path, required);
    if (v !== undefined && (!ISO_DATE_RE.test(v) || Number.isNaN(Date.parse(v)))) {
      this.err(at(path, key), `"${key}" is "${v}", which is not a date.`, 'Write the date as YYYY-MM-DD, for example 2026-09-01.');
      return undefined;
    }
    return v;
  }

  /** Each entry must be an object with a unique `id` matching `re`; returns [object, path, id] for the valid ones. */
  idList(list: unknown[], path: string, what: string, re: RegExp, reHint: string): [Obj, string, string][] {
    const seen = new Set<string>();
    const out: [Obj, string, string][] = [];
    list.forEach((item, i) => {
      const p = `${path}[${i}]`;
      if (!isObj(item)) {
        this.err(p, `Each ${what} must be an object.`, `Write the ${what} as { "id": ..., ... }.`);
        return;
      }
      const id = this.str(item, 'id', p, true);
      if (id === undefined) return;
      if (!re.test(id)) {
        this.err(`${p}.id`, `The ${what} id "${id}" has characters that are not allowed.`, reHint);
        return;
      }
      if (seen.has(id)) {
        this.err(`${p}.id`, `Two ${what}s have the id "${id}".`, `Give each ${what} its own id.`);
        return;
      }
      seen.add(id);
      out.push([item, p, id]);
    });
    return out;
  }
}
