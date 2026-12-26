// The text editor of the Code Editor: one CodeMirror view that swaps in each open file's state, so undo history and
// selection survive tab changes (the scroll position is kept beside the state).  Java gets Kinetic's completion (Tab
// accepts), live lint (wavy lines), and the compiler's errors from the last Check or Build; every language gets search
// and replace, multiple cursors, folding, bracket matching, and comment toggling.
import { useEffect, useRef } from 'react';
import { Compartment, EditorState, Prec, StateEffect, type Extension } from '@codemirror/state';
import {
  EditorView, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars,
  keymap, lineNumbers, rectangularSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from '@codemirror/language';
import { gotoLine, highlightSelectionMatches, openSearchPanel, searchKeymap } from '@codemirror/search';
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from '@codemirror/autocomplete';
import { forceLinting, linter, lintGutter, lintKeymap, type Diagnostic } from '@codemirror/lint';
import { kineticEditorTheme, kineticHighlight } from './cm/theme';
import { langOf, languageExtension } from './cm/languages';
import { docs, liveViews, normPath, patchFile, textOf, useEditor, type CompileDiag, type DocEntry } from './editorStore';
import { lintJava } from './lang/javaLint';
import { javaCompletionSource } from './lang/javaComplete';
import type { ProjectIndex } from './lang/projectIndex';
import { editorKeys } from './editorKeys';
import { isModKey, shortcutLabel } from '../../lib/platform';

export interface CursorInfo {
  line: number;
  col: number;
  selected: number;
}

interface Props {
  path: string;
  /** The project index for completion and go-to-definition (rebuilt by the page on save). */
  getIndex(): ProjectIndex | null;
  onCursor(info: CursorInfo): void;
  onGoToDefinition(word: string): void;
  wrap: boolean;
}

/**
 * The props of the mounted CodeView.  Editor states outlive the CodeView (and the page) that made them, so their
 * extensions call through this holder, never through one instance's props.  The page shows one CodeView at a time.
 */
const live: { current: Props | null } = { current: null };

/**
 * Dispatched when the compiler's messages change, so the linter runs again.  forceLinting alone does nothing once a
 * lint has run (@codemirror/lint only forces a lint that is already scheduled).
 */
const compileChanged = StateEffect.define<null>();

/** The focus request the editor last answered (module-level, so a remounted CodeView does not take the focus again). */
let focusAnswered = 0;
/** The reveal seq last applied, for the same reason. */
let revealApplied = -1;

/** Ctrl+H (Command+Option+F on a Mac): the find panel with its replace field focused. */
function openReplace(view: EditorView): boolean {
  openSearchPanel(view);
  requestAnimationFrame(() => (view.dom.querySelector('.cm-search input[name="replace"]') as HTMLInputElement | null)?.focus());
  return true;
}

/** Diagnostics for one document: live Java lint plus the compiler's messages for this file. */
function diagnosticsFor(path: string, state: EditorState): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (langOf(path) === 'java') {
    for (const f of lintJava(state.doc.toString())) out.push({ from: f.from, to: Math.max(f.to, f.from), severity: f.severity, message: f.message, source: f.source });
  }
  const { compile, compileFrom } = useEditor.getState();
  const compiled: CompileDiag[] = compile[normPath(path)] ?? [];
  // The job the messages came from: a Check here, or a Check or Build (here or on Code & Deploy).
  const source = `javac (last ${compileFrom ?? 'Check'})`;
  for (const d of compiled) {
    if (d.line < 1 || d.line > state.doc.lines) continue;
    const line = state.doc.line(d.line);
    const text = line.text;
    let from = line.from + Math.min(Math.max((d.column ?? 1) - 1, 0), text.length);
    // Underline the word at the column (or the line's code when there is no column).
    let to = from;
    if (d.column != null) {
      while (to < line.to && /[\w$]/.test(state.doc.sliceString(to, to + 1))) to++;
      if (to === from) to = Math.min(from + 1, line.to);
    } else {
      from = line.from + (text.length - text.trimStart().length);
      to = line.to;
    }
    if (to <= from) to = Math.min(from + 1, state.doc.length);
    out.push({ from, to, severity: d.severity, message: d.message, source });
  }
  return out;
}

/**
 * The extensions of one file's state.  They read `doc.path` (the docs holder, which a rename updates) and the `live`
 * callbacks, never values captured when the state was made.  The language is the one of the name at first show.
 */
