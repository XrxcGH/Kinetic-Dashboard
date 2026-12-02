// Text helpers for the Controllers page and its exports (CONTROLLERS-SPEC section 4.6).  joinList is the app's one
// Oxford-comma join (lib/text.ts listText; tests/controllers/text.test.mjs proves it equals Intl.ListFormat en-US).
// Pure: node --test loads it.
import type { PadInput } from './types';
import { listText } from '../lib/text.ts';

/** "A", "A and LB", "A, LB, and RT". */
export function joinList(items: readonly string[]): string {
  return listText([...items]);
}

/** "0.4 s ago", "2 s ago", "1 min ago", "3 h ago". */
export function relTime(ms: number): string {
  const v = Math.max(0, Number.isFinite(ms) ? ms : 0);
  if (v < 1000) return `${(Math.floor(v / 100) / 10).toFixed(1)} s ago`;
  const s = Math.floor(v / 1000);
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

/** "0.73", "−0.98" (a real minus sign), always two decimals. */
export function fmtValue(v: number): string {
  const r = Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
  const t = Math.abs(r).toFixed(2);
  return r < 0 ? `−${t}` : t;
}

function stickText(name: string, x: number, y: number): string {
  // SDK y is negative when pushed up
  const dir = Math.abs(y) >= 0.5 && Math.abs(y) >= Math.abs(x) ? (y < 0 ? ' (up)' : ' (down)') : Math.abs(x) >= 0.5 ? (x < 0 ? ' (left)' : ' (right)') : '';
  return `${name} x ${fmtValue(x)} y ${fmtValue(y)}${dir}`;
}

/** "LS x 0.00 y −0.98 (up) · RS x 0.10 y 0.00 · LT 0.00 · RT 0.73" */
export function readoutLine(input: PadInput, names: { lt: string; rt: string } = { lt: 'LT', rt: 'RT' }): string {
  const { axes, triggers } = input;
  return [
    stickText('LS', axes.lx, axes.ly),
    stickText('RS', axes.rx, axes.ry),
    `${names.lt} ${fmtValue(triggers.lt)}`,
    `${names.rt} ${fmtValue(triggers.rt)}`,
  ].join(' · ');
}

/** "Pressed now: A, LB, and RT", or "Nothing pressed". */
export function pressedText(names: readonly string[]): string {
  return names.length ? `Pressed now: ${joinList(names)}` : 'Nothing pressed';
}

/** "Reverse intake (hold)", "INIT: Red alliance", "Drive (axis)": mode tags are text, never color (section 6.5). */
export function actionText(b: { action: string; mode: string; initOnly?: boolean }): string {
  const action = b.action.trim() || 'Unnamed action';
  const tag = b.mode === 'hold' || b.mode === 'toggle' || b.mode === 'axis' ? ` (${b.mode})` : '';
  return `${b.initOnly ? 'INIT: ' : ''}${action}${tag}`;
}
