// Compiler messages from a Check (gradle :TeamCode:compileDebugJavaWithJavac --console=plain) or a Build, turned into
// Problems-panel diagnostics.
//
// javac prints each diagnostic as a header line, then (usually) the source line and a caret line under the offending
// column, then indented detail lines:
//
//   C:\...\TeamCode\src\main\java\org\firstinspires\ftc\teamcode\Drive.java:42: error: cannot find symbol
//           leftFrnt.setPower(1);
//           ^
//     symbol:   variable leftFrnt
//     location: class Drive
//
// The details are folded into the message on new lines; the caret gives the column.  Gradle noise ("> Task ...",
// "Note: ...", "2 errors", "BUILD FAILED") is skipped, a diagnostic Gradle prints twice is kept once, and trailing
// carriage returns are ignored, and a Gradle "e: " / "w: " or "[javac] " prefix is dropped.  Kotlin messages ("e: file:///C:/.../Foo.kt:10:5 Unresolved reference: x") are read too.
// Pure: no React, no I/O.

export interface JavacDiagnostic {
  /** Absolute path as the compiler printed it (Windows or Unix); file:// URIs are turned into paths. */
  file: string;
  /** 1-based line. */
  line: number;
  /** 1-based column, when the compiler showed one (javac: from the caret line). */
  column?: number;
  severity: 'error' | 'warning';
  /** The summary line, then any detail lines ("symbol: variable x", "location: class Foo"), one per line. */
  message: string;
}

/** "path/Foo.java:42: error: message" (the path may hold a drive letter, so the match is lazy up to ".java:N:"). */
const JAVAC_HEADER = /^\s*(?:\[\w+\]\s+|[ew]:\s+)?(.+?\.java):(\d+):\s*(error|warning):\s?(.*)$/;
/** Kotlin 1.9+: "e: file:///C:/x/Foo.kt:10:5 message"; also without the URI scheme. */
const KOTLIN_HEADER = /^\s*([ew]):\s+(?:file:\/\/)?(.+?\.kts?):(\d+):(\d+):?\s+(.*)$/;
/** Older Kotlin: "e: C:\x\Foo.kt: (10, 5): message". */
const KOTLIN_OLD_HEADER = /^\s*([ew]):\s+(.+?\.kts?):\s*\((\d+),\s*(\d+)\):\s*(.*)$/;
/** javac's labeled detail lines; also accepted before a source echo (some diagnostics have no source line). */
const DETAIL_LABEL = /^\s+(symbol|location|required|found|reason|where|actual|expected|bounds|inferred|lower bounds|upper bounds)\s*:\s*(.*)$/;
/** A caret line: only whitespace and one "^" (tolerating "~" underlines some tools add). */
const CARET = /^([ \t]*)\^[~ \t]*$/;

const TAB = 8;

/** Visual width of a run of spaces and tabs, with tab stops every 8 columns. */
function visualWidth(s: string): number {
  let w = 0;
  for (const ch of s) w = ch === '\t' ? (Math.floor(w / TAB) + 1) * TAB : w + 1;
  return w;
}

/**
 * The 1-based column the caret points at in `source`.  javac copies the source's tabs into the caret line, so the
 * caret's character index is the column - 1; when a tool expanded the tabs into spaces instead, the caret's visual
 * position is mapped back onto the source line (tab stops of 8).  Both give the same answer when the tabs were copied.
 */
export function caretColumn(source: string, caretLine: string): number {
  const prefix = CARET.exec(caretLine)?.[1] ?? caretLine.slice(0, Math.max(0, caretLine.indexOf('^')));
  if (!prefix.includes('\t') && !source.includes('\t')) return prefix.length + 1;
  const target = visualWidth(prefix);
  let w = 0;
  let i = 0;
  while (i < source.length && w < target) {
    w = source[i] === '\t' ? (Math.floor(w / TAB) + 1) * TAB : w + 1;
    i++;
  }
  // Past the end of the source (javac points one past the last character for "';' expected").
  return i + 1 + Math.max(0, target - w);
}

