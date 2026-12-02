// Helpers of the log views: search highlighting and a scroll box that stays pinned to the newest line.
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Wraps case-insensitive matches of q in <mark>. */
export function highlight(text: string, q: string): ReactNode {
  if (!q) return text;
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  let i = lower.indexOf(ql);
  if (i < 0) return text;
  const parts: ReactNode[] = [];
  let start = 0;
  let k = 0;
  while (i >= 0 && k < 50) {
    if (i > start) parts.push(text.slice(start, i));
    parts.push(<mark key={k++}>{text.slice(i, i + q.length)}</mark>);
    start = i + q.length;
    i = lower.indexOf(ql, start);
  }
  parts.push(text.slice(start));
  return <>{parts.map((p, j) => (typeof p === 'string' ? <Fragment key={`t${j}`}>{p}</Fragment> : p))}</>;
}

/** Keeps a scroll container pinned to the bottom unless the user scrolled up. */
export function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const b = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    stick.current = b;
    if (b !== atBottom) setAtBottom(b);
  };
  const jump = () => {
    const el = ref.current;
    if (!el) return;
    stick.current = true;
    setAtBottom(true);
    el.scrollTop = el.scrollHeight;
  };
  return { ref, onScroll, atBottom, jump };
}