function extensionsFor(doc: DocEntry): Extension[] {
  const lang = langOf(doc.path);
  const completion: CompletionSource[] = lang === 'java' ? [javaCompletionSource(() => live.current?.getIndex() ?? null, { getPath: () => doc.path })] : [];
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    indentUnit.of('    '),
    EditorState.tabSize.of(4),
    // CodeMirror's built-in panel and announcement words, in sentence case like the rest of Kinetic.
    EditorState.phrases.of({
      next: 'Next',
      previous: 'Previous',
      all: 'All',
      'match case': 'Match case',
      regexp: 'Regexp',
      'by word': 'By word',
      replace: 'Replace',
      'replace all': 'Replace all',
      close: 'Close',
      go: 'Go',
      'folded code': 'Folded code',
      unfold: 'Unfold',
      'current match': 'Current match',
      'replaced match on line $': 'Replaced match on line $',
      'replaced $ matches': 'Replaced $ matches',
    }),
    bracketMatching(),
    closeBrackets(),
    autocompletion(completion.length ? { override: completion, icons: true, defaultKeymap: true } : { icons: true }),
    // Like VS Code: Alt+click adds a cursor, Shift+Alt+drag selects a box (Ctrl+click is go to definition).
    EditorView.clickAddsSelectionRange.of((e) => e.altKey && !e.shiftKey),
    rectangularSelection({ eventFilter: (e) => e.altKey && e.shiftKey }),
    highlightActiveLine(),
    highlightSelectionMatches(),
    lintGutter(),
    linter((view) => diagnosticsFor(doc.path, view.state), {
      delay: 400,
      needsRefresh: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(compileChanged))),
    }),
    languageExtension(lang),
    kineticEditorTheme,
    kineticHighlight,
    // Tab accepts the suggestion when the list is open, like VS Code; otherwise it indents.
    Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
    keymap.of([
      // Ctrl+S belongs to the page (it saves the active tab), so it is not bound here and never saves twice.
      {
        key: 'F12',
        run: (view) => {
          const w = view.state.wordAt(view.state.selection.main.head);
          if (w) live.current?.onGoToDefinition(view.state.sliceDoc(w.from, w.to));
          return true;
        },
      },
      // Ctrl+G go to a line and Ctrl+H replace, as the docs list them.  They come before searchKeymap, whose Mod-g is
      // find next (F3 and Shift+Ctrl+G still find the next and previous match).  On a Mac they are VS Code's Mac keys:
      // Control+G goes to a line (Command+G stays find next, as in every Mac app) and Command+Option+F replaces
      // (Command+H hides the app).  CodeMirror's Tab focus key is already Shift+Option+M there (not Command+M).
      { key: 'Mod-g', mac: 'Ctrl-g', run: gotoLine, preventDefault: true },
      { key: 'Mod-h', mac: 'Mod-Alt-f', run: openReplace, preventDefault: true },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      // F8 (next problem) only: Ctrl+Shift+M is the page's Problems panel, not CodeMirror's own lint panel.
      ...lintKeymap.filter((b) => b.key !== 'Mod-Shift-m'),
      indentWithTab,
    ]),
    EditorView.domEventHandlers({
      // Ctrl+click (Command+click on a Mac, where Control+click opens the context menu) goes to the definition, like
      // VS Code and Android Studio.
      mousedown: (e, view) => {
        if (!isModKey(e) || e.button !== 0) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        const w = view.state.wordAt(pos);
        if (!w) return false;
        e.preventDefault();
        live.current?.onGoToDefinition(view.state.sliceDoc(w.from, w.to));
        return true;
      },
    }),
    // aria-describedby: how to Tab out of the editor (Tab indents here), as WCAG 2.1.2 asks (the hint is in CodeView).
    EditorView.contentAttributes.of(() => ({ 'aria-label': `Editing ${doc.path.split(/[\\/]/).pop()}`, 'aria-describedby': TAB_HELP_ID })),
    EditorView.updateListener.of((u) => {
      // An update from a state that is no longer the file's (it was replaced behind the view) must not put the old text
      // back: CodeView swaps the new state in.
      if (doc.state && u.startState !== doc.state) return;
      doc.state = u.state;
      if (u.docChanged) {
        const dirty = u.state.doc.toString() !== doc.saved;
        const f = useEditor.getState().open.find((x) => normPath(x.path) === normPath(doc.path));
        if (f && f.dirty !== dirty) patchFile(doc.path, { dirty });
        useEditor.setState((s) => ({ edits: s.edits + 1 }));
      }
      if (u.selectionSet || u.docChanged || u.focusChanged) {
        const sel = u.state.selection.main;
        const line = u.state.doc.lineAt(sel.head);
        live.current?.onCursor({ line: line.number, col: sel.head - line.from + 1, selected: Math.abs(sel.to - sel.from) });
      }
    }),
  ];
}

