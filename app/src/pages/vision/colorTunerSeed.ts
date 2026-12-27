// The UI audit's made-up picture, tunables, and picks for the color tuner (dev builds only).
import type { TunableField } from '@shared/protocol';
import type { PixelRect, RgbaImage } from '../../lib/visionColor';

/** What the tuner shows in place of a robot; nothing is sent. */
export interface ColorTunerSeed {
  frame: RgbaImage;
  fields: TunableField[];
  picks: { x: number; y: number }[];
  roi: PixelRect;
}

/** A made-up camera picture: a dark wall, a gray floor, and yellow, blue, and red game pieces (red from orange to pink). */
function madeUpFrame(): RgbaImage {
  const w = 320;
  const h = 240;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#3c4046';
  ctx.fillRect(0, 100, w, h - 100);
  const oval = (x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  oval(70, 160, 34, 20, '#f0c81e');
  oval(160, 190, 30, 18, '#235ad7');
  const red = ctx.createLinearGradient(220, 0, 290, 0);
  red.addColorStop(0, '#d72814');
  red.addColorStop(1, '#d71e3c');
  oval(255, 150, 36, 22, red);
  const d = ctx.getImageData(0, 0, w, h);
  return { data: d.data, width: w, height: h };
}

function madeUpField(group: string, name: string, type: 'double[]' | 'int[]', value: number[], label: string): TunableField {
  return {
    id: `${group}.${name}`,
    group,
    name,
    className: `org.example.${group}`,
    type,
    value,
    defaultValue: value,
    saved: false,
    modified: false,
    fixedLength: value.length,
    label,
  };
}

/** Picks on the red piece, the region, and the tunables a robot with this pipeline would publish. */
export function madeUpSeed(): ColorTunerSeed {
  const g = 'ColorPipeline';
  const fields = [
    madeUpField(g, 'lower', 'double[]', [15, 100, 100], 'Lower HSV'),
    madeUpField(g, 'upper', 'double[]', [35, 255, 255], 'Upper HSV'),
    madeUpField(g, 'lowerRed', 'double[]', [170, 120, 70, 0], 'Lower red HSV'),
    madeUpField(g, 'upperRed', 'double[]', [180, 255, 255, 0], 'Upper red HSV'),
    madeUpField(g, 'roi', 'double[]', [-1, 1, 1, -1], 'Region of interest'),
    madeUpField(g, 'cropRect', 'int[]', [0, 0, 320, 240], 'Crop'),
  ];
  return { frame: madeUpFrame(), fields, picks: [{ x: 228, y: 150 }, { x: 255, y: 140 }, { x: 284, y: 152 }], roi: { x: 20, y: 96, width: 290, height: 134 } };
}
