// Code Editor previews (Markdown and images): file kinds, MIME types, zoom steps, sizes, and the standalone HTML
// document a Markdown file is printed from (Export PDF).  Pure (no React, no DOM, no CSS imports), so node --test can
// import it directly.  The paper look (DOC_CSS) lives here once and is used by both the live preview and the PDF.

// ---------------------------------------------------------------- file kinds

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

const MARKDOWN_EXT = new Set(['md', 'markdown', 'mdown', 'mkd']);

/** The file name of a path (either separator). */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Lowercase extension without the dot ('' when there is none, and for dotfiles such as ".gitignore"). */
export function extOf(path: string): string {
  const name = fileNameOf(path);
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** The MIME type of an image the viewer shows, by extension, or null for anything else. */
export function imageMime(path: string): string | null {
  return IMAGE_MIME[extOf(path)] ?? null;
}

export function isImagePath(path: string): boolean {
  return imageMime(path) != null;
}

export function isSvgPath(path: string): boolean {
  return extOf(path) === 'svg';
}

export function isMarkdownPath(path: string): boolean {
  return MARKDOWN_EXT.has(extOf(path));
}

/** "notes.md" -> "notes.pdf" (a name with no extension gets ".pdf" added). */
export function pdfFileName(path: string): string {
  const name = fileNameOf(path);
  const i = name.lastIndexOf('.');
  return (i > 0 ? name.slice(0, i) : name) + '.pdf';
}

/** The PDF next to the Markdown file: the default path of the Export PDF save dialog. */
export function pdfDefaultPath(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i >= 0 ? path.slice(0, i + 1) + pdfFileName(path) : pdfFileName(path);
}

// ---------------------------------------------------------------- sizes and zoom

/** "812 B", "14.2 KB", "3.4 MB" (1024-based, one decimal under 100). */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v < 100 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}

/** 1.25 -> "125%" (rounded to a whole percent, at least 1%). */
export function formatZoom(z: number): string {
  return `${Math.max(1, Math.round(z * 100))}%`;
}

/** Zoom steps of the Markdown page (1 = 100%). */
export const DOC_ZOOM_STEPS: readonly number[] = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
/** Zoom steps of the image viewer (1 = actual pixels). */
export const IMAGE_ZOOM_STEPS: readonly number[] = [0.05, 0.1, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20];

const EPS = 1e-6;

export function clampZoom(z: number, steps: readonly number[]): number {
  if (!Number.isFinite(z) || z <= 0) return 1;
  return Math.min(steps[steps.length - 1], Math.max(steps[0], z));
}

/** The next step above z (z itself need not be a step, e.g. a fit-to-window scale); stays at the top step. */
export function zoomInStep(z: number, steps: readonly number[]): number {
  return steps.find((s) => s > z + EPS) ?? steps[steps.length - 1];
}

/** The next step below z; stays at the bottom step. */
export function zoomOutStep(z: number, steps: readonly number[]): number {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i] < z - EPS) return steps[i];
  return steps[0];
}

/** Smooth Ctrl+wheel zoom: one notch (deltaY 100) scales by about 1.2, clamped to the steps' range. */
export function wheelZoom(z: number, deltaY: number, steps: readonly number[]): number {
  const d = Math.max(-300, Math.min(300, deltaY));
  return clampZoom(z * Math.exp((-d / 100) * Math.log(1.2)), steps);
}

/**
 * Fit-to-window scale of an image (VS Code style): small images stay at 100%, large ones shrink to fit the box.
 * Returns 1 when any size is unknown.
 */
export function fitScale(imgW: number, imgH: number, boxW: number, boxH: number): number {
  if (!(imgW > 0 && imgH > 0 && boxW > 0 && boxH > 0)) return 1;
  return Math.min(1, boxW / imgW, boxH / imgH);
}

/** Raster images past 200% show crisp pixels (image-rendering: pixelated); SVG never does. */
export function pixelatedAt(zoom: number, svg: boolean): boolean {
  return !svg && zoom > 2 + EPS;
}

/** Width of the Markdown page at 100%: US Letter, 8.5 in at 96 px per inch. */
export const PAGE_WIDTH_PX = 816;

/** The zoom at which the page fills a scroller of the given inner width (side gutter included). */
export function fitWidthZoom(innerWidth: number, gutter: number): number {
  if (!(innerWidth > 0)) return 1;
  return clampZoom((innerWidth - 2 * gutter) / PAGE_WIDTH_PX, DOC_ZOOM_STEPS);
}

/** Re-render delay of the live Markdown preview: immediate for short files, 150 ms once the text is large. */
export function renderDelayMs(textLength: number): number {
  return textLength > 20_000 ? 150 : 0;
}

// ---------------------------------------------------------------- PDF document

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * renderMarkdown points local images at `<scheme>://local/<path>`; the PDF window loads its page from a file, so
 * those become file:/// URLs there.
 */
export function localUrlsToFileUrls(html: string, scheme: string): string {
  const esc = scheme.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.replace(new RegExp(`${esc}://local/`, 'g'), 'file:///');
}

/**
 * The paper look of a rendered Markdown document, scoped to `.ed-md-doc`: a Groundwork Paper page (#fbf9f6, never pure
 * white on screen; white when printed) with Graphite text in both app themes, like a PDF.  Colors are fixed on purpose
 * (the page is paper, not app chrome) and every text color reaches WCAG AA on its background (tests/editor): text
 * #1c2126, secondary #575d63, Iris links #6b4a94, and warm neutral fills for code, quotes, and table heads.
 */
