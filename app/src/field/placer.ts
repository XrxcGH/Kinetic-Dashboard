// The one label layout of a frame. Every layer registers what it draws (lines, dots, footprints, opaque boxes) and asks
// for its labels with a priority; the placer puts each label at the best free spot near its anchor (or drops it), so
// tile letters, field text, robot labels, and route badges never collide.
//
// Labels do not jump while a robot drives: what stands still is placed first and without looking at what moves (the
// layers of moving things register with placer.moving on), then the labels of the moving things find room between
// them, and a label with a `key` keeps the spot it had until that spot is taken or another is clearly better.
import type { Cands } from './labelCands';

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A circle (center and radius, CSS px). */
export interface Circle {
  x: number;
  y: number;
  r: number;
}

/** A label for the placer: a w x h box tried at each candidate corner, best first. */
export interface LabelSpec {
  /**
   * Placement order: higher first (axes 46, badges 60, field text 30, tiles 10), after which the labels of the moving
   * things (Placer.moving) are placed the same way (robot label 100).
   */
  prio: number;
  w: number;
  h: number;
  /** Candidate top-left corners, best first. */
  cands: readonly (readonly [number, number])[];
  /** A round badge of diameter w: collides as a circle. */
  round?: boolean;
  /** Font size (px) of the text: two labels on one line keep one em apart (same group) or two em (other groups). */
  em?: number;
  group?: string;
  /** The text inside the box (offsets from the box), for that spacing rule; default the whole box. */
  text?: BoxRect;
  /** Cost of each line under the text (a weight-1 structure line). Default 0.5. */
  lineCost?: number;
  /** Multiplier for soft areas (robot footprints) under the box. Default 1; 0 = they do not matter. */
  softCost?: number;
  /** The label is dropped when its best spot costs more than this. Default 4. */
  maxCost?: number;
  /** Never dropped: when no candidate is free it goes to the least crowded one. */
  keep?: boolean;
  /** A leader line from this point to the box center: it must not cross a label placed before. */
  leader?: readonly [number, number];
  /** Only the first this many candidates have the leader (default all): a spot past them draws none, so it crosses nothing. */
  leaderCands?: number;
  /** The leader is drawn from the box's nearest edge, and only when that is more than this far (px) from the point. */
  leaderFrom?: number;
  /** Names a label from frame to frame: it keeps its spot (the same candidate) while that is free and not much worse. */
  key?: string;
  /** Draws the label in its box; `crossed`: a line runs under the text, so it needs its chip. */
  draw(box: BoxRect, crossed: boolean): void;
  /** Where the label went (null: dropped). */
  placed?(box: BoxRect | null): void;
}

const OB_BOX = 0; // placed label or opaque box (hard)
const OB_CIRCLE = 1; // dot, badge, shape (hard)
const OB_SEG = 2; // drawn line (cost)
const OB_SOFT = 3; // footprint (cost)

interface Ob {
  k: number;
  // bounds (all kinds)
  x: number;
  y: number;
  w: number;
  h: number;
  /** circle/soft radius; box: padding labels keep from it */
  r: number;
  /** seg/soft weight */
  wt: number;
  // seg end points
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  // label text (box only; em 0 = no spacing rule)
  em: number;
  group: string;
  tx: number;
  ty: number;
  tw: number;
  th: number;
  /** a placed label (box or round badge): leader lines must not cross it */
  lab: boolean;
  /** registered while Placer.moving was on: labels of things that stand still take no notice of it */
  mv: boolean;
  stamp: number;
}

function ob(k: number, x: number, y: number, w: number, h: number): Ob {
  return { k, x, y, w, h, r: 0, wt: 1, x0: 0, y0: 0, x1: 0, y1: 0, em: 0, group: '', tx: 0, ty: 0, tw: 0, th: 0, lab: false, mv: false, stamp: 0 };
}

/** Distance from (px, py) to the segment (x0, y0)-(x1, y1). */
function distToSeg(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l2)) : 0;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

