// BIOBUZZ 2026-27 in 3D: Kinetic's own description of the field's heights and structures (ROBOT3D-SPEC §3 and §3c; item
// 8 plan S4, C6, C7). Pedro inches: origin at the red / audience inside corner of the perimeter (the polycarbonate face)
// at tile-top level, +x from the red wall toward blue, +y away from the audience, +z up.
//
// Dimensions only. Every number below was measured from FIRST's official field CAD in a read-only verification run and
// written down in `.claude/handoff/fieldcad/verified.md` ("verified.md" below) and `fieldcad/frame.md` ("frame.md").
// No mesh, geometry, or file from that CAD is used or shipped: FIRST publishes the CAD without a license (HANDOFF §0).
// Each block cites the table row it came from. Where verified.md has no number (HIVE uprights and braces, flower bases,
// axle sizes), the block leaves the part out instead of guessing; `field/3d/fieldModel.ts` lists those in its notes.
//
// The 2D drawing (`biobuzz2026.ts`) does not change (plan C7); `fieldModel.ts` turns this data into primitives, and
// tests/robot3d/fieldModel.test.mjs checks every footprint against its 2D op.
import type { Field3dPreset } from '../3d/fieldModel.ts';

export const BIOBUZZ_2026_3D: Field3dPreset = {
  presetId: 'biobuzz-2026',
  // verified.md "Field inner size": 141.348 between the polycarbonate faces.
  size: 141.348,

  // verified.md "Tiles" and "Field inner size": tile top z 0, bottom -0.589; the tiles end at the rail faces 0.089 /
  // 141.259; seam centers as listed (the CAD's 0.81 in gap at each seam is a modeling detail and is not drawn).
  tiles: {
    topZ: 0,
    thickness: 0.589,
    inset: 0.089,
    seams: [23.67, 47.172, 70.674, 94.176, 117.678],
    source: 'verified.md: Tiles; Field inner size',
  },

  // verified.md "Wall heights above the tile" and "Field inner size"; frame.md Evidence 1 (rails start at the floor,
  // z -0.589). The rails at the floor and the top stand 0.089 in proud of the polycarbonate.
  perimeter: {
    floorZ: -0.589,
    railInset: 0.089,
    polycarbonateZ: [0.09, 10.965],
    topRailZ: 11.644,
    pinsZ: 12.707,
    outerOffset: 1.08,
    source: 'verified.md: Wall heights above the tile; frame.md: Evidence 1',
  },

  // verified.md "HIVE frame bbox", "Foot bars", "Top bar", "HIVE axles"; frame.md Notes "HIVE state" (axles parallel to
  // +x, both cells of a see-saw turn about the same axle).
  hive: {
    frameBox: { min: [45.935, 51.198, 0], max: [95.427, 90.15, 44.31] },
    footBars: [
      { id: 'hive.foot.red', min: [45.941, 51.202, 0], max: [47.924, 90.146, 2.148] },
      { id: 'hive.foot.blue', min: [93.424, 51.202, 0], max: [95.407, 90.146, 2.148] },
    ],
    topBar: { id: 'hive.topBar', min: [58.681, 70.174, 40.95], max: [82.681, 71.174, 41.95] },
    axles: [
      { alliance: 'red', at: [57.931, 70.674, 43.95], axis: [1, 0, 0] },
      { alliance: 'blue', at: [83.431, 70.674, 43.95], axis: [1, 0, 0] },
    ],
    source: 'verified.md: HIVE frame bbox, Foot bars, Top bar, HIVE axles; frame.md: Notes (HIVE state)',
  },

  // verified.md rows red1, red2, blue1, blue2 (boxes, plates, normals, opening normals, centroids) and "CAD state"
  // (match start: red1 and blue2 UP, red2 and blue1 DOWN). Tag ids per cell: manual 9.9, as quoted in verified.md.
  // The boxes are the cells' axis-aligned bounds in the match-start state (each cell is tilted 30 degrees about its
  // axle, frame.md Notes).
  cells: [
    {
      id: 'red1', alliance: 'red', side: 'audience', state: 'up', tagIds: [34, 35, 36, 37],
      box: { min: [47.402, 50.61, 43.955], max: [68.463, 69.052, 66.012] },
      plate: { center: [57.932, 57.787, 49.666], normal: [0, -0.5, -0.866] },
      openingNormal: [0, -0.866, 0.5],
      openingCentroid: [57.932, 54.268, 58.347],
      centroidSource: 'verified.md: red1 row (area centroid at the rim)',
      source: 'verified.md: red1, audience, UP, tags 34-37',
    },
    {
      id: 'red2', alliance: 'red', side: 'far', state: 'down', tagIds: [30, 31, 32, 33],
      box: { min: [47.402, 73.394, 30.652], max: [68.463, 95.798, 50.564] },
      plate: { center: [57.932, 82.068, 35.647], normal: [0, -0.5, -0.866] },
      openingNormal: [0, 0.866, -0.5],
      openingCentroid: [57.932, 91.344, 36.938],
      centroidSource: 'verified.md: red2 row',
      source: 'verified.md: red2, far, DOWN, tags 30-33',
    },
    {
      id: 'blue1', alliance: 'blue', side: 'audience', state: 'down', tagIds: [38, 39, 40, 41],
      box: { min: [72.837, 45.55, 30.652], max: [94.028, 67.954, 50.564] },
      plate: { center: [83.432, 59.28, 35.647], normal: [0, 0.5, -0.866] },
      openingNormal: [0, -0.866, -0.5],
      // verified.md gives no blue1 centroid. This is the blue1 plate center plus red2's centroid-minus-plate offset
      // (0, 9.276, 1.291) turned by the field's half turn, (0, -9.276, 1.291): arithmetic on measured numbers only.
      openingCentroid: [83.432, 50.004, 36.938],
      centroidSource: 'derived: blue1 plate + red2 offset, half turn (verified.md gives no blue1 centroid)',
      source: 'verified.md: blue1, audience, DOWN, tags 38-41',
    },
    {
      id: 'blue2', alliance: 'blue', side: 'far', state: 'up', tagIds: [42, 43, 44, 45],
      box: { min: [72.837, 72.296, 43.955], max: [94.028, 90.738, 66.012] },
      plate: { center: [83.432, 83.561, 49.666], normal: [0, 0.5, -0.866] },
      openingNormal: [0, 0.866, 0.5],
      openingCentroid: [83.432, 87.081, 58.344],
      centroidSource: 'verified.md: blue2 row',
      source: 'verified.md: blue2, far, UP, tags 42-45',
    },
  ],

  // verified.md "Tag plates" and frame.md Notes: one flat white sticker per cell, 17 x 5 x 0.01 in, no per-tag geometry.
  sticker: { widthIn: 17, heightIn: 5, thicknessIn: 0.01, source: 'verified.md: Tag plates; frame.md: Notes (no individual tags)' },

  // verified.md "What each consumer should take" and finding 4: tag centers = plate center + the SDK offsets
  // {-6.5, -2.75, 2.75, 6.5} along the sticker; tags are 3.25 in. The id order along the sticker is not in the CAD;
  // fieldModel.ts runs the ids left to right as seen facing each cell's opening (stickerRightAxis).
  tags: {
    sizeIn: 3.25,
    offsetsIn: [-6.5, -2.75, 2.75, 6.5],
    orderNote: 'The tag order on the sticker has not been checked on a real field yet',
    source: 'verified.md: consumer notes (3D tool) and finding 4 (SDK offsets, 3.25 in tags)',
  },

  // verified.md "Flowers (pipe-stack center)": centers, pipes z 4.254 to 21.254, top 22.784. The pipe radius is not in
  // verified.md; 1.4 in is the radius of the 2D drawing's flower circle (biobuzz2026.ts), so the two views agree.
  flowers: {
    centers: [
      { id: 'flower.redWall', wall: 'red', at: [2.632, 47.282] },
      { id: 'flower.farWall', wall: 'far', at: [47.282, 138.716] },
      { id: 'flower.blueWall', wall: 'blue', at: [138.716, 94.066] },
      { id: 'flower.audienceWall', wall: 'audience', at: [94.066, 2.632] },
    ],
    pipeZ: [4.254, 21.254],
    topZ: 22.784,
    radiusIn: 1.4,
    source: 'verified.md: Flowers (pipe-stack center); radius from the 2D preset circle',
  },

  // Floor tape, 1 in wide strips on the tile top (z 0) or, outside the walls, on the floor (z -0.589).
  // LOADING ZONE: verified.md finding 3 (red strips; blue is the exact half-turn image, x 129.775-140.775,
  // y 24.075-46.767). GARDEN: verified.md "Red GARDEN double strip" (2 in wide). Alliance areas: verified.md
  // "Alliance-area tape" outline and frame.md Evidence 6 (the 94.82 in strip at the outer edge, the 54 in strips along x).
  tape: [
    { id: 'tape.loading.red.near', alliance: 'red', min: [0.573, 94.581], max: [11.573, 95.581], z: 0, source: 'verified.md: finding 3' },
    { id: 'tape.loading.red.side', alliance: 'red', min: [10.573, 95.581], max: [11.573, 116.273], z: 0, source: 'verified.md: finding 3' },
    { id: 'tape.loading.red.far', alliance: 'red', min: [0.573, 116.273], max: [11.573, 117.273], z: 0, source: 'verified.md: finding 3' },
    { id: 'tape.loading.blue.near', alliance: 'blue', min: [129.775, 24.075], max: [140.775, 25.075], z: 0, source: 'verified.md: finding 3 (half-turn image)' },
    { id: 'tape.loading.blue.side', alliance: 'blue', min: [129.775, 25.075], max: [130.775, 45.767], z: 0, source: 'verified.md: finding 3 (half-turn image)' },
    { id: 'tape.loading.blue.far', alliance: 'blue', min: [129.775, 45.767], max: [140.775, 46.767], z: 0, source: 'verified.md: finding 3 (half-turn image)' },
    { id: 'tape.garden.red', alliance: 'red', min: [0.573, 0.573], max: [23.265, 2.573], z: 0, source: 'verified.md: Red GARDEN double strip' },
    { id: 'tape.garden.blue', alliance: 'blue', min: [118.083, 138.775], max: [140.775, 140.775], z: 0, source: 'verified.md: Red GARDEN double strip (Blue)' },
    { id: 'tape.allianceArea.red.near', alliance: 'red', min: [-54.976, 22.264], max: [-0.976, 23.264], z: -0.589, source: 'verified.md: Alliance-area tape; frame.md: Evidence 6' },
    { id: 'tape.allianceArea.red.outer', alliance: 'red', min: [-54.976, 23.264], max: [-53.976, 118.084], z: -0.589, source: 'verified.md: Alliance-area tape; frame.md: Evidence 6' },
    { id: 'tape.allianceArea.red.far', alliance: 'red', min: [-54.976, 118.084], max: [-0.976, 119.084], z: -0.589, source: 'verified.md: Alliance-area tape; frame.md: Evidence 6' },
    { id: 'tape.allianceArea.blue.near', alliance: 'blue', min: [142.324, 22.264], max: [196.324, 23.264], z: -0.589, source: 'verified.md: Alliance-area tape; frame.md: Evidence 6' },
    { id: 'tape.allianceArea.blue.outer', alliance: 'blue', min: [195.324, 23.264], max: [196.324, 118.084], z: -0.589, source: 'verified.md: Alliance-area tape; frame.md: Evidence 6' },
    { id: 'tape.allianceArea.blue.far', alliance: 'blue', min: [142.324, 118.084], max: [196.324, 119.084], z: -0.589, source: 'verified.md: Alliance-area tape; frame.md: Evidence 6' },
  ],

  // ROBOT3D-SPEC §3c (download page, version) and frame.md "Converting to the Kinetic Pedro frame". Used only by the
  // local "Import official field CAD" step (item 8 S29) to place a user's own import; Kinetic never ships the CAD.
  officialCad: {
    downloadUrl: 'https://ftc-resources.firstinspires.org/ftc/field/field-cad-step',
    version: 'v26-27.2',
    units: 'inch',
    halfSize: 70.674,
    map: 'px = X + 70.674, py = 70.674 - Z, pz = Y; directions (NX, -NZ, NY)',
    source: 'ROBOT3D-SPEC §3c; frame.md: Converting to the Kinetic Pedro frame',
  },
};
