// Colors computed for the field: label inks that stay readable on their background, and the trail's speed scale.

/**
 * [r, g, b] (0 to 255) of a CSS color written as #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), or rgba(); null for anything
 * else (named colors, hsl(), color-mix()). The alpha of #rgba and #rrggbbaa is dropped: readableInk returns an opaque
 * color, so only the color itself counts (FieldDraw and FTC Dashboard drawings send #rrggbbaa).
 */
export function rgbOf(c: string): [number, number, number] | null {
  const s = c.trim();
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = h.split('').map((ch) => ch + ch).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const f = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  return f ? [+f[1], +f[2], +f[3]] : null;
}

function luminance([r, g, b]: [number, number, number]): number {
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

const readableCache = new Map<string, string>();

/**
 * The color moved toward `ink` (the theme text color) just enough for `min`:1 contrast on `bg`, so a field drawing's
 * own label colors stay readable (WCAG AA) on the label chips in both themes. Unparseable colors become `ink`.
 */
export function readableInk(color: string, bg: string, ink: string, min = 4.5): string {
  const key = `${color}|${bg}|${ink}|${min}`;
  const hit = readableCache.get(key);
  if (hit) return hit;
  const c = rgbOf(color);
  const b = rgbOf(bg);
  const k = rgbOf(ink);
  let out = ink;
  if (c && b && k) {
    const lb = luminance(b);
    const ratio = (x: [number, number, number]) => {
      const l = luminance(x);
      return (Math.max(l, lb) + 0.05) / (Math.min(l, lb) + 0.05);
    };
    for (let i = 0; i <= 10; i++) {
      const f = i / 10;
      const m: [number, number, number] = [0, 1, 2].map((j) => Math.round(c[j] + (k[j] - c[j]) * f)) as [number, number, number];
      if (ratio(m) >= min || i === 10) {
        out = `rgb(${m[0]},${m[1]},${m[2]})`;
        break;
      }
    }
  }
  if (readableCache.size > 200) readableCache.clear();
  readableCache.set(key, out);
  return out;
}

/** Trail color for a speed (in/s): slow = purple/blue, fast = red. */
export function speedColor(speed: number, max: number): string {
  const f = Math.max(0, Math.min(1, speed / max));
  const hue = 265 - f * 265;
  // Paper needs a much darker trail to keep 3:1 on the light field tiles (26% lightness measures 3.67 or more).
  return document.documentElement.dataset.theme === 'light' ? `hsl(${hue}, 75%, 26%)` : `hsl(${hue}, 85%, 58%)`;
}