const CELL = 48;
/** How far around a candidate the placer looks (covers the two-em spacing rule of 11 px text). */
const REACH = 26;
/** Preference cost per candidate rank (a later candidate wins only when it is clearly better). */
const RANK = 0.12;
/** How much worse than the best spot the last frame's spot may be before a label with a key leaves it. */
const STAY = 1.5;
/** The same for the label of a moving thing: what it passes comes and goes, so it holds on longer. */
const STAY_MOVING = 3;

/** Liang-Barsky: does the segment touch the rectangle?  (No arrays: it runs for every line near every candidate.) */
function segHitsRect(x0: number, y0: number, x1: number, y1: number, l: number, t: number, r: number, b: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let u0 = 0;
  let u1 = 1;
  // the four clip edges in the order left, right, top, bottom: p = -dx, dx, -dy, dy and q = x0 - l, r - x0, y0 - t, b - y0
  for (let i = 0; i < 4; i++) {
    const p = i === 0 ? -dx : i === 1 ? dx : i === 2 ? -dy : dy;
    const q = i === 0 ? x0 - l : i === 1 ? r - x0 : i === 2 ? y0 - t : b - y0;
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const u = q / p;
      if (p < 0) {
        if (u > u1) return false;
        if (u > u0) u0 = u;
      } else {
        if (u < u0) return false;
        if (u < u1) u1 = u;
      }
    }
  }
  return true;
}

function distToRect(px: number, py: number, x: number, y: number, w: number, h: number): number {
  const nx = Math.max(x, Math.min(px, x + w));
  const ny = Math.max(y, Math.min(py, y + h));
  return Math.hypot(nx - px, ny - py);
}

/** A label the placer placed, for the parity check: its box and, when drawn as a chip, its text. */
export interface PlacedBox {
  /** The audit name of the chip (drawChipText's src), else the label's group. */
  src: string;
  /** The chip's text ('' for a label drawn without drawChipText, such as a route badge). */
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Dev builds keep the placed labels (Placer.placedBoxes); production keeps nothing. */
const RECORD_PLACED = import.meta.env.DEV;
/** The record of the label being drawn right now: drawChipText fills in its text and src. */
let drawingRecord: PlacedBox | null = null;

/** Notes a chip's text and audit name on the record of the label being drawn (its first chip only). */
export function recordChipText(text: string, src: string) {
  if (drawingRecord && !drawingRecord.text) {
    drawingRecord.text = text;
    drawingRecord.src = src;
  }
}

/**
 * The label layout of one frame. Layers register what they draw (line, path, block, box, soft) and ask for labels
 * (label); a placer made with { deferred: true } places and draws the labels at flush(), highest priority first, after
 * every layer has registered its shapes; otherwise each label is placed and drawn at once (in call order). A uniform
 * grid keeps the lookups cheap: this runs every animation frame.
 *
 * A widget that draws every frame keeps one placer and calls reset(w, h) at the start of each frame: the grid, the
 * obstacle records, the label queue, and the candidate lists from list() are reused, so a steady frame allocates almost
 * nothing here.
 */
export class Placer {
  readonly deferred: boolean;
  /** On while a layer registers things that move (robots, their trails, the preview robot) and their labels. */
  moving = false;
  /** Where drawField's axis letters go, beside their arrow tips (placed at the flush): the legend keeps off them. */
  readonly axisLetters: BoxRect[] = [];
  /** The candidate each keyed label took in the last frame, and in this one. */
  private last = new Map<string, number>();
  private next = new Map<string, number>();
  private cols = 1;
  private rowsN = 1;
  /** Grid cells: the obstacles in cell i are grid[i][0 .. cnt[i] - 1] (entries past the count are stale). */
  private readonly grid: Ob[][] = [];
  private cnt = new Int32Array(0);
  /** Obstacle records, reused frame to frame: obs[0 .. obN - 1] are in use. */
  private readonly obs: Ob[] = [];
  private obN = 0;
  /** Candidate lists handed out by list() this frame. */
  private readonly lists: Cands[] = [];
  private listN = 0;
  /** Scratch: the obstacles near the box asked last (gather). */
  private readonly hits: Ob[] = [];
  private stamp = 1;
  /** Queued labels, highest priority first (in call order within a priority): queue[0 .. qN - 1]. */
  private readonly queue: (LabelSpec | undefined)[] = [];
  /** Whether queue[i] is the label of a moving thing (those come after all the others). */
  private readonly queueMv: boolean[] = [];
  private qN = 0;
  private readonly post: ((() => void) | undefined)[] = [];
  private postN = 0;
  private flushing = false;
  /** Dev builds: every label placed since the last reset (placedBoxes). */
  private readonly placed: PlacedBox[] = [];
  // evaluate()'s result (fields, not an object per candidate)
  private evHard = 0;
  /** Of evHard: the spot covers a label placed before, a badge, or an opaque box (not just near one, or on a mark). */
  private evCover = 0;
  private evCost = 0;
  private evCrossed = false;
  /** Canvas size in CSS px (set by the constructor and reset). */
  w: number;
  h: number;

