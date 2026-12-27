// Mechanism view: "Copy as Java", the KineticMechanismView builder code of the drawn items.
import type { TreeLayout } from './mechanismTree.ts';
import type { ResolvedItem } from './mechanismView.ts';

/** A Java string literal. */
export function javaString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

/** A Java number literal for a double parameter (up to 4 decimals, no trailing zeros). */
export function javaNumber(x: number): string {
  if (!Number.isFinite(x)) return '0';
  const r = Math.round(x * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
}

const JAVA_RESERVED = new Set(
  'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var'.split(' '),
);

/** A lower camelCase Java identifier from a name, unique among `used` (which it joins). */
export function javaIdent(name: string, used: Set<string>, suffix = ''): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let id = words.map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1))).join('') || 'part';
  if (/^[0-9]/.test(id)) id = `m${id}`;
  if (suffix) id += suffix;
  if (JAVA_RESERVED.has(id)) id += 'Part';
  let out = id;
  let i = 2;
  while (used.has(out)) out = `${id}${i++}`;
  used.add(out);
  return out;
}

const isAngleUnits = (u: string) => ['deg', '°', 'degrees', 'rad', 'radians', 'rev', 'revolutions'].includes(u.trim().toLowerCase());

const CANVAS_UNITS = new Set(['in', 'cm', 'mm']);

/**
 * KineticMechanismView builder code for the drawn items: one view per item, built once in init(), with the loop()
 * lines that set the live values (as comments to fill in, since only the team's code knows its variables).  A view's
 * tree is copied node for node; a mechanism, or an app-only bar, becomes the equivalent small tree.
 */
export function copyAsJava(items: readonly { r: ResolvedItem; layout?: TreeLayout | null }[]): string {
  const used = new Set<string>();
  const init: string[] = [];
  const loop: string[] = [];
  for (const { r, layout } of items) {
    const view = javaIdent(`${r.label} view`, used);
    const viewName = javaString(`${r.label.replace(/\s+/g, '')}View`);
    if (r.kind === 'tree') {
      const tree = r.tree;
      if (!tree || !layout) continue;
      init.push(`// ${r.label}: a copy of the view the robot sends`);
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, ${javaNumber(layout.w)}, ${javaNumber(layout.h)});`);
      if (tree.units !== 'in') init.push(`${view}.units(${javaString(tree.units)});`);
      const vars = new Map<string, string>();
      for (const n of tree.nodes) {
        if (n.type === 'root') {
          const v = javaIdent(n.name, used);
          vars.set(n.name, v);
          init.push(`KineticMechanismView.Root ${v} = ${view}.root(${javaString(n.name)}, ${javaNumber(n.x ?? 0)}, ${javaNumber(n.y ?? 0)});`);
          continue;
        }
        const parent = n.parent != null ? vars.get(n.parent) : undefined;
        if (!parent) continue;
        const v = javaIdent(n.name, used);
        const style = `${n.color ? `.color(${javaString(n.color)})` : ''}${n.weight ? `.weight(${javaNumber(n.weight)})` : ''}`;
        if (n.type === 'wheel') {
          init.push(`KineticMechanismView.Wheel ${v} = ${parent}.wheel(${javaString(n.name)}, ${javaNumber(n.len)})${style};`);
          loop.push(`// ${v}.speed(measuredSpeed).targetSpeed(targetSpeed);`);
        } else {
          vars.set(n.name, v);
          init.push(`KineticMechanismView.Ligament ${v} = ${parent}.ligament(${javaString(n.name)}, ${javaNumber(n.len)}, ${javaNumber(n.ang)})${style};`);
          loop.push(`// ${v}.length(measured).targetLength(target).angle(measuredDeg).targetAngle(targetDeg);`);
        }
      }
      loop.push(`${view}.send();`);
      init.push('');
      continue;
    }
    const source = r.item.source === 'bind' ? ` (the app draws it from ${r.item.ref}${r.scale !== 1 || r.offset !== 0 ? `, times ${javaNumber(r.scale)} plus ${javaNumber(r.offset)}` : ''})` : '';
    const u = r.units || 'its units';
    const lim = r.limits;
    const part = javaIdent(r.label, used);
    const name = javaString(r.label);
    init.push(`// ${r.label}: ${r.kind}${r.units ? `, units ${r.units}` : ''}${source}`);
    if (r.kind === 'lift') {
      const linear = CANVAS_UNITS.has(r.units);
      const top = lim ? Math.max(lim.max, 1) : 24;
      const h = Math.ceil(top + 6);
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, 12, ${h});`);
      if (linear && r.units !== 'in') init.push(`${view}.units(${javaString(r.units)});`);
      const frame = javaIdent(`${r.label} frame`, used);
      init.push(`KineticMechanismView.Ligament ${frame} = ${view}.root("Base", 6, 1).ligament("Frame", 3, 90).weight(10);`);
      init.push(`KineticMechanismView.Ligament ${part} = ${frame}.ligament(${name}, 0, 0).weight(6);`);
      loop.push(`// ${part}.length(measured).targetLength(target);${linear ? '' : ` // ${r.label} is in ${u}: scale it to inches first`}`);
    } else if (r.kind === 'arm' || r.kind === 'turret' || r.kind === 'servo') {
      const len = r.len && r.len > 0 ? r.len : 12;
      const size = Math.ceil(len * 2 + 4);
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, ${size}, ${size});`);
      init.push(`KineticMechanismView.Ligament ${part} = ${view}.root("Pivot", ${javaNumber(size / 2)}, ${javaNumber(size / 2)}).ligament(${name}, ${javaNumber(len)}, ${r.kind === 'turret' ? 90 : 0}).weight(6);`);
      const deg = isAngleUnits(r.units) ? (/^rad/i.test(r.units) ? 'Math.toDegrees(measured)' : /^rev/i.test(r.units) ? 'measured * 360' : 'measured') : 'measuredDeg';
      const tdeg = deg.replace('measured', 'target');
      if (r.kind === 'turret') loop.push(`// ${part}.angle(90 + ${deg}).targetAngle(90 + ${tdeg}); // top-down: forward is up`);
      else if (r.kind === 'servo') loop.push(`// ${part}.angle(position * 180); // the commanded position, 0 to 1, drawn as 0 to 180 degrees`);
      else loop.push(`// ${part}.angle(${deg}).targetAngle(${tdeg}); // 0 = horizontal, forward`);
    } else {
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, 10, 10);`);
      init.push(`KineticMechanismView.Wheel ${part} = ${view}.root("Hub", 5, 5).wheel(${name}, 3);`);
      loop.push(`// ${part}.speed(measured)${r.kind === 'flywheel' ? '.targetSpeed(target)' : ''}; // in ${u}`);
    }
    loop.push(`${view}.send();`);
    init.push('');
  }
  if (!init.length) return '';
  while (init.length && init[init.length - 1] === '') init.pop();
  return [
    '// Mechanism views for the Kinetic dashboard, made by Kinetic\'s mechanism view card.',
    '// import com.kinetic.Kinetic;',
    '// import com.kinetic.KineticMechanismView;',
    '',
    '// In init(): build each view once.',
    ...init,
    '',
    '// In loop(): set the live values (fill in your own variables), then send.',
    ...loop,
    '',
  ].join('\n');
}
