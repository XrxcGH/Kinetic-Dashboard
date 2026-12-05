// Code Editor > Markdown preview: the open file's (unsaved) text rendered as a paper page on a neutral backdrop, like
// a PDF viewer, with zoom and Export PDF.  Rendering is the Help page's safe renderer (docs/markdown.ts); links never
// navigate the app window (relative Markdown, image, and text links go to onOpenFile, web links to the system browser,
// and a link to a program or script is only shown in its folder, never run).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { LOCAL_FILE_SCHEME } from '@shared/names';
import { EmptyState } from '../../components/pageKit';
import { Icon } from '../../components/icons';
import { notify, notifyError } from '../../components/toast';
import { isElectron, native, openExternal } from '../../lib/ipc';
import { scrollBehavior } from '../../lib/a11y';
import { IS_MAC, showInFolderLabel } from '../../lib/platform';
import { canOpenWithSystem, docTitle, folderOf, linkTargetAllowed, renderMarkdown } from '../docs/markdown';
import { isTextPath } from './cm/languages';
import {
  DOC_CSS, DOC_ZOOM_STEPS, clampZoom, fileNameOf, fitWidthZoom, formatZoom, isImagePath, isMarkdownPath, localUrlsToFileUrls,
  pdfDefaultPath, pdfDocumentHtml, renderDelayMs, zoomInStep, zoomOutStep,
} from './previewLogic';
import './preview.css';

/** Side gutter of the backdrop around the page, px (matches .ed-md-scroll padding). */
const GUTTER = 24;

type ZoomMode = number | 'fit';

