// An <img> on a camera's MJPEG stream that ends the stream when it goes away.  An MJPEG response never finishes, and
// Chromium keeps loading it for an image that has only left the page, so each visit to a page with a camera would hold
// one more of the six connections it allows per host, until no request to the robot gets through.  Taking the source
// off the element ends the request at once.
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ImgHTMLAttributes } from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { src: string };

export const StreamImage = forwardRef<HTMLImageElement, Props>(function StreamImage({ src, ...rest }, ref) {
  const own = useRef<HTMLImageElement>(null);
  useImperativeHandle(ref, () => own.current as HTMLImageElement, []);
  // The effect sets the source (not a prop), so a source taken off by a cleanup always comes back with the next run.
  useLayoutEffect(() => {
    const img = own.current;
    if (!img) return;
    img.src = src;
    return () => img.removeAttribute('src');
  }, [src]);
  return <img {...rest} ref={own} />;
});