/** "file:///C:/a%20b/Foo.kt" -> "C:/a b/Foo.kt"; "/home/x/Foo.kt" stays. */
function uriToPath(p: string): string {
  let out = p;
  if (/^\/[A-Za-z]:[\\/]/.test(out)) out = out.slice(1);
  if (/%[0-9A-Fa-f]{2}/.test(out)) {
    try {
      out = decodeURIComponent(out);
    } catch {
      // Not valid percent-encoding: keep the path as printed.
    }
  }
  return out;
}

interface Pending {
  diag: JavacDiagnostic;
  details: string[];
  /** 'source': the next line is the echoed source; 'caret': the caret line; 'details': indented details. */
  expect: 'source' | 'caret' | 'details';
  source: string | null;
  /**
   * The header's own indent.  Gradle 9 repeats the compiler output under "* What went wrong:" indented by two
   * spaces; the lines under such a header lose that indent, so the caret column and the "1 error" line read as they do
   * in the first copy (and the repeat is dropped as a duplicate).
   */
  indent: string;
}

/** Reads javac (and Kotlin) diagnostics from console lines, in the order printed, without duplicates. */
export function parseJavacOutput(lines: string[]): JavacDiagnostic[] {
  const out: JavacDiagnostic[] = [];
  const seen = new Set<string>();
  // A holder rather than a `let`, so the closures below can replace it without confusing TypeScript's narrowing.
  const st: { cur: Pending | null } = { cur: null };

  const push = (d: JavacDiagnostic) => {
    const key = `${d.file}\u0000${d.line}\u0000${d.column ?? ''}\u0000${d.severity}\u0000${d.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(d);
  };

  const finish = () => {
    const p = st.cur;
    if (!p) return;
    if (p.details.length) p.diag.message = [p.diag.message, ...p.details].join('\n');
    push(p.diag);
    st.cur = null;
  };

  /** Starts a diagnostic when the line is a header; false otherwise. */
  const header = (line: string): boolean => {
    const j = JAVAC_HEADER.exec(line);
    if (j) {
      finish();
      st.cur = {
        diag: { file: j[1].trim(), line: Number(j[2]), severity: j[3] as 'error' | 'warning', message: j[4].trim() },
        details: [], expect: 'source', source: null, indent: /^[ \t]*/.exec(line)?.[0] ?? '',
      };
      return true;
    }
    const k = KOTLIN_HEADER.exec(line) ?? KOTLIN_OLD_HEADER.exec(line);
    if (k) {
      finish();
      // Kotlin prints no source echo or details: record it at once.
      push({
        file: uriToPath(k[2].trim()), line: Number(k[3]), column: Number(k[4]),
        severity: k[1] === 'e' ? 'error' : 'warning', message: k[5].trim(),
      });
      return true;
    }
    return false;
  };

  for (const raw of lines) {
    const full = raw.replace(/\r+$/, '');
    if (header(full)) continue;
    const p = st.cur;
    if (!p) continue;
    const line = p.indent && full.startsWith(p.indent) ? full.slice(p.indent.length) : full;
    if (p.expect === 'source') {
      const label = DETAIL_LABEL.exec(line);
      if (label) {
        p.expect = 'details';
        p.details.push(`${label[1]}: ${label[2].trim()}`);
      } else if (CARET.test(line)) {
        // A caret with no source echo: its index is still the column - 1.
        p.diag.column = caretColumn('', line);
        p.expect = 'details';
      } else if (line.trim() === '') {
        finish();
      } else {
        p.source = line;
        p.expect = 'caret';
      }
      continue;
    }
    if (p.expect === 'caret') {
      p.expect = 'details';
      if (CARET.test(line)) {
        p.diag.column = caretColumn(p.source ?? '', line);
        continue;
      }
      // The line after the header was not a source echo after all: read this one as a detail (or the end).
    }
    // Details: indented, non-blank lines that are not Gradle's own output.
    if (/^\s+\S/.test(line)) {
      const label = DETAIL_LABEL.exec(line);
      p.details.push(label ? `${label[1]}: ${label[2].trim()}` : line.trim());
    } else {
      finish();
    }
  }
  finish();
  return out;
}