export const DOC_CSS = `
.ed-md-doc {
  color: #1c2126;
  background: #fbf9f6;
  font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, Roboto, 'Helvetica Neue', Arial, sans-serif;
  font-size: 15px;
  line-height: 1.65;
  overflow-wrap: break-word;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.ed-md-doc > :first-child { margin-top: 0; }
.ed-md-doc > :last-child { margin-bottom: 0; }
.ed-md-doc h1, .ed-md-doc h2, .ed-md-doc h3, .ed-md-doc h4, .ed-md-doc h5, .ed-md-doc h6 {
  font-family: 'Archivo', 'Inter', 'Segoe UI', system-ui, -apple-system, Arial, sans-serif;
  color: #161a1e;
  line-height: 1.25;
  overflow-wrap: anywhere;
  break-after: avoid;
  page-break-after: avoid;
}
.ed-md-doc h1 { font-size: 30px; letter-spacing: -0.02em; margin: 0 0 18px; padding-bottom: 10px; border-bottom: 2px solid #6b4a94; }
.ed-md-doc h2 { font-size: 22px; margin: 32px 0 12px; padding-bottom: 6px; border-bottom: 1px solid #dcd6ca; }
.ed-md-doc h3 { font-size: 18px; margin: 26px 0 8px; }
.ed-md-doc h4 { font-size: 15.5px; margin: 20px 0 6px; }
.ed-md-doc h5, .ed-md-doc h6 { font-size: 13px; margin: 18px 0 6px; color: #575d63; text-transform: uppercase; letter-spacing: 0.08em; }
.ed-md-doc p, .ed-md-doc ul, .ed-md-doc ol, .ed-md-doc pre, .ed-md-doc blockquote, .ed-md-doc .table-wrap, .ed-md-doc dl { margin: 0 0 14px; }
.ed-md-doc ul, .ed-md-doc ol { padding-left: 1.6em; }
.ed-md-doc li { margin: 4px 0; }
.ed-md-doc li::marker { color: #6b4a94; }
.ed-md-doc li > p { margin: 0 0 6px; }
.ed-md-doc li > ul, .ed-md-doc li > ol { margin: 4px 0; }
.ed-md-doc li.task { list-style: none; margin-left: -1.4em; }
.ed-md-doc li.task > input[type='checkbox'] { margin: 0 8px 0 0; vertical-align: -2px; accent-color: #6b4a94; }
.ed-md-doc a { color: #6b4a94; text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; }
.ed-md-doc a:hover { color: #4e356e; text-decoration-thickness: 2px; }
.ed-md-doc strong { font-weight: 700; }
.ed-md-doc code {
  font-family: 'Cascadia Mono', Consolas, 'SF Mono', Menlo, ui-monospace, monospace;
  font-size: 0.86em;
  color: #1c2126;
  background: #f1ede6;
  border: 1px solid #e5e0d6;
  border-radius: 4px;
  padding: 1px 5px;
  overflow-wrap: anywhere;
}
.ed-md-doc pre {
  background: #f4f1eb;
  border: 1px solid #dcd6ca;
  border-radius: 6px;
  padding: 12px 14px;
  overflow: auto;
  line-height: 1.5;
}
.ed-md-doc pre code { background: none; border: 0; padding: 0; font-size: 13px; overflow-wrap: normal; white-space: pre; }
.ed-md-doc blockquote {
  margin-left: 0;
  margin-right: 0;
  padding: 8px 16px;
  border-left: 4px solid #6b4a94;
  background: #f4f1eb;
  color: #3a4047;
}
.ed-md-doc blockquote > :last-child { margin-bottom: 0; }
.ed-md-doc .table-wrap { overflow-x: auto; }
.ed-md-doc table { border-collapse: collapse; width: 100%; font-size: 14px; line-height: 1.45; }
.ed-md-doc th, .ed-md-doc td { border: 1px solid #d3ccbf; padding: 7px 10px; text-align: left; vertical-align: top; }
.ed-md-doc th { background: #efebe4; color: #2a3036; font-weight: 700; }
.ed-md-doc tr { break-inside: avoid; page-break-inside: avoid; }
.ed-md-doc img { max-width: 100%; height: auto; break-inside: avoid; page-break-inside: avoid; }
.ed-md-doc hr { border: 0; border-top: 1px solid #dcd6ca; margin: 24px 0; }
.ed-md-doc mark { background: #ffe9a8; color: #1c2126; padding: 0 2px; border-radius: 2px; }
.ed-md-doc kbd {
  font-family: 'Cascadia Mono', Consolas, 'SF Mono', Menlo, ui-monospace, monospace;
  font-size: 0.82em;
  padding: 1px 5px;
  border: 1px solid #c2bbae;
  border-bottom-width: 2px;
  border-radius: 4px;
  background: #f4f1eb;
  color: #2a3036;
}
`;

/** Print rules: US Letter with one-inch-ish margins, code wraps instead of being cut off, no app chrome. */
const PRINT_CSS = `
@page { size: Letter; margin: 0.75in 0.8in; }
html, body { margin: 0; padding: 0; background: #ffffff; }
@media print {
  .ed-md-doc { background: #ffffff; }
  .ed-md-doc pre { white-space: pre-wrap; overflow: visible; }
  .ed-md-doc pre code { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ed-md-doc .table-wrap { overflow: visible; }
  .ed-md-doc a { text-decoration: underline; }
}
`;

/** A complete, standalone HTML document for native.doc.htmlToPdf: the paper look, print CSS, and no scripts. */
export function pdfDocumentHtml(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="light">
<title>${escapeHtml(title)}</title>
<style>${DOC_CSS}${PRINT_CSS}</style>
</head>
<body>
<article class="ed-md-doc">
${bodyHtml}
</article>
</body>
</html>
`;
}
