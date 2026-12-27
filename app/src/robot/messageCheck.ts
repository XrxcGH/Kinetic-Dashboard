// The shape of a message from the robot, checked before anything uses it (store.ts).  Pages read these fields while they
// draw, so one wrong field could take the whole window down, STOP included.  A bad message costs its own content only: a
// bad entry of a list is left out, a field of a wrong type is left out or gets its neutral value, and a message without
// its main content is dropped.  Topic values are not checked: their type is the team's own.
// Pure: node tests load it directly (type imports only).
import type { ServerMsg } from '@shared/protocol';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

/** The name shown for an OpMode in INIT or RUNNING whose own name cannot be read. */
const UNREADABLE_OPMODE = 'Unknown OpMode';

export interface CheckedMsg {
  /** The message without what was wrong in it, or null when nothing of it can be used. */
  msg: ServerMsg | null;
  /** The type of a message that had something wrong in it; null when it was right. */
  bad: string | null;
}

export function checkServerMsg(raw: unknown): CheckedMsg {
  if (!isObj(raw) || !isStr(raw.t)) return { msg: null, bad: 'no type' };
  let bad = false;
  const wrong = () => {
    bad = true;
    return null;
  };
  /** `o` with `value` in place of each named field that is not `ok`; the same object when all are right. */
  const need = (o: Obj, names: string[], ok: (v: unknown) => boolean, value: unknown): Obj => {
    const off = names.filter((n) => !ok(o[n]));
    if (!off.length) return o;
    bad = true;
    return { ...o, ...Object.fromEntries(off.map((n) => [n, value])) };
  };
  /** Fields that may be missing: one that is there and not `ok` is left out. */
  const may = (o: Obj, names: string[], ok: (v: unknown) => boolean): Obj => {
    const off = names.filter((n) => o[n] != null && !ok(o[n]));
    if (!off.length) return o;
    bad = true;
    return { ...o, ...Object.fromEntries(off.map((n) => [n, undefined])) };
  };
  /** The entries of a list that `entry` accepts; null when it is no list. */
  const list = (v: unknown, entry: (o: Obj) => Obj | null): Obj[] | null => {
    if (!Array.isArray(v)) return wrong();
    return v.map((x) => (isObj(x) ? entry(x) : null) ?? wrong()).filter((x) => x != null);
  };

  const topic = (o: Obj) => {
    if (!isStr(o.name) || !isStr(o.type)) return null;
    const t = may(o, ['meta'], isObj);
    if (!t.meta) return t;
    const meta = may(may(t.meta as Obj, ['options'], isStrings), ['units', 'frame', 'color', 'role'], isStr);
    return meta === t.meta ? t : { ...t, meta };
  };
  const field = (o: Obj) =>
    isStr(o.id) && isStr(o.group) && isStr(o.name) && isStr(o.type)
      ? may(may(need(o, ['className'], isStr, ''), ['enumValues'], isStrings), ['label', 'units', 'description', 'role', 'readOnlyReason'], isStr)
      : null;

  const checked = (m: Obj): Obj | null => {
    switch (m.t) {
      case 'hello': {
        let h = need(need(need(need(m, ['ts'], isNum, 0), ['robot', 'features'], isObj, {}), ['server'], isStr, ''), ['cameras'], Array.isArray, []);
        h = may(may(h, ['build', 'serverPort'], isObj), ['coexist'], Array.isArray);
        const robot = may(need(h.robot as Obj, ['name'], isStr, 'Robot'), ['sdk', 'rcApp', 'device'], isStr);
        const features = may(may(h.features as Obj, ['tuning'], isStrings), ['soloRun'], isObj);
        const cameras = list(h.cameras, (c) => (isStr(c.name) && isStr(c.url) ? may(c, ['stream', 'live'], isObj) : null));
        const build = h.build ? may(h.build as Obj, ['commit', 'branch', 'time', 'user', 'host', 'message', 'project'], isStr) : null;
        const coexist = h.coexist ? list(h.coexist, (c) => (isStr(c.id) ? c : null)) : undefined;
        return { ...h, robot, features, cameras, build, coexist };
      }
      case 'topics':
      case 'announce': {
        const topics = list(m.topics, topic);
        return topics && { ...m, topics };
      }
      case 'unannounce':
        if (!Array.isArray(m.names)) return null;
        return isStrings(m.names) ? m : (wrong(), { ...m, names: m.names.filter(isStr) });
      case 'values': {
        if (!isNum(m.ts) || !isObj(m.v)) return null;
        const v = may(m, ['h'], isObj);
        if (!v.h) return v;
        // [ts, value] pairs
        const h = may(v.h as Obj, Object.keys(v.h), (s) => Array.isArray(s) && s.every((p) => Array.isArray(p) && isNum(p[0])));
        return h === v.h ? v : { ...v, h };
      }
      case 'opmodes': {
        const all = list(m.list, (o) => (isStr(o.name) ? may(need(o, ['group', 'flavor'], isStr, ''), ['autoTransition', 'source'], isStr) : null));
        return all && { ...m, list: all };
      }
      case 'opmodeState':
        if (!isNum(m.ts) || !(m.state === 'STOPPED' || m.state === 'INIT' || m.state === 'RUNNING')) return null;
        // null is "no OpMode".  In INIT or RUNNING, a name that cannot be read still means that one runs: STOP and Esc need it.
        return m.name === null ? m : need(m, ['name'], (n) => isStr(n) && (n !== '' || m.state === 'STOPPED'), m.state === 'STOPPED' ? null : UNREADABLE_OPMODE);
      case 'telemetry': {
        const items = isNum(m.ts) ? list(m.items, (i) => may(need(i, ['v'], isStr, isNum(i.v) || isBool(i.v) ? String(i.v) : ''), ['k'], isStr)) : null;
        return items && { ...may(m, ['opMode'], isStr), items };
      }
      case 'log':
        return isNum(m.ts) && isStr(m.msg) ? need(need(m, ['level'], isStr, 'info'), ['src'], isStr, '') : null;
      case 'tunables': {
        const groups = list(m.groups, (g) => {
          const fields = isStr(g.name) ? list(g.fields, field) : null;
          return fields && { ...may(need(g, ['className'], isStr, ''), ['label', 'description'], isStr), fields };
        });
        return groups && { ...may(may(m, ['protocol', 'snapshot'], isStr), ['overrides'], isNum), groups };
      }
      case 'tunable': {
        const f = isObj(m.field) ? field(m.field) : null;
        return f && { ...m, field: f };
      }
      case 'devices': {
        const devices = list(m.devices, (d) =>
          isStr(d.name) && isStr(d.type) ? may(may(need(d, ['className'], isStr, ''), ['hub'], isObj), ['connection', 'hubName', 'link'], isStr) : null,
        );
        return devices && { ...may(m, ['configName'], isStr), devices };
      }
      case 'gamepadStatus':
        return isObj(m.slot1) && isObj(m.slot2) ? m : null;
      case 'result':
        return isNum(m.re) ? may(need(m, ['ok'], isBool, false), ['error'], isStr) : null;
      case 'competition':
        return isBool(m.enabled) ? may(m, ['message', 'flagFile'], isStr) : null;
      case 'pong':
        return isNum(m.id) ? may(m, ['ts'], isNum) : null;
      case 'clock':
        return isNum(m.ts) && isNum(m.wallMs) ? m : null;
      case 'testProgress':
      case 'testResult':
        return may(may(m, ['message'], isStr), ['values', 'fault', 'apply'], isObj);
      case 'testSamples': {
        const s = may(may(m, ['columns'], isStrings), ['error'], isStr);
        if (!Array.isArray(s.rows)) return s.error ? s : null;
        return s.rows.every(Array.isArray) ? s : (wrong(), { ...s, rows: s.rows.filter(Array.isArray) });
      }
      default:
        return m; // a newer library's message: nothing reads it
    }
  };
  const msg = checked(raw);
  return { msg: msg as ServerMsg | null, bad: bad || !msg ? raw.t : null };
}