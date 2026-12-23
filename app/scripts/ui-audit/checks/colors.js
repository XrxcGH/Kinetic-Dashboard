// Color helpers: parsing, compositing, the background behind an element, and contrast ratios.
// Colors: any CSS color string -> [r, g, b, a] through a 1x1 canvas (handles color-mix, oklch, color()).
const colorCanvas = document.createElement('canvas');
colorCanvas.width = colorCanvas.height = 1;
const cctx = colorCanvas.getContext('2d', { willReadFrequently: true });
const colorCache = new Map();
const rgba = (str) => {
  if (colorCache.has(str)) return colorCache.get(str);
  let out = null;
  if (str && str !== 'transparent' && !/^rgba\(0, 0, 0, 0\)$/.test(str)) {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(str);
    if (m) {
      let a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      out = [+m[1], +m[2], +m[3], a];
    } else {
      cctx.clearRect(0, 0, 1, 1);
      cctx.fillStyle = '#000';
      cctx.fillStyle = str;
      cctx.fillRect(0, 0, 1, 1);
      const d = cctx.getImageData(0, 0, 1, 1).data;
      out = [d[0], d[1], d[2], d[3] / 255];
    }
  } else out = [0, 0, 0, 0];
  colorCache.set(str, out);
  return out;
};
const over = (fg, bg) => {
  const a = fg[3];
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
};
const lum = (c) => {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
const ratio = (a, b) => {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const bgCache = new Map();
/** Effective background behind an element: composited ancestor backgrounds; null when an image/gradient is in the way. */
const bgOf = (el) => {
  if (bgCache.has(el)) return bgCache.get(el);
  const s = cs(el);
  let out;
  if (s.backgroundImage && s.backgroundImage !== 'none') out = null;
  else {
    const c = rgba(s.backgroundColor);
    const parent = el.parentElement;
    if (c[3] >= 0.99) out = c;
    else {
      const below = parent ? bgOf(parent) : [255, 255, 255, 1];
      out = below == null ? null : c[3] > 0 ? over(c, below) : below;
    }
  }
  bgCache.set(el, out);
  return out;
};
const opacityOf = (el) => {
  let o = 1;
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= px(cs(e).opacity) || (cs(e).opacity === '0' ? 0 : 1);
  return o;
};

/** Text that is not painted on purpose (color: transparent, as in the collapsed side menu's section titles). */
const inkless = (el) => {
  const s = cs(el);
  return rgba(s.color)[3] === 0 || rgba(s.webkitTextFillColor || s.color)[3] === 0 || opacityOf(el) < 0.05;
};
