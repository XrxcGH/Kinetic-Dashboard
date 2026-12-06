// An Auto Builder project as the field layer sees it (field/projectInfo.ts): the robot size with bumpers and the
// no-go areas in Pedro inches, plus the frame, bumpers, tracking offset, and mechanism points for the 3D field.  Pure
// and node-tested (tests/autobuilder/fieldProject.test.mjs), so relative runtime imports keep their .ts extension and
// the rest is import type.
import type { KMechanism, KProject } from '@shared/protocol';
import type { FieldKeepOut, FieldMechanism, FieldProject, FieldProjectSource } from '../field/projectInfo.ts';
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
  const out: FieldProject = {
    source,
    label,
    robot: { w: r.widthIn + 2 * bumper, l: r.lengthIn + 2 * bumper },
    keepOuts,
    defaultAlliance: project.defaultAlliance,
    fieldSizeIn: S,
    // the robot configuration in more detail, for the 3D field (item 8 C11)
    frameIn: { w: r.widthIn, l: r.lengthIn },
    bumperIn: bumper,
  };
  // A robot object built by hand (not through the parser) may lack these: they are left out then.
  const to = r.trackingOffset as KProject['robot']['trackingOffset'] | undefined;
  if (to && Number.isFinite(to.xIn) && Number.isFinite(to.yIn)) out.trackingOffset = { xIn: to.xIn, yIn: to.yIn };
  if (Array.isArray(r.mechanisms)) out.mechanisms = r.mechanisms.map(toFieldMechanism);
  return out;
}

/** A mechanism point without its `kinetic` block (the field layer never reads mechanism configs). */
function toFieldMechanism(m: KMechanism): FieldMechanism {
  return { name: m.name, xIn: m.xIn, yIn: m.yIn, headingDeg: m.headingDeg };
}
