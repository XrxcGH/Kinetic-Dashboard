// Injected into every page the UI audit opens, before the app's own scripts (page.evaluateOnNewDocument).
// It is a plain function source: browser.mjs calls it with the combo's settings as its single argument.
//   1. Seeds localStorage with the combo (theme, UI scale, theme colors, robot address, optional pages shown, and any
//      app settings in cfg.appSettings, such as the team number or textInputSendButton).  cfg.colors is the theme
//      ({ preset } or { preset: 'custom', primary, accent, linkAccent }); it is written as the `themeColors` app setting
//      and the legacy `accentColor` is removed, so the combo shows exactly that theme (none: the Iris default).
//   2. Turns on the canvas registry (globalThis.__kineticAudit) and records EVERY canvas label, small filled mark
//      (dots, badges, arrowheads), and stroked line into globalThis.__kineticCanvasText, the same registry the app's
//      own semantic hooks (src/lib/canvasAudit.ts) write to.  So canvases the app does not hook are audited too.
//   3. Keeps Vite's hot-reload socket from reloading the page while files are edited mid-run.
//   4. Turns transitions and animations off so every measurement sees the final layout.
function __kineticAuditPrelude(cfg) {
  // ---------------------------------------------------------------------------------------------- 1. settings
  try {
    const ls = window.localStorage;
    const merge = (key, patch) => {
      let cur = {};
      try {
        cur = JSON.parse(ls.getItem(key) || '{}') || {};
      } catch {
        cur = {};
      }
      const next = { ...cur, ...patch };
      for (const k of Object.keys(patch)) if (patch[k] === null) delete next[k];
      ls.setItem(key, JSON.stringify(next));
    };
    ls.setItem('kinetic.theme', cfg.theme);
    ls.setItem('kinetic.uiScale', String(cfg.scale));
    ls.setItem('kinetic.connection', JSON.stringify({ host: cfg.host, port: cfg.port }));
    const colors = cfg.colors && typeof cfg.colors === 'object' && typeof cfg.colors.preset === 'string' ? cfg.colors : null;
    merge('kinetic.appSettings', {
      accentColor: null,
      themeColors: colors
        ? { preset: colors.preset, primary: colors.primary || '', accent: colors.accent || '', linkAccent: colors.linkAccent === true, from: colors.from || 'iris' }
        : null,
    });
    // Any other app settings (the browser build keeps them in kinetic.appSettings; lib/appSettings.ts reads it at
    // start-up), merged the same way: a key set to null is removed, so the app uses its default.  Seeded on every
    // load, so a reload keeps the combo's settings.
    if (cfg.appSettings && typeof cfg.appSettings === 'object' && !Array.isArray(cfg.appSettings)) merge('kinetic.appSettings', cfg.appSettings);
    if (cfg.showPages && cfg.showPages.length) merge('kinetic.pageVisibility', Object.fromEntries(cfg.showPages.map((id) => [id, 'show'])));
    // A Dashboard tab the audit asked for before a reload (visits/dashboard.mjs visitTextInput): added to the saved layout here,
    // before the app reads it, so a layout save on unload cannot undo it.
    try {
      const ss = window.sessionStorage;
      const addTab = ss.getItem('kinetic.__auditAddTab');
      if (addTab) {
        ss.removeItem('kinetic.__auditAddTab');
        const tab = JSON.parse(addTab);
        // The layout the app will load: kinetic.layoutName, else 'Default' (DEFAULT_LAYOUT_NAME in
        // src/dashboard/layoutRev.ts).  A profile from before that rename still has only 'default', which the app
        // renames to 'Default' on load, so the tab goes there and moves with it.
        const named = ls.getItem('kinetic.layoutName');
        let key = `kinetic.layout.${named || 'Default'}`;
        if (ls.getItem(key) == null && (!named || named === 'Default') && ls.getItem('kinetic.layout.default') != null) key = 'kinetic.layout.default';
        const layout = JSON.parse(ls.getItem(key) || 'null');
        if (tab && tab.id && layout && Array.isArray(layout.tabs)) {
          layout.tabs = layout.tabs.filter((t) => t && t.id !== tab.id).concat(tab);
          ls.setItem(key, JSON.stringify(layout));
        }
      }
    } catch {
      /* a bad request: the audit reports the missing tab */
    }
    if (!ls.getItem('kinetic.__auditSeeded')) {
      ls.setItem('kinetic.navCollapsed', '0');
      if (cfg.startPage) ls.setItem('kinetic.page', cfg.startPage);
      ls.setItem('kinetic.__auditSeeded', '1');
    }
  } catch {
    /* storage blocked: the app falls back to defaults */
  }

  // ---------------------------------------------------------------------------------------------- 2. canvas registry
  const G = globalThis;
  G.__kineticAudit = true;
  const CAP = 6000;
  const reg = () => (G.__kineticCanvasText ??= {});
  const entry = (ctx) => {
    const c = ctx && ctx.canvas;
    if (!c || !c.dataset) return null;
    if (c.dataset.kineticExport) return null; // detached PNG export canvas: never on screen
    let id = c.dataset.auditId;
    if (!id) id = c.dataset.auditId = `c${(G.__kineticCanvasSeq = (G.__kineticCanvasSeq ?? 0) + 1)}`;
    const r = reg();
    const e = (r[id] ??= { id, w: c.width, h: c.height, items: [] });
    e.w = c.width;
    e.h = c.height;
    if (e.items.length > CAP) e.items = [];
    return e;
  };
  const P = CanvasRenderingContext2D.prototype;
  const T = (ctx, x, y) => {
    const m = ctx.getTransform();
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  };
  const scaleOf = (ctx) => {
    const m = ctx.getTransform();
    return Math.hypot(m.a, m.b) || 1;
  };
  const paths = new WeakMap();
  const fresh = () => ({ segs: [], arcs: [], rects: [], cur: null, start: null, n: 0 });
  const path = (ctx) => {
    let p = paths.get(ctx);
    if (!p) paths.set(ctx, (p = fresh()));
    return p;
  };
  const wrap = (name, fn) => {
    const orig = P[name];
    if (typeof orig !== 'function') return;
    P[name] = function (...args) {
      try {
        fn(this, ...args);
      } catch {
        /* never break drawing */
      }
      return orig.apply(this, args);
    };
  };
  const wrapAfter = (name, fn) => {
    const orig = P[name];
    if (typeof orig !== 'function') return;
    P[name] = function (...args) {
      const out = orig.apply(this, args);
      try {
        fn(this, ...args);
      } catch {
        /* never break drawing */
      }
      return out;
    };
  };
  const rectPts = (ctx, x, y, w, h) => [T(ctx, x, y), T(ctx, x + w, y), T(ctx, x + w, y + h), T(ctx, x, y + h)];
  const bboxOf = (pts) => {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };

  wrap('beginPath', (ctx) => paths.set(ctx, fresh()));
  wrap('moveTo', (ctx, x, y) => {
    const p = path(ctx);
    p.cur = p.start = T(ctx, x, y);
  });
  const lineish = (ctx, x, y) => {
    const p = path(ctx);
    const q = T(ctx, x, y);
    if (p.cur) p.segs.push([p.cur[0], p.cur[1], q[0], q[1]]);
    else p.start = q;
    p.cur = q;
  };
  wrap('lineTo', lineish);
  wrap('quadraticCurveTo', (ctx, cx, cy, x, y) => lineish(ctx, x, y));
  wrap('bezierCurveTo', (ctx, a, b, c, d, x, y) => lineish(ctx, x, y));
  wrap('closePath', (ctx) => {
    const p = path(ctx);
    if (p.cur && p.start && (p.cur[0] !== p.start[0] || p.cur[1] !== p.start[1])) p.segs.push([p.cur[0], p.cur[1], p.start[0], p.start[1]]);
    p.cur = p.start;
  });
  wrap('arc', (ctx, x, y, r) => {
    const p = path(ctx);
    const [cx, cy] = T(ctx, x, y);
    p.arcs.push([cx, cy, Math.abs(r) * scaleOf(ctx)]);
    p.cur = null;
  });
  wrap('ellipse', (ctx, x, y, rx, ry) => {
    const p = path(ctx);
    const [cx, cy] = T(ctx, x, y);
    p.arcs.push([cx, cy, Math.max(Math.abs(rx), Math.abs(ry)) * scaleOf(ctx)]);
    p.cur = null;
  });
  wrap('rect', (ctx, x, y, w, h) => path(ctx).rects.push(rectPts(ctx, x, y, w, h)));
  wrap('roundRect', (ctx, x, y, w, h) => path(ctx).rects.push(rectPts(ctx, x, y, w, h)));

  // Opacity of the current fill (globalAlpha x the fill color's alpha; gradients and patterns count as see-through).
  const fillAlpha = (ctx) => {
    const f = ctx.fillStyle;
    let a = 1;
    if (typeof f !== 'string') a = 0.5;
    else if (f.startsWith('rgba')) a = parseFloat((/,\s*([\d.]+)\s*\)$/.exec(f) || [])[1] ?? '1');
    else if (f === 'transparent') a = 0;
    return a * ctx.globalAlpha;
  };
  // Marks: every filled shape, with its bounding box and opacity.  The audit treats small ones as dots, badges, and
  // arrowheads, and opaque ones as backgrounds that hide whatever was drawn under them.
  wrapAfter('fill', (ctx, arg) => {
    if (arg && typeof arg === 'object') return; // fill(Path2D): shape unknown
    const p = path(ctx);
    const e = entry(ctx);
    if (!e) return;
    const a = fillAlpha(ctx);
    for (const [cx, cy, r] of p.arcs) e.items.push({ kind: 'fill', src: 'probe', a, x: cx - r, y: cy - r, w: 2 * r, h: 2 * r });
    for (const pts of p.rects) e.items.push({ kind: 'fill', src: 'probe', a, ...bboxOf(pts) });
    if (p.segs.length >= 2) {
      const pts = [];
      for (const s of p.segs) pts.push([s[0], s[1]], [s[2], s[3]]);
      e.items.push({ kind: 'fill', src: 'probe', a, ...bboxOf(pts) });
    }
  });
  // Structure lines: every stroked segment (rectangles as their four sides).
  wrapAfter('stroke', (ctx, arg) => {
    if (arg && typeof arg === 'object') return;
    const p = path(ctx);
    const e = entry(ctx);
    if (!e) return;
    const push = (x, y, x2, y2) => e.items.push({ kind: 'seg', src: 'probe', x, y, x2, y2, w: 0, h: 0, lw: ctx.lineWidth * scaleOf(ctx) });
    for (const s of p.segs) push(s[0], s[1], s[2], s[3]);
    for (const pts of p.rects) for (let i = 0; i < 4; i++) push(pts[i][0], pts[i][1], pts[(i + 1) % 4][0], pts[(i + 1) % 4][1]);
  });
  wrapAfter('strokeRect', (ctx, x, y, w, h) => {
    const e = entry(ctx);
    if (!e) return;
    const pts = rectPts(ctx, x, y, w, h);
    for (let i = 0; i < 4; i++) e.items.push({ kind: 'seg', src: 'probe', x: pts[i][0], y: pts[i][1], x2: pts[(i + 1) % 4][0], y2: pts[(i + 1) % 4][1], w: 0, h: 0 });
  });
  const covers = (ctx, x, y, w, h) => {
    const b = bboxOf(rectPts(ctx, x, y, w, h));
    return b.x <= 1 && b.y <= 1 && b.w >= ctx.canvas.width - 2 && b.h >= ctx.canvas.height - 2;
  };
  // A full clear (or a full opaque fill) starts a new frame for that canvas.
  wrap('clearRect', (ctx, x, y, w, h) => {
    if (covers(ctx, x, y, w, h)) {
      const e = entry(ctx);
      if (e) e.items = [];
    }
  });
  wrap('fillRect', (ctx, x, y, w, h) => {
    if (covers(ctx, x, y, w, h)) {
      const e = entry(ctx);
      if (e) e.items = [];
      return;
    }
    const e = entry(ctx);
    if (e) e.items.push({ kind: 'fill', src: 'probe', a: fillAlpha(ctx), ...bboxOf(rectPts(ctx, x, y, w, h)) });
  });
  const textHook = (ctx, text, x, y) => {
    text = String(text ?? '');
    if (!text.trim()) return;
    const e = entry(ctx);
    if (!e) return;
    const mt = ctx.measureText(text);
    const box = bboxOf(rectPts(ctx, x - mt.actualBoundingBoxLeft, y - mt.actualBoundingBoxAscent, mt.actualBoundingBoxLeft + mt.actualBoundingBoxRight, mt.actualBoundingBoxAscent + mt.actualBoundingBoxDescent));
    const px = (parseFloat((/(\d+(?:\.\d+)?)px/.exec(ctx.font) || [])[1] || '0') || 0) * scaleOf(ctx);
    // strokeText + fillText of the same label (an outline under the fill) is one label
    const last = e.items[e.items.length - 1];
    if (last && last.kind === 'text' && last.text === text && Math.abs(last.x - box.x) < 1 && Math.abs(last.y - box.y) < 1) return;
    e.items.push({ kind: 'text', src: 'probe', text, px, ...box });
  };
  wrap('fillText', textHook);
  wrap('strokeText', textHook);

  // ---------------------------------------------------------------------------------------------- 3. no hot reload
  const NativeWS = window.WebSocket;
  const basePort = String(cfg.basePort || '');
  function AuditWebSocket(url, protocols) {
    const u = String(url);
    const hmr = protocols === 'vite-hmr' || (Array.isArray(protocols) && protocols.includes('vite-hmr')) || (basePort && new URL(u, location.href).port === basePort);
    if (!hmr) return protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
    // A socket that never opens and never closes: Vite's client stays quiet (no reload, no polling).
    const fake = new EventTarget();
    Object.assign(fake, { url: u, readyState: 0, protocol: '', send() {}, close() {}, onopen: null, onclose: null, onmessage: null, onerror: null });
    return fake;
  }
  AuditWebSocket.prototype = NativeWS.prototype;
  Object.assign(AuditWebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.WebSocket = AuditWebSocket;

  // ---------------------------------------------------------------------------------------------- 4. no motion
  const addStyle = () => {
    if (document.getElementById('__kinetic_audit_style')) return;
    const s = document.createElement('style');
    s.id = '__kinetic_audit_style';
    s.textContent =
      '*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:0s!important;animation-delay:0s!important;caret-color:transparent!important}';
    (document.head || document.documentElement).appendChild(s);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addStyle);
  else addStyle();
}
