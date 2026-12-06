// A Kinetic-made STEP fixture for the STEP reader tests (item 8 S9; app/tests/robot3d/step.test.mjs): one colored box
// as an AP214 B-rep (a MANIFOLD_SOLID_BREP of six planar faces), written as text in memory so no .step file is ever
// checked in (the prepack guard refuses STEP files, and the official field CAD never ships, ROBOT3D-SPEC C9).
//
// The default is a 4 x 3 x 2 inch box from the origin, colored #2a6fd6, in a file whose length unit is the inch
// (CONVERSION_BASED_UNIT 'INCH' of 25.4 mm). `unit: 'mm'` writes the same box with millimeter coordinates and a
// millimeter unit, so a reader that converts to inches gets the same numbers back.
//
// Run directly to write the file for a manual look: node tests/robot3d/fixtures/boxStep.mjs <outFile>
import { writeFileSync } from 'node:fs';

/**
 * @param {{ size?: [number, number, number], origin?: [number, number, number], color?: [number, number, number] | null,
 *   name?: string, unit?: 'inch' | 'mm' }} [options]  size and origin in inches; color as sRGB 0 to 1 (null = no style)
 * @returns {string} the STEP file text
 */
export function boxStep({ size = [4, 3, 2], origin = [0, 0, 0], color = [42 / 255, 111 / 255, 214 / 255], name = 'Box', unit = 'inch' } = {}) {
  const scale = unit === 'mm' ? 25.4 : 1;
  const lines = [];
  let next = 1;
  const add = (text) => {
    const id = next++;
    lines.push(`#${id}=${text};`);
    return `#${id}`;
  };
  const num = (v) => {
    const s = String(Math.round(v * 1e9) / 1e9);
    return s.includes('.') || s.includes('E') || s.includes('e') ? s : `${s}.`;
  };
  const point = (p) => add(`CARTESIAN_POINT('',(${p.map(num).join(',')}))`);
  const direction = (d) => add(`DIRECTION('',(${d.map(num).join(',')}))`);

  // Product structure.
  const appContext = add(`APPLICATION_CONTEXT('automotive design')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${appContext})`);
  const productContext = add(`PRODUCT_CONTEXT('',${appContext},'mechanical')`);
  const product = add(`PRODUCT('${name}','${name}','',(${productContext}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const defContext = add(`PRODUCT_DEFINITION_CONTEXT('part definition',${appContext},'design')`);
  const definition = add(`PRODUCT_DEFINITION('design','',${formation},${defContext})`);
  const defShape = add(`PRODUCT_DEFINITION_SHAPE('','',${definition})`);

  // Units and the representation context.
  let lengthUnit;
  if (unit === 'mm') {
    lengthUnit = add(`( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )`);
  } else {
    const mm = add(`( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )`);
    const measure = add(`LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),${mm})`);
    const dims = add(`DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.)`);
    lengthUnit = add(`( CONVERSION_BASED_UNIT('INCH',${measure}) LENGTH_UNIT() NAMED_UNIT(${dims}) )`);
  }
  const angleUnit = add(`( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )`);
  const solidAngleUnit = add(`( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() )`);
  const uncertainty = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),${lengthUnit},'distance_accuracy_value','confusion accuracy')`);
  const context = add(
    `( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${uncertainty})) ` +
      `GLOBAL_UNIT_ASSIGNED_CONTEXT((${lengthUnit},${angleUnit},${solidAngleUnit})) REPRESENTATION_CONTEXT('',''))`,
  );

  // Geometry: corner (i, j, k) of the box, i/j/k in {0, 1}.
  const corner = (i, j, k) => [
    (origin[0] + i * size[0]) * scale,
    (origin[1] + j * size[1]) * scale,
    (origin[2] + k * size[2]) * scale,
  ];
  const vertexIds = new Map();
  const vertexOf = (c) => {
    const key = c.join(',');
    let v = vertexIds.get(key);
    if (!v) {
      v = { id: add(`VERTEX_POINT('',${point(corner(...c))})`), c };
      vertexIds.set(key, v);
    }
    return v;
  };
  const edges = new Map();
  /** The edge between two corners, created from the lower key to the higher one, and whether a->b runs along it. */
  const edgeOf = (a, b) => {
    const ka = a.join(','), kb = b.join(',');
    const [from, to] = ka < kb ? [a, b] : [b, a];
    const key = `${from.join(',')}|${to.join(',')}`;
    let e = edges.get(key);
    if (!e) {
      const p0 = corner(...from), p1 = corner(...to);
      const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
      const len = Math.hypot(...d);
      const line = add(`LINE('',${point(p0)},${add(`VECTOR('',${direction(d.map((x) => x / len))},${num(len)})`)})`);
      e = add(`EDGE_CURVE('',${vertexOf(from).id},${vertexOf(to).id},${line},.T.)`);
      edges.set(key, e);
    }
    return { id: e, forward: ka < kb };
  };

  const faces = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [0, 1]) {
      const n = [0, 0, 0];
      n[axis] = side ? 1 : -1;
      // u x v = n: (axis+1, axis+2) for the + side, swapped for the - side.
      let ua = (axis + 1) % 3, va = (axis + 2) % 3;
      if (!side) [ua, va] = [va, ua];
      const at = (u, v) => {
        const c = [0, 0, 0];
        c[axis] = side;
        c[ua] = u;
        c[va] = v;
        return c;
      };
      const loop = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
      const oriented = loop.map((a, i) => {
        const e = edgeOf(a, loop[(i + 1) % 4]);
        return add(`ORIENTED_EDGE('',*,*,${e.id},${e.forward ? '.T.' : '.F.'})`);
      });
      const edgeLoop = add(`EDGE_LOOP('',(${oriented.join(',')}))`);
      const bound = add(`FACE_OUTER_BOUND('',${edgeLoop},.T.)`);
      const ref = [0, 0, 0];
      ref[ua] = 1;
      const placement = add(`AXIS2_PLACEMENT_3D('',${point(corner(...loop[0]))},${direction(n)},${direction(ref)})`);
      const plane = add(`PLANE('',${placement})`);
      faces.push(add(`ADVANCED_FACE('',(${bound}),${plane},.T.)`));
    }
  }
  const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`);
  const solid = add(`MANIFOLD_SOLID_BREP('${name}',${shell})`);
  const axis = add(`AXIS2_PLACEMENT_3D('',${point([0, 0, 0])},${direction([0, 0, 1])},${direction([1, 0, 0])})`);
  const shapeRep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(${solid},${axis}),${context})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${defShape},${shapeRep})`);

  // Color: a surface style on the solid.
  if (color) {
    const rgb = add(`COLOUR_RGB('',${color.map(num).join(',')})`);
    const fillColor = add(`FILL_AREA_STYLE_COLOUR('',${rgb})`);
    const fill = add(`FILL_AREA_STYLE('',(${fillColor}))`);
    const fillArea = add(`SURFACE_STYLE_FILL_AREA(${fill})`);
    const sideStyle = add(`SURFACE_SIDE_STYLE('',(${fillArea}))`);
    const usage = add(`SURFACE_STYLE_USAGE(.BOTH.,${sideStyle})`);
    const assignment = add(`PRESENTATION_STYLE_ASSIGNMENT((${usage}))`);
    const styled = add(`STYLED_ITEM('color',(${assignment}),${solid})`);
    add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styled}),${context})`);
  }

  return [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('Kinetic test box'),'2;1');`,
    `FILE_NAME('box','2026-01-01T00:00:00',(''),(''),'Kinetic tests','Kinetic tests','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}

/** The default box's color as #rrggbb. */
export const BOX_COLOR_HEX = '#2a6fd6';

/** The fixture as bytes (what the reader takes). */
export function boxStepBytes(options) {
  return new TextEncoder().encode(boxStep(options));
}

if (process.argv[1] && process.argv[2] && /boxStep\.mjs$/.test(process.argv[1])) {
  writeFileSync(process.argv[2], boxStep());
  console.log(`wrote ${process.argv[2]}`);
}
