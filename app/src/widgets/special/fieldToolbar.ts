// The Field widget's tool chips: where they go (a wrapping bar on top or a rail at the left, with or without labels)
// and which ones move into the "More tools" menu when the card is small.  Pure layout math.
import type { IconName } from '../../components/panelKit';

export interface ToolSpec {
  key: string;
  icon: IconName;
  label: string;
  /** The tool's present value, muted after the label ("now 90°"). */
  note?: string;
  title: string;
  ariaLabel?: string;
  /** On (a check mark in a menu); undefined for a tool that only acts. */
  pressed?: boolean;
  /** A switch for what the view shows, not a tool that stays active. */
  checkable?: boolean;
  disabled?: boolean;
  onClick(): void;
}

/**
 * The confirm before Zero here replaces a reference point (the Field card's tool and the Odometry card's button, one
 * name for one action; the first Zero here sets it with no dialog): it moves only the app's reference point, never the
 * robot's pose, and the sentence says so.  Escape cancels.
 */
export const ZERO_HERE_CONFIRM = {
  title: 'Zero here?',
  message: "The reference point is set to where the robot is now; the robot's pose does not change.",
  okLabel: 'Zero here',
} as const;

export const CHIP = 30; // tool chip height (and the width of an icon-only chip), px
/** The smallest a tool may be on screen (WCAG 2.5.8), px. */
const TARGET = 24;
const CHIP_GAP = 6;
const TOOLS_GAP = 8; // between the tools and the field
/** Below this card width (px) a row of tools is icons only, so it never takes the field's room for words. */
export const LABELS_MIN_W = 700;

/** The chip size (card px) that stays at least TARGET px on screen when the Dashboard draws the card at `scale`. */
export function chipPx(scale: number): number {
  return Math.max(CHIP, Math.ceil(TARGET / scale));
}

function chipWidth(label: string, chip: number): number {
  return Math.ceil(((46 + label.length * 6.9) * chip) / CHIP);
}

/**
 * Where the tool chips go so the square field stays as large as possible: a wrapping bar on top or a rail at the
 * left, with labels when that costs little field (under a tenth), icons only (the label stays as the tooltip and the
 * accessible name) when the card is small, and always below `labelsMinW` unless there is only one chip.
 */
function planTools(w: number, h: number, labels: string[], chip: number, labelsMinW: number): { side: boolean; iconOnly: boolean; rows: number; field: number } {
  const n = labels.length;
  const measure = (side: boolean, iconOnly: boolean) => {
    const widths = labels.map((l) => (iconOnly ? chip : chipWidth(l, chip)));
    if (side) {
      const rows = Math.max(1, Math.min(n, Math.floor((h + CHIP_GAP) / (chip + CHIP_GAP))));
      const cols = Math.ceil(n / rows);
      let rail = 0;
      for (let c = 0; c < cols; c++) rail += Math.max(...widths.slice(c * rows, (c + 1) * rows)) + (c ? CHIP_GAP : 0);
      return { side, iconOnly, rows, field: Math.min(w - rail - TOOLS_GAP, h) };
    }
    let rows = 1;
    let x = 0;
    for (const cw of widths) {
      if (x > 0 && x + CHIP_GAP + cw > w) {
        rows++;
        x = cw;
      } else x += (x > 0 ? CHIP_GAP : 0) + cw;
    }
    return { side, iconOnly, rows, field: Math.min(w, h - rows * chip - (rows - 1) * CHIP_GAP - TOOLS_GAP) };
  };
  const better = (a: ReturnType<typeof measure>, b: ReturnType<typeof measure>) => (b.field > a.field ? b : a);
  const labeled = better(measure(false, false), measure(true, false));
  const icons = better(measure(false, true), measure(true, true));
  if (n > 1 && w < labelsMinW) return icons;
  return labeled.field >= Math.max(labeled.field, icons.field) * 0.9 ? labeled : icons;
}

/**
 * Tools that move into the "More tools" menu first when the card is small: the view tools (they are also in the widget
 * settings), Export PNG, and the reference point (used now and then, never while driving).
 */
const VIEW_TOOLS = new Set(['rotate', 'mirror', 'keepOuts', 'export', 'zero', 'clearRef']);

/**
 * Which tools stay as chips and which go into the "More tools" menu, so the field keeps at least about 70 % of the
 * short side of the card: all chips when they fit, then the view tools (rotate, mirror, no-go areas) move into the
 * menu (with Export PNG and Zero here), then everything but Measure (and the active tool, so it can be seen and stopped).
 */
export function splitTools(w: number, h: number, tools: ToolSpec[], more: ToolSpec, chip = CHIP) {
  const short = Math.max(0, Math.min(w, h));
  const attempt = (direct: ToolSpec[], overflow: ToolSpec[]) => {
    const shown = overflow.length ? [...direct, more] : direct;
    return { direct: shown, overflow, plan: planTools(w, h, shown.map((t) => (t.note ? `${t.label} ${t.note}` : t.label)), chip, LABELS_MIN_W) };
  };
  const all = attempt(tools, []);
  if (all.plan.field >= short * 0.8) return all;
  const lessView = attempt(
    tools.filter((t) => !VIEW_TOOLS.has(t.key)),
    tools.filter((t) => VIEW_TOOLS.has(t.key)),
  );
  if (lessView.overflow.length && lessView.plan.field >= short * 0.7) return lessView;
  const keep = (t: ToolSpec) => t.key === 'measure' || (!!t.pressed && !t.checkable);
  const minimal = attempt(tools.filter(keep), tools.filter((t) => !keep(t)));
  return [all, lessView, minimal].reduce((a, b) => (b.plan.field > a.plan.field ? b : a));
}

/**
 * One button (`menu`) with every tool in its menu, so the field keeps the card.  The active tool also shows as a chip
 * beside it, so it can be seen and stopped.
 */
export function menuTools(w: number, h: number, tools: ToolSpec[], menu: ToolSpec, chip = CHIP): ReturnType<typeof splitTools> {
  const direct = [menu, ...tools.filter((t) => t.pressed && !t.checkable)];
  return { direct, overflow: tools, plan: planTools(w, h, direct.map((t) => t.label), chip, 0) };
}