/** Line wrapping, switched per view without rebuilding the state. */
const wrapComp = new Compartment();

export function CodeView(p: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  /** The docs entry the view shows, so its scroll position is kept when another file (or page) replaces it. */
  const shown = useRef<DocEntry | null>(null);
  live.current = p;
  const reveal = useEditor((s) => s.reveal);
  const compile = useEditor((s) => s.compile);
  const diskVersion = useEditor((s) => s.diskVersion);
  const focus = useEditor((s) => s.focus);
  const focusPath = useEditor((s) => s.focusPath);

  // One view for the page's lifetime.
  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({ parent: host.current });
    view.current = v;
    liveViews.add(v);
    return () => {
      liveViews.delete(v);
      if (shown.current && v.state === shown.current.state) shown.current.scroll = v.scrollSnapshot();
      shown.current = null;
      v.destroy();
      view.current = null;
    };
  }, []);

  // Swap in the file's state (made on first show), with line wrapping when asked.  A reload from disk replaces the
  // shown file's state; a reload of another file leaves the view (and the keyboard focus) alone.
  useEffect(() => {
    const v = view.current;
    const d = docs.get(normPath(p.path));
    if (!v || !d) return;
    if (!d.state) d.state = EditorState.create({ doc: textOf(d), extensions: [extensionsFor(d), wrapComp.of(p.wrap ? EditorView.lineWrapping : [])] });
    const swapped = v.state !== d.state;
    // The shown file reloaded from disk (its state replaced): it stays where the student is scrolled now, not where it
    // was when they last left the tab (d.scroll).  A pixel offset, since the old snapshot's positions may not exist in
    // the new text.
    let keepTop: number | null = null;
    if (swapped) {
      const prev = shown.current;
      if (prev === d) keepTop = v.scrollDOM.scrollTop;
      else if (prev && v.state === prev.state) prev.scroll = v.scrollSnapshot();
      v.setState(d.state);
      shown.current = d;
    }
    // Line wrapping is a compartment, so changing it keeps the undo history.
    v.dispatch({ effects: wrapComp.reconfigure(p.wrap ? EditorView.lineWrapping : []) });
    if (keepTop != null) {
      const top = keepTop;
      v.requestMeasure({ read: () => null, write: () => void (v.scrollDOM.scrollTop = top) });
    } else if (swapped && d.scroll) v.dispatch({ effects: d.scroll });
    const sel = v.state.selection.main;
    const line = v.state.doc.lineAt(sel.head);
    p.onCursor({ line: line.number, col: sel.head - line.from + 1, selected: Math.abs(sel.to - sel.from) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.path, p.wrap, diskVersion]);

  // Take the keyboard focus when a file was opened or its tab clicked (not on arrow keys in the tab list).
  useEffect(() => {
    const v = view.current;
    if (!v || focus === focusAnswered || !focusPath || normPath(focusPath) !== normPath(p.path)) return;
    focusAnswered = focus;
    requestAnimationFrame(() => v.focus());
  }, [focus, focusPath, p.path]);

  // Go to a line (Problems, search results, outline, javac errors), once: the request is cleared when applied.
  useEffect(() => {
    const v = view.current;
    if (!v || !reveal || normPath(reveal.path) !== normPath(p.path) || reveal.seq === revealApplied) return;
    revealApplied = reveal.seq;
    useEditor.setState((s) => (s.reveal?.seq === reveal.seq ? { reveal: null } : {}));
    const n = Math.min(Math.max(reveal.line, 1), v.state.doc.lines);
    const line = v.state.doc.line(n);
    const pos = Math.min(line.from + Math.max((reveal.column ?? 1) - 1, 0), line.to);
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    v.focus();
  }, [reveal, p.path]);

  // New compiler results: lint again so the wavy lines update.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: compileChanged.of(null) });
    forceLinting(v);
  }, [compile]);

  return (
    <>
      <span id={TAB_HELP_ID} className="sr-only">
        Tab indents. To leave the editor, press Escape, then Tab. {shortcutLabel(editorKeys().tabFocus)} switches Tab
        between indenting and moving the focus.
      </span>
      <div className="ed-cm" ref={host} />
    </>
  );
}
/** The visually hidden hint the editor's content points at (aria-describedby). */
const TAB_HELP_ID = 'ed-tab-help';
