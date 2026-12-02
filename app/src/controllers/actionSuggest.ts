// Action autocomplete (CONTROLLERS-SPEC section 6.1): the Action field offers, in this order and de-duplicated without
// regard to case, (1) the Auto Builder project's named commands, (2) actions in the robot's controlMap topics, and
// (3) actions already used in this profile.  Free text is always allowed.  Pure: node --test loads it.
import type { ControlProfile } from './types';
import type { RobotMap } from './importRobot.ts';

export interface ActionSources {
  named: readonly string[];
  robot: readonly string[];
  profile: readonly string[];
}

/** Every candidate, in source order, trimmed, without blanks or case-insensitive repeats (the first spelling wins). */
export function actionCandidates(src: ActionSources): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of [src.named, src.robot, src.profile]) {
    for (const raw of list) {
      const t = typeof raw === 'string' ? raw.trim() : '';
      const k = t.toLowerCase();
      if (!t || seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}

/** The candidates that contain the typed text (any case), still in source order; all of them for blank text. */
export function suggestActions(src: ActionSources, query: string, limit = 8): string[] {
  const q = query.trim().toLowerCase();
  const all = actionCandidates(src);
  return (q ? all.filter((a) => a.toLowerCase().includes(q)) : all).slice(0, Math.max(0, limit));
}

/** Actions already used in a profile (every map, both pads), in order of first use. */
export function profileActions(p: ControlProfile | null | undefined): string[] {
  if (!p) return [];
  return p.maps.flatMap((m) => [...m.pads[1].bindings, ...m.pads[2].bindings].map((b) => b.action));
}

/** Actions in the robot's control maps. */
export function robotActions(maps: readonly RobotMap[]): string[] {
  return maps.flatMap((m) => m.value.bindings.map((b) => b.action));
}
