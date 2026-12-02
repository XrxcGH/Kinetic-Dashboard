// An Auto Builder project as the field layer sees it (field/projectInfo.ts): the robot size with bumpers and the
// no-go areas in Pedro inches.  Pure and node-tested (tests/autobuilder/fieldProject.test.mjs), so relative runtime
// imports keep their .ts extension and the rest is import type.
import type { KProject } from '@shared/protocol';
import type { FieldKeepOut, FieldProject, FieldProjectSource } from '../field/projectInfo.ts';
import { shapeToPedro } from './math/collision.ts';

/** The project's robot and no-go areas for the Field widget.  Off areas are kept with enabled false. */
export function projectToField(project: KProject, source: FieldProjectSource, label: string): FieldProject {
  const S = project.fieldSizeIn;
  const r = project.robot;
  const bumper = Math.max(0, r.bumperIn || 0);
  const keepOuts: FieldKeepOut[] = [];
  for (const k of project.keepOut ?? []) {
    const p = shapeToPedro(k.shape, project.frame, S);
    keepOuts.push({
      id: k.id,
      name: k.name,
      poly: p.poly ? p.poly.map((q) => [q.x, q.y] as [number, number]) : null,
      circle: p.center ? { x: p.center.x, y: p.center.y, r: p.r } : null,
      marginIn: Math.max(0, k.marginIn || 0),
      alliance: k.alliance,
      autoOnly: !!k.autoOnly,
      enabled: !!k.enabled,
    });
  }
  return {
    source,
    label,
    robot: { w: r.widthIn + 2 * bumper, l: r.lengthIn + 2 * bumper },
    keepOuts,
    defaultAlliance: project.defaultAlliance,
    fieldSizeIn: S,
  };
}
