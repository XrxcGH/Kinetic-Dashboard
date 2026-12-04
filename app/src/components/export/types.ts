// The export adapter contract (CONTROLLERS-SPEC section 7.4): one SheetAdapter per kind of PNG sheet (the controller
// sheet, the route sheet), shared by the split button (ExportPngButton), the options dialog (ExportPngDialog), and the
// actions (exportActions.ts).  Adapters draw with exportPalette(theme, exportThemeColors()) (lib/exportPalette.ts) and
// name files with exportFileName (lib/pngBytes.ts).
import type { ExportTheme } from '../../lib/accent';
import type { ExportScale } from '../../lib/pngBytes';

export type { ExportTheme } from '../../lib/accent';
export type { ExportScale } from '../../lib/pngBytes';

/** The preview draws at 0.5; saved and copied images at 1, 2, or 3. */
export type RenderScale = 0.5 | ExportScale;

/** One adapter option in the dialog: a switch, a select, or a text field. */
export interface OptionField {
  key: string;
  label: string;
  kind: 'switch' | 'select' | 'text';
  choices?: { value: string; label: string }[];
}

export interface SheetAdapter<O> {
  /** localStorage key suffix ('controllers' stores kinetic.export.controllers). */
  id: string;
  /** Dialog title. */
  title: string;
  fields: OptionField[];
  defaults: O;
  /**
   * Waits for fonts itself.  With `target`, draws into that in-DOM canvas (the dialog preview, scale 0.5) and registers
   * its text and dots with auditText/auditDot (lib/canvasAudit.ts; no-ops unless the audit is on), so the audit's
   * overlap and label-on-mark checks run on the preview.  Without `target`, it draws into a detached
   * createExportCanvas() canvas (lib/pngExport.ts), which stays marked data-kinetic-export and skipped.
   */
  render(opts: O, theme: ExportTheme, scale: RenderScale, target?: HTMLCanvasElement): Promise<HTMLCanvasElement>;
  /** The file name, via exportFileName. */
  fileName(opts: O): string;
  /** Logical size of the sheet (units) for these options, so fitScale can lower the scale before drawing. */
  size?(opts: O): { w: number; h: number };
}

export interface ExportPngDialogProps<O> {
  adapter: SheetAdapter<O>;
  open: boolean;
  onClose(): void;
}

export interface ExportPngButtonProps<O> {
  adapter: SheetAdapter<O>;
  extraItems?: { label: string; onSelect(): void }[];
}

/** What is stored per adapter: the common choices and the adapter's own options. */
export interface StoredExportOptions<O> {
  theme: ExportTheme;
  scale: ExportScale;
  opts: O;
  /** True once the user confirmed the options in the dialog (the first use opens the dialog). */
  configured: boolean;
}
