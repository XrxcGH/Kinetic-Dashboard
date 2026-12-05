// CodeMirror look for the Code Editor: every color is an app token (theme.css / brand.css), so the editor follows the
// light and dark themes and custom theme colors, and keeps their AA contrast (the theme engine checks --go, --warn,
// --info, --accent, and --muted as text on --panel).  Never --accent-text here: it is text ON a solid --accent fill,
// about 1:1 on --panel.
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

export const kineticEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--text)',
    backgroundColor: 'var(--panel)',
    fontSize: 'var(--ed-font-size, 13.5px)',
  },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--text)', padding: '8px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '2px' },
  '&.cm-focused': { outline: 'none' },
  // The selection: the accent mixed into the panel (--accent-soft was about 1.2:1 on the light panel, and looked like
  // the current-line band).  Focused 20%: every token color stays at 4.7:1 or better on it in both themes (22% is the
  // most that keeps 4.5:1; 30% put keywords and comments near 4:1).  Unfocused, a lighter 14% mix.
  '.cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 14%, var(--panel)) !important',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-focused ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 20%, var(--panel)) !important',
  },
  // A faint band, drawn over the selection layer, so a selection on the current line still shows through clearly.
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--panel-hover) 35%, transparent)' },
  '.cm-gutters': { backgroundColor: 'var(--panel-2)', color: 'var(--muted)', borderRight: '1px solid var(--border)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--panel-hover)', color: 'var(--text)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px', minWidth: '40px' },
  '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', cursor: 'pointer' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--accent-soft)',
    outline: '1px solid var(--accent)',
    color: 'inherit',
  },
  '.cm-searchMatch': { backgroundColor: 'var(--warn-soft)', outline: '1px solid var(--warn)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--accent-soft)', outline: '1px solid var(--accent)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent-soft) 60%, transparent)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--panel-2)', border: '1px solid var(--border)', color: 'var(--muted)', padding: '0 6px' },
  // Search / replace / go-to-line panels.
  '.cm-panels': { backgroundColor: 'var(--panel-2)', color: 'var(--text)', borderColor: 'var(--border)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panel.cm-search': { padding: '8px 12px', fontFamily: 'var(--font-ui)', fontSize: '13px' },
  '.cm-panel input[type=text], .cm-textfield': {
    backgroundColor: 'var(--panel)',
    color: 'var(--text)',
    border: '1px solid var(--border-input, var(--border))',
    borderRadius: '6px',
    padding: '3px 8px',
    font: 'inherit',
  },
  '.cm-panel button, .cm-button': {
    backgroundColor: 'var(--panel)',
    backgroundImage: 'none',
    color: 'var(--text)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    padding: '3px 10px',
    font: 'inherit',
    cursor: 'pointer',
  },
  '.cm-panel label': { color: 'var(--text-2)' },
  '.cm-panel.cm-search [name=close]': { color: 'var(--text-2)', fontSize: '18px', padding: '0 6px' },
  // Autocomplete.
  '.cm-tooltip': {
    backgroundColor: 'var(--panel)',
    color: 'var(--text)',
    border: '1px solid var(--border-strong, var(--border))',
    borderRadius: '8px',
    boxShadow: 'var(--shadow-2, 0 8px 24px rgba(0,0,0,.25))',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '13px', maxHeight: '18em' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '3px 10px 3px 6px', lineHeight: '1.5' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
  '.cm-completionDetail': { color: 'var(--muted)', fontStyle: 'normal', marginLeft: '10px' },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '700', color: 'var(--accent)' },
  '.cm-completionInfo': { padding: '8px 10px', fontFamily: 'var(--font-ui)', fontSize: '13px', maxWidth: '360px', lineHeight: '1.5' },
  '.cm-completionIcon': { opacity: '0.85', width: '1.2em', paddingRight: '6px' },
  // Lint: wavy underlines in the theme's status colors, like VS Code.
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy var(--stop)', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
  '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy var(--warn)', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
  '.cm-lintRange-info': { backgroundImage: 'none', textDecoration: 'underline wavy var(--info)', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
  '.cm-lintRange-hint': { backgroundImage: 'none', textDecoration: 'underline dotted var(--muted)', textUnderlineOffset: '3px' },
  '.cm-tooltip-lint': { padding: '0', fontFamily: 'var(--font-ui)', fontSize: '13px' },
  '.cm-diagnostic': { padding: '6px 10px', borderLeftWidth: '4px', whiteSpace: 'pre-wrap' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--stop)' },
  '.cm-diagnostic-warning': { borderLeftColor: 'var(--warn)' },
  '.cm-diagnostic-info': { borderLeftColor: 'var(--info)' },
  '.cm-diagnosticSource': { color: 'var(--muted)', fontSize: '12px' },
  '.cm-lint-marker': { width: '0.9em', height: '0.9em' },
  // Gutter markers in the same status colors as the wavy lines (CodeMirror's own pale SVGs were about 1.2:1 on the
  // light gutter).  The shapes (circle, triangle, square) tell the severities apart without color.
  '.cm-lint-marker-error': { content: 'normal', display: 'inline-block', backgroundColor: 'var(--stop)', borderRadius: '50%' },
  '.cm-lint-marker-warning': { content: 'normal', display: 'inline-block', backgroundColor: 'var(--warn)', clipPath: 'polygon(50% 0, 100% 100%, 0 100%)' },
  '.cm-lint-marker-info': { content: 'normal', display: 'inline-block', backgroundColor: 'var(--info)', borderRadius: '2px' },
  '.cm-lintPoint-error:after': { borderBottomColor: 'var(--stop)' },
  '.cm-lintPoint-warning:after': { borderBottomColor: 'var(--warn)' },
  '.cm-lintPoint-info:after': { borderBottomColor: 'var(--info)' },
  '.cm-panel.cm-panel-lint ul [aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
});

/**
 * Token colors: semantic tokens only, which the theme engine keeps AA on --panel in every theme.  Never a brand
 * constant such as --gold (#ffb81c in both themes, about 1.7:1 on the light panel).
 */
export const kineticHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--accent)', fontWeight: '600' },
    { tag: [t.string, t.special(t.string), t.character, t.regexp], color: 'var(--go)' },
    { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--warn)' },
    { tag: [t.lineComment, t.blockComment, t.docComment, t.comment], color: 'var(--muted)', fontStyle: 'italic' },
    { tag: [t.typeName, t.className, t.namespace], color: 'var(--info)' },
    { tag: [t.annotation, t.meta, t.processingInstruction], color: 'var(--warn)' },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--text)', fontWeight: '600' },
    { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: 'var(--text)' },
    { tag: [t.propertyName], color: 'var(--text-2)' },
    { tag: [t.heading], color: 'var(--accent)', fontWeight: '700' },
    { tag: [t.strong], fontWeight: '700' },
    { tag: [t.emphasis], fontStyle: 'italic' },
    { tag: [t.link, t.url], color: 'var(--info)', textDecoration: 'underline' },
    { tag: [t.monospace], color: 'var(--go)' },
    { tag: [t.tagName], color: 'var(--accent)' },
    { tag: [t.attributeName], color: 'var(--info)' },
    { tag: [t.invalid], color: 'var(--stop)' },
  ]),
);
