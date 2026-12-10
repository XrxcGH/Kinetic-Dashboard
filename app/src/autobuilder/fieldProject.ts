// An Auto Builder project as the field layer sees it (field/projectInfo.ts): the robot size with bumpers and the
// no-go areas in Pedro inches, plus the frame, bumpers, tracking offset, and mechanism points for the 3D field.  Pure
// and node-tested (tests/autobuilder/fieldProject.test.mjs), so relative runtime imports keep their .ts extension and
// the rest is import type.  The robot's expansion check (item 10 plan S55) comes from practice/legality.ts
// envelopeCheck, the one R105 function, with the envelope read through model.ts robotEnvelope.
import type { KMechanism, KProject } from '@shared/protocol';
import type { FieldKeepOut, FieldMechanism, FieldProject, FieldProjectSource } from '../field/projectInfo.ts';
import { shapeToPedro } from './math/collision.ts';
import { DEFAULT_ENVELOPE_BOX, envelopeCheck, type EnvelopeBox } from '../practice/legality.ts';
import { robotEnvelope } from './model.ts';

/**
 * The project's robot and no-go areas for the Field widget.  Off areas are kept with enabled false.  `box` is the
 * season's expansion box (legality.ts envelopeBoxFor(pack)); without one, the R105 default.
 */
export function projectToField(project: KProject, source: FieldProjectSource, label: string, box: EnvelopeBox = DEFAULT_ENVELOPE_BOX): FieldProject {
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
  // the expansion check, only when the project has an envelope Kinetic reads (no envelope: the field is left out)
  const envelope = robotEnvelope(r);
  const env = envelope ? envelopeCheck(envelope, r, Array.isArray(r.mechanisms) ? r.mechanisms : [], box) : null;
  if (env && env.status !== 'none')
    out.envelope = { status: env.status, text: env.text, shortText: env.status === 'risk' ? `Risk of ${env.box.rule}` : env.text, sides: { ...env.sides } };
  return out;
}

/** A mechanism point without its `kinetic` block (the field layer never reads mechanism configs). */
function toFieldMechanism(m: KMechanism): FieldMechanism {
  return { name: m.name, xIn: m.xIn, yIn: m.yIn, headingDeg: m.headingDeg };
}
