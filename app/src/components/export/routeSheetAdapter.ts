// The route sheet's SheetAdapter (CONTROLLERS-SPEC section 8.1 to 8.4, plan P14): the Field widget (Dashboard and the
// Autos & Field card), the Autos & Field header button, and the Auto Builder all export through it.  Each caller hands
// it a getter for its sources (live route topics, or .kauto and .kpath files turned into plans by
// autobuilder/exportRoutes.ts); the sheet itself is drawn by field/fieldSheet.ts from a ready plan.  Options are saved
// as kinetic.export.field; the team line and the theme colors are the app settings every export shares.
//
// No-go areas: a source's sheet carries the project's areas (RouteSheetData.keepOuts).  Auto Builder autos and paths
// follow the "Show no-go areas" switch (on by default; shown in the dialogs of project files); a live Field view
// follows its own "No-go areas" setting, so its dialog has no switch.
import { exportTeamLine, exportThemeColors } from './exportOptions';
import type { OptionField, SheetAdapter } from './types';
import { renderRouteSheet, routeSheetLayout, type RouteSheetData, type RouteSheetEnv } from '../../field/fieldSheet';
import { ROUTE_SHEET_DEFAULTS, routeFileName, routeSheetTitle, sheetFont, type Alliance, type RouteSheetOptions, type SheetFont } from '../../field/fieldSheetLayout';

export type { RouteSheetOptions } from '../../field/fieldSheetLayout';

/** The options key suffix: kinetic.export.field. */
export const ROUTE_SHEET_ID = 'field';

/** One route that can be exported: a live route topic, an Auto Builder auto, or a path on its own. */
export interface RouteSheetSource {
  /** Unique in a list: 'live:<topic>', 'auto:<name>', 'path:<name>'. */
  key: string;
  /** Shown in the export lists; live routes and .kauto files are merged by it. */
  name: string;
  kind: 'live' | 'auto' | 'path';
  /** True when the sheet differs per alliance (autos and paths, which flip); false: the plan has its own. */
  perAlliance: boolean;
  /** The alliance a per-alliance source is drawn for by default (the view's or the project's). */
  ownAlliance: Alliance | null;
  /** The sheet for an alliance (null: the source's own); null when it cannot be drawn. */
  sheet(alliance: Alliance | null): RouteSheetData | null;
}

const FONT_FACES: readonly [SheetFont, number][] = [
  ['head', 800],
  ['ui', 400],
  ['ui', 500],
  ['ui', 700],
  ['mono', 400],
];

/** Waits for the bundled families (Archivo, Inter, Spline Sans Mono) so measuring and drawing use them. */
export async function routeFontsReady(): Promise<void> {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts) return;
  try {
    await Promise.all(FONT_FACES.map(([f, w]) => fonts.load(sheetFont(16, w, f))));
    await fonts.ready;
  } catch {
    // a font that cannot load falls back to the next family in the stack; the sheet still draws
  }
}

/** The team line, the theme colors, and today (the options decide whether the date shows). */
export function routeSheetEnv(): RouteSheetEnv {
  return { team: exportTeamLine(), colors: exportThemeColors(), date: new Date() };
}

/** The source the options pick ('' or an unknown key: the first) and the alliance to draw it for. */
export function pickSource(sources: readonly RouteSheetSource[], opts: RouteSheetOptions): { source: RouteSheetSource | null; alliance: Alliance | null } {
  const source = sources.find((s) => s.key === opts.route) ?? sources[0] ?? null;
  if (!source || !source.perAlliance) return { source, alliance: null };
  return { source, alliance: opts.alliance === 'shown' ? source.ownAlliance : opts.alliance };
}

/** The file name of a sheet: "<title> - <alliance>.png". */
export function routeSheetFileName(data: RouteSheetData, opts: Pick<RouteSheetOptions, 'title'>): string {
  return routeFileName(routeSheetTitle(opts.title, data.plan, data.name), data.plan?.alliance ?? null);
}

