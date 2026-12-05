// Code Editor > image viewer (VS Code style): fit to the window by default, zoom buttons and Ctrl+wheel, 100%, crisp
// pixels past 200% for raster images, a checkerboard, light, or dark backdrop, and a status line (pixel size, file
// size, zoom).  The file is read through IPC into a Blob URL (revoked on change and unmount); SVG is shown through
// <img>, which never runs its scripts.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { EmptyState } from '../../components/pageKit';
import { Icon } from '../../components/icons';
import { Seg } from '../../components/pickers';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { IS_MAC } from '../../lib/platform';
import {
  IMAGE_ZOOM_STEPS, clampZoom, extOf, fileNameOf, fitScale, formatBytes, formatZoom, imageMime, isSvgPath, pixelatedAt,
  wheelZoom, zoomInStep, zoomOutStep,
} from './previewLogic';
import './preview.css';

/** readBinary refuses files above 32 MB. */
const MAX_BYTES = 32 * 1024 * 1024;
/** Space kept around a fitted image, px (each side). */
const FIT_PAD = 16;

type Backdrop = 'checker' | 'light' | 'dark';
type ZoomMode = number | 'fit';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; url: string; bytes: number }
  | { kind: 'error'; reason: 'web' | 'unsupported' | 'tooLarge' | 'unreadable' | 'broken'; detail?: string };

const BACKDROPS: { value: Backdrop; label: string; title: string }[] = [
  { value: 'checker', label: 'Checker', title: 'Checkerboard behind transparent pixels' },
  { value: 'light', label: 'Light', title: 'White behind transparent pixels' },
  { value: 'dark', label: 'Dark', title: 'Black behind transparent pixels' },
];
const BACKDROP_KEY = 'kinetic.editor.imageBackdrop';

function savedBackdrop(): Backdrop {
  try {
    const v = localStorage.getItem(BACKDROP_KEY);
    if (v === 'checker' || v === 'light' || v === 'dark') return v;
  } catch {
    /* ignore */
  }
  return 'checker';
}

