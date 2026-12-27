// A camera stream's latest picture as pixels, for picking colors and for the mask preview.
import { useEffect, useRef, useState } from 'react';

const FRAME_MS = 250;
const WORK_WIDTH = 480;
const STREAM_WAIT_MS = 6000;

const CORS_MESSAGE = 'The camera server does not allow the app to read its picture (no CORS header), so the tuner cannot pick colors or show the mask.';

/**
 * The camera stream's latest picture as pixels, about 4 times a second (at most 480 px wide): a hidden <img> on the
 * stream (CORS, like the frame library), drawn on a canvas.  Keeps the last picture while `frozen`.  `natural` is the
 * stream's own size (before the 480 px scaling), the robot's image size when the robot does not publish one.
 */
export function useStreamFrame(url: string | null, camera: string, frozen: boolean): { frame: ImageData | null; natural: { w: number; h: number } | null; problem: string | null } {
  const [frame, setFrame] = useState<ImageData | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;
  useEffect(() => {
    setFrame(null);
    setNatural(null);
    setProblem(null);
    if (!url) return;
    const img = document.createElement('img');
    img.crossOrigin = 'anonymous';
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    img.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(img);
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const started = Date.now();
    let seen = false;
    img.onerror = () => setProblem(`${camera} did not answer, or its camera server does not allow the app to read its picture.`);
    img.src = `${url}${url.includes('?') ? '&' : '?'}k=${Date.now()}`;
    const id = window.setInterval(() => {
      if (!ctx) return;
      if (!img.naturalWidth) {
        if (!seen && Date.now() - started > STREAM_WAIT_MS) setProblem(`No picture from ${camera} yet.`);
        return;
      }
      seen = true;
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      setNatural((n) => (n && n.w === nw && n.h === nh ? n : { w: nw, h: nh }));
      if (frozenRef.current) return;
      const s = Math.min(1, WORK_WIDTH / img.naturalWidth);
      const w = Math.max(1, Math.round(img.naturalWidth * s));
      const h = Math.max(1, Math.round(img.naturalHeight * s));
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      ctx.drawImage(img, 0, 0, w, h);
      try {
        setFrame(ctx.getImageData(0, 0, w, h));
        setProblem(null);
      } catch {
        window.clearInterval(id);
        setProblem(CORS_MESSAGE);
      }
    }, FRAME_MS);
    return () => {
      window.clearInterval(id);
      img.onerror = null;
      img.removeAttribute('src');
      img.remove();
    };
  }, [url, camera]);
  return { frame, natural, problem };
}