export function MarkdownPreview({ path, text, onOpenFile }: { path: string; text: string; onOpenFile?: (absPath: string) => void }) {
  // Debounced source: short files render on every keystroke, large ones 150 ms after typing stops.
  const [source, setSource] = useState(text);
  useEffect(() => {
    if (text === source) return;
    const t = window.setTimeout(() => setSource(text), renderDelayMs(text.length));
    return () => window.clearTimeout(t);
  }, [text, source]);

  const rendered = useMemo(() => {
    try {
      return { html: renderMarkdown(source, path).html, error: null as string | null };
    } catch (e) {
      return { html: '', error: e instanceof Error ? e.message : String(e) };
    }
  }, [source, path]);

  const scroller = useRef<HTMLDivElement>(null);
  const [innerWidth, setInnerWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setInnerWidth(el.clientWidth));
    ro.observe(el);
    setInnerWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const [mode, setMode] = useState<ZoomMode>(1);
  const zoom = mode === 'fit' ? fitWidthZoom(innerWidth, GUTTER) : clampZoom(mode, DOC_ZOOM_STEPS);
  const minZoom = DOC_ZOOM_STEPS[0];
  const maxZoom = DOC_ZOOM_STEPS[DOC_ZOOM_STEPS.length - 1];

  // Ctrl+wheel steps the zoom (a non-passive listener, so the page itself does not scroll or zoom).  On a Mac,
  // Command+wheel too (a trackpad pinch already arrives as Ctrl+wheel).
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || (IS_MAC && e.metaKey))) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      setMode(e.deltaY < 0 ? zoomInStep(zoomRef.current, DOC_ZOOM_STEPS) : zoomOutStep(zoomRef.current, DOC_ZOOM_STEPS));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onDocClick = (e: MouseEvent) => {
    // Never let a link navigate the app window: an <a> (SVG's too, whose xlink:href is never rewritten) or anything
    // else with an href.
    const a = (e.target as Element).closest('a, area, [href]');
    if (!a) return;
    e.preventDefault();
    const ext = a.getAttribute('data-ext');
    const anchor = a.getAttribute('data-anchor');
    const doc = a.getAttribute('data-doc');
    if (ext) {
      openExternal(ext, (err) => notifyError('Cannot open the link', err));
    } else if (anchor != null) {
      const target = scroller.current?.querySelector(`[id="${CSS.escape(anchor)}"]`);
      target?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    } else if (doc && linkTargetAllowed(doc, path)) {
      // Never a network path (it would send the user's NTLM credentials to that host), unless this file is on that
      // same share.  Text and code (a .bat or .js too) open in the editor, where they are only text.  Other files open in their
      // own app only when that cannot run anything (canOpenWithSystem); the rest are shown in their folder.
      if (onOpenFile && (isMarkdownPath(doc) || isImagePath(doc) || isTextPath(doc))) onOpenFile(doc);
      else if (!isElectron) return;
      else if (canOpenWithSystem(doc))
        void native.shell.openPath(doc).then((err) => {
          if (err) notify(`Cannot open ${fileNameOf(doc)}: ${err}`, 'err');
        });
      else void native.shell.showItemInFolder(doc);
    }
  };

  const [exporting, setExporting] = useState(false);
  const exportPdf = async () => {
    if (exporting) return;
    try {
      const out = await native.dialog.saveFile('Export PDF', pdfDefaultPath(path), [{ name: 'PDF document', extensions: ['pdf'] }]);
      if (!out) return;
      setExporting(true);
      // The latest text (not the debounced one), with local images as file URLs for the PDF window.
      const body = localUrlsToFileUrls(renderMarkdown(text, path).html, LOCAL_FILE_SCHEME);
      await native.doc.htmlToPdf(pdfDocumentHtml(docTitle(text, path), body), out, folderOf(path));
      notify(`Saved ${fileNameOf(out)}.`, 'ok', {
        title: 'PDF exported',
        action: { label: showInFolderLabel(), onClick: () => void native.shell.showItemInFolder(out) },
      });
    } catch (e) {
      notifyError('Could not export the PDF', e);
    } finally {
      setExporting(false);
    }
  };

  const name = fileNameOf(path);
  const zoomValue = mode === 'fit' ? 'fit' : String(clampZoom(mode, DOC_ZOOM_STEPS));
  const pageStyle = { '--ed-md-z': zoom } as CSSProperties;

  return (
    <div className="ed-md">
      <style>{DOC_CSS}</style>
      <div className="ed-md-bar" role="group" aria-label="Preview controls">
        <div className="ed-md-zoom">
          <button
            type="button"
            className="btn small ghost icon"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={zoom <= minZoom + 1e-6}
            onClick={() => setMode(zoomOutStep(zoom, DOC_ZOOM_STEPS))}
          >
            <Icon name="minus" />
          </button>
          <select
            className="select small ed-md-zoom-select"
            aria-label="Zoom level"
            value={zoomValue}
            onChange={(e) => setMode(e.target.value === 'fit' ? 'fit' : Number(e.target.value))}
          >
            <option value="fit">Fit width ({formatZoom(fitWidthZoom(innerWidth, GUTTER))})</option>
            {mode !== 'fit' && !DOC_ZOOM_STEPS.includes(zoom) && <option value={String(zoom)}>{formatZoom(zoom)}</option>}
            {DOC_ZOOM_STEPS.map((s) => (
              <option key={s} value={String(s)}>
                {formatZoom(s)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn small ghost icon"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={zoom >= maxZoom - 1e-6}
            onClick={() => setMode(zoomInStep(zoom, DOC_ZOOM_STEPS))}
          >
            <Icon name="plus" />
          </button>
          <button type="button" className="btn small ghost" aria-pressed={mode === 'fit'} onClick={() => setMode(mode === 'fit' ? 1 : 'fit')}>
            Fit width
          </button>
        </div>
        <span className="ed-md-bar-spacer" />
        <button
          type="button"
          className={`btn small${exporting ? ' busy' : ''}`}
          onClick={() => void exportPdf()}
          disabled={!isElectron || !!rendered.error}
          title={isElectron ? `Save ${name} as a PDF` : 'Export PDF is available in the Kinetic desktop app'}
        >
          {!exporting && <Icon name="download" />}
          {exporting ? 'Exporting…' : 'Export PDF…'}
        </button>
      </div>
      <div ref={scroller} className="ed-md-scroll" tabIndex={0} role="region" aria-label={`Preview of ${name}`}>
        {rendered.error ? (
          <EmptyState icon="alert" title="This file could not be previewed">
            {rendered.error}
          </EmptyState>
        ) : (
          <div className="ed-md-page" style={pageStyle}>
            {source.trim() ? (
              <article className="ed-md-doc" onClick={onDocClick} onAuxClick={(e) => e.preventDefault()} dangerouslySetInnerHTML={{ __html: rendered.html }} />
            ) : (
              <article className="ed-md-doc">
                <p className="ed-md-empty">This file is empty. Type in the editor to see the preview here.</p>
              </article>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