const ORIENTATION_FIELD: OptionField = {
  key: 'orientation',
  label: 'Orientation',
  kind: 'select',
  choices: [
    { value: 'screen', label: 'As on screen' },
    { value: 'audience', label: 'Audience view (rotation 0)' },
  ],
};

/** The switch of the project's no-go areas (Auto Builder autos and paths; live views follow their own setting). */
const KEEP_OUTS_FIELD: OptionField = { key: 'showKeepOuts', label: 'Show no-go areas', kind: 'switch' };

export interface RouteSheetAdapterConfig {
  /** The dialog title (default "Export route PNG"). */
  title?: string;
  /** The routes this view can export, read when the sheet is drawn. */
  sources(): RouteSheetSource[];
  /** What to draw when there is no route: the view's field with its overlays and paths. */
  empty?(): RouteSheetData | null;
  /** The route picker's choices (shown when there are two or more): the first has the value ''. */
  routeChoices?: { value: string; label: string }[];
  /** Show the alliance choice (Auto Builder autos and paths). */
  alliance?: boolean;
  /** Show "Include robot position now" and "Include progress" (live views); without it, "Show no-go areas" shows. */
  live?: boolean;
}

/** A route sheet adapter for one view.  Create it once per set of route choices (useMemo), not on every render. */
export function makeRouteSheetAdapter(cfg: RouteSheetAdapterConfig): SheetAdapter<RouteSheetOptions> {
  const fields: OptionField[] = [];
  if (cfg.routeChoices && cfg.routeChoices.length > 1) fields.push({ key: 'route', label: 'Route', kind: 'select', choices: cfg.routeChoices });
  fields.push({ key: 'title', label: 'Title', kind: 'text' });
  if (cfg.alliance) {
    fields.push({
      key: 'alliance',
      label: 'Alliance',
      kind: 'select',
      choices: [
        { value: 'shown', label: 'As shown' },
        { value: 'red', label: 'Red' },
        { value: 'blue', label: 'Blue' },
      ],
    });
  }
  fields.push({ key: 'date', label: 'Date', kind: 'switch' });
  fields.push(ORIENTATION_FIELD);
  if (!cfg.live) fields.push(KEEP_OUTS_FIELD);
  if (cfg.live) {
    fields.push({ key: 'includeRobot', label: 'Include robot position now', kind: 'switch' });
    fields.push({ key: 'includeProgress', label: 'Include progress', kind: 'switch' });
  }

  const dataFor = (opts: RouteSheetOptions): RouteSheetData => {
    const { source, alliance } = pickSource(cfg.sources(), opts);
    if (source) {
      const data = source.sheet(alliance);
      if (!data) throw new Error(`${source.name} could not be drawn. Check its paths in the Auto Builder.`);
      return data;
    }
    const data = cfg.empty?.() ?? null;
    if (!data) throw new Error('There is no route or field to export here.');
    return data;
  };

  return {
    id: ROUTE_SHEET_ID,
    title: cfg.title ?? 'Export route PNG',
    fields,
    defaults: { ...ROUTE_SHEET_DEFAULTS },
    async render(opts, theme, scale, target) {
      await routeFontsReady();
      return renderRouteSheet(dataFor(opts), opts, theme, scale, target, routeSheetEnv());
    },
    fileName(opts) {
      try {
        return routeSheetFileName(dataFor(opts), opts);
      } catch {
        return routeFileName(opts.title.trim() || 'Field', null);
      }
    },
    size(opts) {
      const l = routeSheetLayout(dataFor(opts), opts, 'print', routeSheetEnv());
      return { w: l.width, h: l.height };
    },
  };
}

/** The adapter whose saved options (kinetic.export.field) the "Export all" dialog shares; it draws nothing itself. */
export const ROUTE_SHEET_STORE: SheetAdapter<RouteSheetOptions> = makeRouteSheetAdapter({ sources: () => [] });