  constructor(w: number, h: number, opts: { deferred?: boolean } = {}) {
    this.deferred = !!opts.deferred;
    this.w = w;
    this.h = h;
    this.reset(w, h);
  }

  /** Starts a new frame of w x h CSS px: forgets every obstacle, label, and candidate list of the last one. */
  reset(w: number, h: number): this {
    // a new size moves everything: no spot is worth keeping
    if (w !== this.w || h !== this.h) this.next.clear();
    const kept = this.next;
    this.next = this.last;
    this.next.clear();
    this.last = kept;
    this.moving = false;
    this.axisLetters.length = 0;
    this.w = w;
    this.h = h;
    this.cols = Math.max(1, Math.ceil(w / CELL));
    this.rowsN = Math.max(1, Math.ceil(h / CELL));
    const n = this.cols * this.rowsN;
    while (this.grid.length < n) this.grid.push([]);
    if (this.cnt.length < n) this.cnt = new Int32Array(Math.max(n, this.cnt.length * 2));
    else this.cnt.fill(0, 0, n);
    this.obN = 0;
    this.listN = 0;
    // let go of the last frame's draw callbacks (they hold its canvas state); the slots stay
    for (let i = 0; i < this.qN; i++) this.queue[i] = undefined;
    for (let i = 0; i < this.postN; i++) this.post[i] = undefined;
    this.qN = 0;
    this.postN = 0;
    this.flushing = false;
    this.placed.length = 0;
    return this;
  }

  /**
   * The labels placed since the last reset, in placing order, with the text and audit name of each chip (dev builds
   * only; [] in production). The parity check (field/fieldParity.dev.ts) compares the widget path and the export path
   * with it.
   */
  placedBoxes(): PlacedBox[] {
    return RECORD_PLACED ? this.placed.map((b) => ({ ...b })) : [];
  }

  /**
   * A candidate list for one label of this frame: fill it with putCand, ringInto, or aroundInto and set its length.
   * The next frame reuses it after reset(), so it belongs to the one label it was made for.
   */
  list(): Cands {
    let l = this.lists[this.listN];
    if (!l) this.lists.push((l = []));
    this.listN++;
    return l;
  }

  private ob(k: number, x: number, y: number, w: number, h: number): Ob {
    let o = this.obs[this.obN];
    if (!o) this.obs.push((o = ob(k, x, y, w, h)));
    else {
      o.k = k;
      o.x = x;
      o.y = y;
      o.w = w;
      o.h = h;
      o.r = 0;
      o.wt = 1;
      o.x0 = o.y0 = o.x1 = o.y1 = 0;
      o.em = 0;
      o.group = '';
      o.tx = o.ty = o.tw = o.th = 0;
      o.lab = false;
      o.stamp = 0;
    }
    o.mv = this.moving;
    this.obN++;
    return o;
  }

  private add(o: Ob) {
    const pad = o.k === OB_BOX ? o.r : 0;
    const c0 = Math.max(0, Math.floor((o.x - pad) / CELL));
    const c1 = Math.min(this.cols - 1, Math.floor((o.x + o.w + pad) / CELL));
    const r0 = Math.max(0, Math.floor((o.y - pad) / CELL));
    const r1 = Math.min(this.rowsN - 1, Math.floor((o.y + o.h + pad) / CELL));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        this.grid[i][this.cnt[i]++] = o;
      }
  }

