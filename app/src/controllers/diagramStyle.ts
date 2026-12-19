// The one style table of the controller diagram (CONTROLLERS-SPEC sections 4.2 and 4.5): each StyleRole maps to a CSS
// variable NAME only.  The page resolves it with the live cssVar (or var(--…) in controllers.css); the PNG sheet resolves
// the same name with read() from exportPalette(theme, accent).  No colors here, and lib/ never imports this (layer rule).
// Pure: node --test loads it (export-contrast.test.mjs checks every name is in the export tables).

export type StyleRole =
  | 'body'
  | 'bodyStroke'
  | 'control'
  | 'controlStroke'
  | 'glyph'
  | 'pressedFill'
  | 'pressedGlyph'
  | 'ring'
  | 'leader'
  | 'calloutBox'
  | 'calloutBoxUnbound'
  | 'calloutStrokeUnbound'
  | 'nameText'
  | 'actionText'
  | 'mutedText'
  | 'well'
  | 'deadzone'
  | 'stickDot'
  | 'triggerBar'
  | 'badge'
  | 'badgeText';

/**
 * Screen: the pressed state uses the primary-button pair (not --accent), which the theme engine (lib/themeEngine.ts)
 * keeps at 4.5:1 or more for any theme, so the pressed glyph stays AA when a team changes its accent.
 */
export const DIAGRAM_STYLE: Readonly<Record<StyleRole, string>> = {
  body: '--panel-2',
  bodyStroke: '--border-strong',
  control: '--panel',
  // control outlines and leaders carry meaning (WCAG 1.4.11): --border-input is 3:1 or more on every surface
  controlStroke: '--border-input',
  glyph: '--text-2',
  pressedFill: '--btn-primary-bg',
  pressedGlyph: '--btn-primary-text',
  ring: '--text',
  leader: '--border-input',
  calloutBox: '--panel-2',
  calloutBoxUnbound: '--panel',
  // an unbound box is a placeholder: its "Add action" text says so, so its dashed outline stays quieter than a leader
  calloutStrokeUnbound: '--border-strong',
  nameText: '--muted',
  actionText: '--text',
  mutedText: '--muted',
  well: '--bg-2',
  deadzone: '--muted',
  stickDot: '--text',
  // a light theme primary's title-bar color can be near the well; --accent reads at 4.5:1 or more on every surface
  triggerBar: '--accent',
  badge: '--btn-primary-bg',
  badgeText: '--btn-primary-text',
};

/**
 * The PNG sheet uses the export accent pair for its badges (section 8.5), the export accent line for the trigger bar,
 * and --border-input (3:1 or more) for the silhouette, so the controller shape survives a black-and-white print.  Every
 * other role is the same as on screen.
 */
export const EXPORT_STYLE_OVERRIDES: Readonly<Partial<Record<StyleRole, string>>> = {
  bodyStroke: '--border-input',
  triggerBar: '--export-accent-line',
  badge: '--export-accent-fill',
  badgeText: '--export-accent-fill-text',
};

export const STYLE_ROLES = Object.keys(DIAGRAM_STYLE) as StyleRole[];

/** The CSS variable name for a role, on screen or in the PNG export. */
export function styleVar(role: StyleRole, target: 'screen' | 'export' = 'screen'): string {
  return (target === 'export' ? EXPORT_STYLE_OVERRIDES[role] : undefined) ?? DIAGRAM_STYLE[role];
}

/** Every CSS variable name the diagram reads for a target (the export-contrast drift guard checks these exist). */
export function styleVarNames(target: 'screen' | 'export'): string[] {
  return [...new Set(STYLE_ROLES.map((r) => styleVar(r, target)))];
}
