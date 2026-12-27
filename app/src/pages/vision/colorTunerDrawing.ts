// Draws the color tuner's two pictures: the camera picture with its marks, and the mask.
import type { PixelRect } from '../../lib/visionColor';

type Point = { x: number; y: number };

/** The picture, the region (dimmed outside it), the picked places, and the crosses (the cursor and the region's first corner). */
export function drawPicture(c: HTMLCanvasElement, frame: ImageData, { box, picks, crosses }: { box: PixelRect | null; picks: readonly Point[]; crosses: readonly (Point | null)[] }): void {
  const fw = frame.width;
  const fh = frame.height;
  if (c.width !== fw || c.height !== fh) {
    c.width = fw;
    c.height = fh;
  }
  const ctx = c.getContext('2d');
  if (!ctx) return;
  ctx.putImageData(frame, 0, 0);
  if (box) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.rect(0, 0, fw, fh);
    ctx.rect(box.x, box.y, box.width, box.height);
    ctx.fill('evenodd');
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.width - 1, box.height - 1);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#fff';
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.width - 1, box.height - 1);
    ctx.restore();
  }
  for (const p of picks) {
    ctx.beginPath();
    ctx.arc(p.x + 0.5, p.y + 0.5, 4, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  for (const pt of crosses) {
    if (!pt) continue;
    ctx.save();
    for (const [w, col] of [
      [3, '#000'],
      [1.5, '#fff'],
    ] as const) {
      ctx.lineWidth = w;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.moveTo(pt.x - 8, pt.y + 0.5);
      ctx.lineTo(pt.x + 9, pt.y + 0.5);
      ctx.moveTo(pt.x + 0.5, pt.y - 8);
      ctx.lineTo(pt.x + 0.5, pt.y + 9);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** The mask in black and white; outside the region it is gray. */
export function drawMask(c: HTMLCanvasElement, mask: Uint8Array, fw: number, fh: number, region: PixelRect | null): void {
  if (c.width !== fw || c.height !== fh) {
    c.width = fw;
    c.height = fh;
  }
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const out = ctx.createImageData(fw, fh);
  const r = region ? { x0: region.x, y0: region.y, x1: region.x + region.width, y1: region.y + region.height } : null;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const p = y * fw + x;
      const inside = !r || (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1);
      const v = mask[p] ? 255 : inside ? 0 : 56;
      out.data[p * 4] = v;
      out.data[p * 4 + 1] = v;
      out.data[p * 4 + 2] = v;
      out.data[p * 4 + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
}