  /** The obstacles near the rectangle, each once, into this.hits[0 .. n - 1]; returns n. */
  private gather(x: number, y: number, w: number, h: number): number {
    const st = ++this.stamp;
    const out = this.hits;
    let n = 0;
    const c0 = Math.max(0, Math.floor(x / CELL));
    const c1 = Math.min(this.cols - 1, Math.floor((x + w) / CELL));
    const r0 = Math.max(0, Math.floor(y / CELL));
    const r1 = Math.min(this.rowsN - 1, Math.floor((y + h) / CELL));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        const cell = this.grid[i];
        for (let j = 0, m = this.cnt[i]; j < m; j++) {
          const o = cell[j];
          if (o.stamp === st) continue;
          o.stamp = st;
          out[n++] = o;
        }
      }
    return n;
  }

  // ---- obstacles

  /** Reserves a circle (a shape, dot, badge, arrowhead): labels and badges stay off it. */
  block(x: number, y: number, r: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const o = this.ob(OB_CIRCLE, x - r, y - r, 2 * r, 2 * r);
    o.r = r;
    this.add(o);
  }

  /** A drawn line labels should rather not sit on; wt: how much it matters (1 = a structure line, less = a faint seam). */
  line(x0: number, y0: number, x1: number, y1: number, wt = 1) {
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
    const o = this.ob(OB_SEG, Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    o.x0 = x0;
    o.y0 = y0;
    o.x1 = x1;
    o.y1 = y1;
    o.wt = wt;
    this.add(o);
  }

  /** The sides of a polyline [x0, y0, x1, y1, ...] in screen px. */
  path(pts: readonly number[], close: boolean, wt = 1) {
    const n = pts.length >> 1;
    for (let i = 0; i + 1 < n; i++) this.line(pts[2 * i], pts[2 * i + 1], pts[2 * i + 2], pts[2 * i + 3], wt);
    if (close && n > 2) this.line(pts[2 * n - 2], pts[2 * n - 1], pts[0], pts[1], wt);
  }

  /** An opaque box (info box, legend, a tag): labels keep `pad` px away. */
  box(r: BoxRect | null, pad = 2) {
    if (!r) return;
    const o = this.ob(OB_BOX, r.x, r.y, r.w, r.h);
    o.r = pad;
    this.add(o);
  }

  /** An area labels should rather not cover (a robot footprint): each label on it costs wt (times its softCost). */
  soft(x: number, y: number, r: number, wt = 5) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !(r > 0)) return;
    const o = this.ob(OB_SOFT, x - r, y - r, 2 * r, 2 * r);
    o.r = r;
    o.wt = wt;
    this.add(o);
  }

  /**
   * Whether a line registered so far runs through the box, or a soft area (a robot footprint) reaches into it. For a
   * label placed early that paints at flush (a tile label in its band): by then every layer has registered its shapes.
   */
  runsUnder(r: BoxRect): boolean {
    const n = this.gather(r.x, r.y, r.w, r.h);
    for (let i = 0; i < n; i++) {
      const o = this.hits[i];
      if (o.k === OB_SEG && segHitsRect(o.x0, o.y0, o.x1, o.y1, r.x + 0.5, r.y + 0.5, r.x + r.w - 0.5, r.y + r.h - 0.5)) return true;
      if (o.k === OB_SOFT && distToRect(o.x + o.r, o.y + o.r, r.x, r.y, r.w, r.h) < o.r) return true;
    }
    return false;
  }

  /** How crowded a box is (for choosing a corner): dots, shapes, labels, and boxes under it, plus soft areas. */
  areaCost(r: BoxRect): number {
    let cost = 0;
    const n = this.gather(r.x, r.y, r.w, r.h);
    for (let i = 0; i < n; i++) {
      const o = this.hits[i];
      if (o.k === OB_SEG) continue;
      if (o.k === OB_BOX) {
        if (r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y) cost += o.lab ? 6 : 2; // a hidden name is worse than a few covered dots
      } else if (distToRect(o.x + o.w / 2, o.y + o.h / 2, r.x, r.y, r.w, r.h) < o.r) cost += o.k === OB_SOFT ? o.wt : 1;
    }
    return cost;
  }

  // ---- labels

  /** Asks for a label: placed now, or at flush() for a deferred placer. */
  label(s: LabelSpec) {
    if (!this.deferred || this.flushing) {
      this.run(s);
      return;
    }
    // kept sorted as it fills: highest priority first, in call order within a priority
    const q = this.queue;
    const mv = this.queueMv;
    let i = this.qN++;
    while (i > 0 && (mv[i - 1] === this.moving ? q[i - 1]!.prio < s.prio : mv[i - 1])) {
      q[i] = q[i - 1];
      mv[i] = mv[i - 1];
      i--;
    }
    q[i] = s;
    mv[i] = this.moving;
  }

  /** Places and draws a label right away, also in a deferred placer (tile labels in their own band). */
  now(s: LabelSpec) {
    this.run(s);
  }

  /** Places and draws the queued labels: what stands still, then what moves, each highest priority first. */
  flush() {
    const n = this.qN;
    const pn = this.postN;
    this.qN = 0;
    this.postN = 0;
    this.flushing = true;
    try {
      for (let i = 0; i < pn; i++) {
        const fn = this.post[i]!;
        this.post[i] = undefined;
        fn();
      }
      for (let i = 0; i < n; i++) {
        const s = this.queue[i]!;
        this.queue[i] = undefined;
        this.moving = this.queueMv[i];
        this.run(s);
      }
    } finally {
      this.moving = false;
      this.flushing = false;
    }
  }

  /**
   * Draws fn at flush, before the queued labels (so on top of every layer drawn after the call); at once in an
   * immediate placer. For labels whose spot is reserved early (tile labels in their band) but that later layers (a
   * robot's odometry ring, a footprint) must not paint over.
   */
  drawLater(fn: () => void) {
    // dev builds: the label that asked for it keeps its record while it paints (placedBoxes gets the chip's text)
    const rec = drawingRecord;
    const paint = rec
      ? () => {
          const prev = drawingRecord;
          drawingRecord = rec;
          try {
            fn();
          } finally {
            drawingRecord = prev;
          }
        }
      : fn;
    if (this.deferred && !this.flushing) this.post[this.postN++] = paint;
    else paint();
  }

  private run(s: LabelSpec) {
    const box = this.place(s);
    if (box) {
      if (RECORD_PLACED) {
        const rec: PlacedBox = { src: s.group ?? '', text: '', x: box.x, y: box.y, w: box.w, h: box.h };
        this.placed.push(rec);
        const prev = drawingRecord;
        drawingRecord = rec;
        try {
          s.draw(box, this.evCrossed);
        } finally {
          drawingRecord = prev;
        }
      } else s.draw(box, this.evCrossed);
    }
    s.placed?.(box);
  }

  /**
   * Scores a candidate spot into evHard (hard collisions), evCost, and evCrossed (a line runs under the text). It stops
   * at the first hard collision when only a free spot counts (`free`), and once the cost reaches `limit`: such a spot
   * cannot win, and scoring every spot to the end was the most expensive part of a frame.
   */
  private evaluate(s: LabelSpec, x: number, y: number, free: boolean, limit: number, led = true) {
    const w = s.w;
    const h = s.h;
    const round = !!s.round;
    const rr = w / 2;
    const cx = x + rr;
    const cy = y + h / 2;
    const t = s.text;
    const tx = t ? x + t.x : x;
    const ty = t ? y + t.y : y;
    const tw = t ? t.w : w;
    const th = t ? t.h : h;
    const em = s.em ?? 0;
    const group = s.group ?? '';
    const lineCost = s.lineCost ?? 0.5;
    const softCost = s.softCost ?? 1;
    let hard = 0;
    let cover = 0;
    let cost = 0;
    let crossed = false;
    const hits = this.hits;
    const n = this.gather(x - REACH, y - REACH, w + 2 * REACH, h + 2 * REACH);
    for (let i = 0; i < n; i++) {
      if (free && (hard > 0 || cost >= limit)) break;
      const o = hits[i];
      // something that moves never pushes a label of something that does not
      const pass = o.mv && !this.moving;
      if (pass && o.k !== OB_SEG) continue;
      switch (o.k) {
        case OB_BOX: {
          const g = Math.max(2, o.r);
          const hit = round ? distToRect(cx, cy, o.x, o.y, o.w, o.h) < rr + g : x < o.x + o.w + g && x + w + g > o.x && y < o.y + o.h + g && y + h + g > o.y;
          if (hit) {
            hard++;
            if (round ? distToRect(cx, cy, o.x, o.y, o.w, o.h) < rr : x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y) cover++;
            break;
          }
          if (em > 0 && o.em > 0) {
            const dx = Math.max(o.tx - (tx + tw), tx - (o.tx + o.tw), 0);
            const dy = Math.max(o.ty - (ty + th), ty - (o.ty + o.th), 0);
            const shared = dy === 0 && Math.min(ty + th, o.ty + o.th) - Math.max(ty, o.ty) >= 0.5 * Math.min(th, o.th);
            const need = shared ? (o.group && o.group === group ? 1 : 2) * Math.max(em, o.em) : 4;
            if (Math.hypot(dx, dy) < need) hard++;
          }
          break;
        }
        case OB_CIRCLE: {
          const ocx = o.x + o.r;
          const ocy = o.y + o.r;
          const d = round ? Math.hypot(cx - ocx, cy - ocy) - rr : distToRect(ocx, ocy, x, y, w, h);
          // two number badges keep 4 px apart, so each reads as its own
          if (d < o.r + (round && o.lab ? 4 : 1.5)) hard++;
          if (o.lab && d < o.r) cover++;
          break;
        }
        case OB_SEG:
          if (segHitsRect(o.x0, o.y0, o.x1, o.y1, tx + 0.5, ty + 0.5, tx + tw - 0.5, ty + th - 0.5)) {
            crossed = true;
            if (!pass) cost += lineCost * o.wt;
          }
          break;
        case OB_SOFT:
          if (softCost > 0 && distToRect(o.x + o.r, o.y + o.r, x, y, w, h) < o.r) cost += o.wt * softCost;
          break;
      }
    }
    if (s.leader && led && !(free && (hard > 0 || cost >= limit))) {
      const lx = s.leader[0];
      const ly = s.leader[1];
      const near = s.leaderFrom;
      const ex = near !== undefined ? Math.max(x, Math.min(lx, x + w)) : round ? cx : x + w / 2;
      const ey = near !== undefined ? Math.max(y, Math.min(ly, y + h)) : cy;
      const drawn = near === undefined || Math.hypot(ex - lx, ey - ly) > near;
      const m = drawn ? this.gather(Math.min(lx, ex), Math.min(ly, ey), Math.abs(ex - lx), Math.abs(ey - ly)) : 0;
      for (let i = 0; i < m; i++) {
        const o = hits[i];
        // a leader crosses no label, badge, or box (info box, legend); shapes and lines it may
        if (o.k === OB_BOX ? false : !o.lab) continue;
        if (o.k === OB_BOX ? segHitsRect(lx, ly, ex, ey, o.x - 1, o.y - 1, o.x + o.w + 1, o.y + o.h + 1) : distToSeg(o.x + o.r, o.y + o.r, lx, ly, ex, ey) < o.r + 1) {
          hard++;
          if (o.lab) cover++; // a line through a name hides it too
        }
      }
    }
    this.evHard = hard;
    this.evCover = cover;
    this.evCost = cost;
    this.evCrossed = crossed;
  }

  /** The label's box (null: dropped); evCrossed then says whether a line runs under its text. */
  private place(s: LabelSpec): BoxRect | null {
    // the best free spot, and (for a label that is never dropped) the least bad taken one
    let has = false;
    let bx = 0;
    let by = 0;
    let bCost = 0;
    let bCrossed = false;
    let hasFb = false;
    let fx = 0;
    let fy = 0;
    let fCost = 0;
    let fCrossed = false;
    const cands = s.cands;
    let bi = -1;
    let fi = -1;
    const lastAt = s.key === undefined ? -1 : (this.last.get(s.key) ?? -1);
    // The last frame's spot first (k = -1), then every candidate in order. A label that is never dropped looks a second
    // time, for the least bad taken spot, only when no spot was free.
    const n = cands.length;
    const k0 = lastAt >= 0 && lastAt < n ? -1 : 0;
    for (let q = k0, free = true; q < (s.keep ? 2 * n - k0 : n); q++) {
      if (q === n) {
        if (has) break;
        free = false;
      }
      const k = q < n ? q : q - n + k0;
      const i = k < 0 ? lastAt : k;
      if (k === lastAt) continue;
      if (has && bCost <= i * RANK && k >= 0) break; // nothing later can beat it
      const rank = i * RANK - (k < 0 ? (this.moving ? STAY_MOVING : STAY) : 0);
      const x = cands[i][0];
      const y = cands[i][1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < 1 || y < 1 || x + s.w > this.w - 1 || y + s.h > this.h - 1) continue;
      this.evaluate(s, x, y, free && k >= 0, has ? bCost - rank : Infinity, i < (s.leaderCands ?? n));
      let cost = this.evCost + rank;
      // a moving label drives over a mark on its way (or close by another label) without jumping, but hides no text
      const passing = k < 0 && this.moving && this.evCover === 0;
      if (passing) cost += this.evHard * 0.5;
      if (this.evHard === 0 || passing) {
        if (!has || cost < bCost) {
          has = true;
          bx = x;
          by = y;
          bi = i;
          bCost = cost;
          bCrossed = this.evCrossed;
        }
      } else if (!free) {
        // a label that must be shown sits on a dot or a line before it covers a label placed before it (a higher
        // priority one: the robot's own label under a vision pose's) or an opaque box, which would hide that text
        const fc = cost + this.evHard * 10 + this.evCover * 1000;
        if (!hasFb || fc < fCost) {
          hasFb = true;
          fx = x;
          fy = y;
          fi = i;
          fCost = fc;
          fCrossed = this.evCrossed;
        }
      }
    }
    let ax: number;
    let ay: number;
    let crossed: boolean;
    if (has && (bCost <= (s.maxCost ?? 4) || s.keep)) {
      ax = bx;
      ay = by;
      crossed = bCrossed;
      if (s.key !== undefined) this.next.set(s.key, bi);
    } else if (s.keep && hasFb) {
      ax = fx;
      ay = fy;
      crossed = fCrossed;
      if (s.key !== undefined) this.next.set(s.key, fi);
    } else if (s.keep && cands.length) {
      ax = Math.min(Math.max(cands[0][0], 1), Math.max(1, this.w - s.w - 1));
      ay = Math.min(Math.max(cands[0][1], 1), Math.max(1, this.h - s.h - 1));
      crossed = true;
    } else {
      this.evCrossed = false;
      return null;
    }
    // a new box for every label: callers may keep it (the route hover targets)
    const box = { x: ax, y: ay, w: s.w, h: s.h };
    if (s.round) {
      const o = this.ob(OB_CIRCLE, ax, ay, s.w, s.w);
      o.r = s.w / 2;
      o.lab = true;
      this.add(o);
    } else {
      const o = this.ob(OB_BOX, ax, ay, s.w, s.h);
      o.r = 2;
      o.lab = true;
      o.em = s.em ?? 0;
      o.group = s.group ?? '';
      const t = s.text;
      o.tx = t ? ax + t.x : ax;
      o.ty = t ? ay + t.y : ay;
      o.tw = t ? t.w : s.w;
      o.th = t ? t.h : s.h;
      this.add(o);
    }
    if (s.leader) {
      const [lx, ly] = s.leader;
      const near = s.leaderFrom;
      if (near === undefined) this.line(lx, ly, ax + s.w / 2, ay + s.h / 2, 1);
      else {
        const ex = Math.max(ax, Math.min(lx, ax + s.w));
        const ey = Math.max(ay, Math.min(ly, ay + s.h));
        if (Math.hypot(ex - lx, ey - ly) > near) this.line(lx, ly, ex, ey, 1);
      }
    }
    this.evCrossed = crossed;
    return box;
  }
}
