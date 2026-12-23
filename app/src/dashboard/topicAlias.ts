// The topic a card most likely means when the one it names is not on this robot: a layout made for other robot code
// names "Robot/HeadingDeg", and this robot sends "Drive/HeadingDeg".  It is only ever a suggestion ("Use
// Drive/HeadingDeg" on the card, one undoable click); nothing is rebound by itself.
//
// Pure (no React, no store, no DOM), so tests/topicAlias.test.mjs runs it in node: keep the runtime imports relative,
// with the .ts suffix.
import { ROLE_FALLBACK_NAMES, roleMetaOf, type TopicInfo } from '../../shared/protocol.ts';

const leafOf = (name: string): string => name.slice(name.lastIndexOf('/') + 1);

/** The role a well-known topic name stands for ("Robot/LoopMs" is the loop time), else undefined. */
function roleOfName(name: string): string | undefined {
  for (const [role, names] of Object.entries(ROLE_FALLBACK_NAMES)) if (names?.includes(name)) return role;
  return undefined;
}

const only = (list: readonly TopicInfo[]): string | null => (list.length === 1 ? list[0].name : null);

/**
 * The one topic that can stand in for `pinned`, or null: the same last name part in another group, else the topic with
 * the role that `pinned` is the usual name of.  Two or more candidates give no suggestion.  `wantWritable` is for a
 * card that sends its value to the robot: it is never offered a read-only topic.  A role match also keeps a card that
 * only shows a value away from inputs.
 */
export function aliasFor(pinned: string, topics: Readonly<Record<string, TopicInfo>>, wantWritable = false): string | null {
  if (!pinned || topics[pinned]) return null;
  const usable = Object.values(topics).filter((t) => t && t.name !== pinned && (!wantWritable || t.writable));
  const leaf = leafOf(pinned);
  const same = usable.filter((t) => leafOf(t.name) === leaf);
  if (same.length) return only(same);
  const folded = usable.filter((t) => leafOf(t.name).toLowerCase() === leaf.toLowerCase());
  if (folded.length) return only(folded);
  const role = roleOfName(pinned);
  return role ? only(usable.filter((t) => roleMetaOf(t).role === role && !!t.writable === wantWritable)) : null;
}

/**
 * A card's config with every place that names the topic `from` naming `to` instead: any setting that is that name, the
 * entries of its lists (`topics`, `series`, `items`), and a topic `binding`.  The same object when nothing names it.
 */
export function replaceTopicIn(config: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  if (!from || from === to) return config;
  let changed = false;
  const swap = (v: unknown): unknown => {
    if (v !== from) return v;
    changed = true;
    return to;
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (k === 'roles') out[k] = v;
    else if (Array.isArray(v))
      out[k] = v.map((e: unknown) => {
        if (!e || typeof e !== 'object' || Array.isArray(e)) return swap(e);
        const o = e as Record<string, unknown>;
        if (o.topic === from) return { ...o, topic: swap(o.topic) };
        return typeof o.topic !== 'string' && o.name === from ? { ...o, name: swap(o.name) } : e;
      });
    else if (k === 'binding' && v && typeof v === 'object' && (v as { kind?: unknown }).kind === 'topic')
      out[k] = { ...v, name: swap((v as { name?: unknown }).name) };
    else out[k] = swap(v);
  }
  return changed ? out : config;
}
