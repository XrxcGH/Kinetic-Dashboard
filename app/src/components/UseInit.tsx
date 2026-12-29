import { useEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';

/** A click this soon after the button appeared was meant for what stood there before. */
const NEW_MS = 700;

/** "Use Auto Red": takes an OpMode initialized elsewhere as the one to start (robot/initGuard.ts).  Give it the name as its key. */
export function UseInit({ name, className = '', title, style, onUse, children }: { name: string; className?: string; title?: string; style?: CSSProperties; onUse(e: MouseEvent): void; children?: ReactNode }) {
  const since = useRef(Infinity);
  useEffect(() => {
    since.current = performance.now();
  }, []);
  return (
    <button type="button" className={`btn small ${className}`} title={title} style={style} onClick={(e) => performance.now() - since.current >= NEW_MS && onUse(e)}>
      <span className="truncate">{children ?? `Use ${name}`}</span>
    </button>
  );
}