export function ImageView({ path, version, onEditText }: { path: string; version?: number; onEditText?: () => void }) {
  const svg = isSvgPath(path);
  const name = fileNameOf(path);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [natural, setNatural] = useState<{ w: number; h: number; intrinsic: boolean } | null>(null);
  const [mode, setMode] = useState<ZoomMode>('fit');
  const [backdrop, setBackdropState] = useState<Backdrop>(savedBackdrop);
  const setBackdrop = (b: Backdrop) => {
    setBackdropState(b);
    try {
      localStorage.setItem(BACKDROP_KEY, b);
    } catch {
      /* ignore */
    }
  };

  // A new file starts fitted to the window; a reload of the same file (version) keeps the zoom.
  useEffect(() => {
    setMode('fit');
    setNatural(null);
    setLoad({ kind: 'loading' });
  }, [path]);

  // Read the file into a Blob URL.  The previous image stays on screen while the same file reloads.
  const urlRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const mime = imageMime(path);
    if (!isElectron) {
      setLoad({ kind: 'error', reason: 'web' });
      return;
    }
    if (!mime) {
      setLoad({ kind: 'error', reason: 'unsupported' });
      return;
    }
    void (async () => {
      try {
        const st = await native.fs.stat(path).catch(() => null);
        if (st && st.size > MAX_BYTES) {
          if (!cancelled) setLoad({ kind: 'error', reason: 'tooLarge', detail: formatBytes(st.size) });
          return;
        }
        const data = await native.fs.readBinary(path);
        if (cancelled) return;
        const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = url;
        setLoad({ kind: 'ready', url, bytes: data.byteLength });
      } catch (e) {
        if (!cancelled) setLoad({ kind: 'error', reason: 'unreadable', detail: ipcErrorText(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [path, version]);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    },
    [],
  );

  // Size of the stage, for fit to window.
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const measure = useCallback(() => {
    const el = stage.current;
    if (el) setBox({ w: el.clientWidth, h: el.clientHeight });
  }, []);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [measure, load.kind]);

  const fit = natural ? fitScale(natural.w, natural.h, box.w - 2 * FIT_PAD, box.h - 2 * FIT_PAD) : 1;
  const zoom = mode === 'fit' ? fit : clampZoom(mode, IMAGE_ZOOM_STEPS);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // Ctrl+wheel zooms around the pointer: the point under it stays put after the zoom.  On a Mac, Command+wheel too (a
  // trackpad pinch already arrives as Ctrl+wheel).
  const anchor = useRef<{ x: number; y: number; px: number; py: number; ratio: number } | null>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || (IS_MAC && e.metaKey))) return;
      e.preventDefault();
      const from = zoomRef.current;
      const to = wheelZoom(from, e.deltaY, IMAGE_ZOOM_STEPS);
      if (Math.abs(to - from) < 1e-6) return;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      anchor.current = { x: el.scrollLeft + px, y: el.scrollTop + py, px, py, ratio: to / from };
      setMode(to);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [load.kind]);
  useLayoutEffect(() => {
    const el = stage.current;
    const a = anchor.current;
    anchor.current = null;
    if (!el || !a) return;
    el.scrollLeft = a.x * a.ratio - a.px;
    el.scrollTop = a.y * a.ratio - a.py;
  }, [zoom]);

  const onImgLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    // An SVG without a width and height has no size of its own: it is shown at 300 x 150, like a browser does.
    const intrinsic = img.naturalWidth > 0 && img.naturalHeight > 0;
    setNatural({ w: intrinsic ? img.naturalWidth : 300, h: intrinsic ? img.naturalHeight : 150, intrinsic });
  };
  const onImgError = () => setLoad({ kind: 'error', reason: 'broken' });

  const editAsText =
    svg && onEditText ? (
      <button type="button" className="btn small" onClick={onEditText}>
        <Icon name="code" />
        Edit as text
      </button>
    ) : null;

  if (load.kind === 'error') {
    const msg: Record<typeof load.reason, { title: string; text: string }> = {
      web: { title: 'Images open in the desktop app', text: 'The image viewer reads files from this computer, so it runs in the Kinetic desktop app.' },
      unsupported: { title: 'This file type cannot be shown', text: 'The viewer shows PNG, JPEG, GIF, WebP, BMP, ICO, and SVG images.' },
      tooLarge: {
        title: 'This image is too large to preview',
        text: `${name} is ${load.detail ?? 'over 32 MB'}; the viewer opens images up to 32 MB.`,
      },
      unreadable: { title: 'This image could not be read', text: load.detail ? `${name}: ${load.detail}` : `${name} could not be opened.` },
      broken: {
        title: 'This image could not be displayed',
        text: svg ? `${name} is not a valid SVG image. Open it as text to fix it.` : `${name} is damaged or is not really a ${extOf(path).toUpperCase()} image.`,
      },
    };
    const m = msg[load.reason];
    return (
      <div className="ed-img ed-img-error">
        <EmptyState icon="alert" title={m.title} actions={editAsText}>
          {m.text}
        </EmptyState>
      </div>
    );
  }

  const ready = load.kind === 'ready' && natural != null;
  const w = natural ? Math.max(1, Math.round(natural.w * zoom)) : undefined;
  const h = natural ? Math.max(1, Math.round(natural.h * zoom)) : undefined;
  const imgStyle: CSSProperties = natural ? { width: w, height: h } : { visibility: 'hidden' };
  const minZoom = IMAGE_ZOOM_STEPS[0];
  const maxZoom = IMAGE_ZOOM_STEPS[IMAGE_ZOOM_STEPS.length - 1];

  return (
    <div className="ed-img">
      <div className="ed-img-bar" role="group" aria-label="Image controls">
        <div className="ed-img-zoom">
          <button
            type="button"
            className="btn small ghost icon"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={!ready || zoom <= minZoom + 1e-6}
            onClick={() => setMode(zoomOutStep(zoom, IMAGE_ZOOM_STEPS))}
          >
            <Icon name="minus" />
          </button>
          <span className="ed-img-zoom-value" aria-hidden>
            {formatZoom(zoom)}
          </span>
          <button
            type="button"
            className="btn small ghost icon"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={!ready || zoom >= maxZoom - 1e-6}
            onClick={() => setMode(zoomInStep(zoom, IMAGE_ZOOM_STEPS))}
          >
            <Icon name="plus" />
          </button>
          <button type="button" className="btn small ghost" aria-pressed={mode === 'fit'} disabled={!ready} onClick={() => setMode('fit')}>
            Fit
          </button>
          <button
            type="button"
            className="btn small ghost"
            aria-pressed={mode !== 'fit' && Math.abs(zoom - 1) < 1e-6}
            disabled={!ready}
            onClick={() => setMode(1)}
            title="Actual size"
          >
            100%
          </button>
        </div>
        <div className="ed-img-backdrop">
          <Seg<Backdrop> ariaLabel="Background" value={backdrop} options={BACKDROPS} onChange={setBackdrop} />
        </div>
        <span className="ed-img-bar-spacer" />
        {editAsText}
      </div>
      <div ref={stage} className="ed-img-stage" tabIndex={0} role="region" aria-label={`Image ${name}`}>
        {load.kind === 'ready' ? (
          <div className="ed-img-canvas">
            <img
              key={load.url}
              src={load.url}
              alt={name}
              draggable={false}
              onLoad={onImgLoad}
              onError={onImgError}
              className={`ed-img-pic ed-img-bg-${backdrop}${pixelatedAt(zoom, svg) ? ' ed-img-pixelated' : ''}`}
              style={imgStyle}
            />
          </div>
        ) : (
          <div className="ed-img-loading">
            <span className="spinner" aria-hidden />
            <span>Loading {name}…</span>
          </div>
        )}
      </div>
      <div className="ed-img-status">
        {ready && natural ? (
          <>
            <span>{natural.intrinsic ? `${natural.w} × ${natural.h} px` : 'No fixed size (scalable)'}</span>
            <span>{formatBytes(load.kind === 'ready' ? load.bytes : 0)}</span>
            <span>{svg ? 'SVG' : extOf(path).toUpperCase()}</span>
            <span>Zoom {formatZoom(zoom)}</span>
          </>
        ) : (
          <span>Loading…</span>
        )}
      </div>
    </div>
  );
}
