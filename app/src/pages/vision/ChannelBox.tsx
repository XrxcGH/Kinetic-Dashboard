// The number box of a color channel's bound, in the color tuner and Frame runs.
import { useEffect, useRef, useState } from 'react';

/** A number box that keeps its own text while typing; a whole number from min to max is applied as it is typed. */
export function ChannelBox({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange(v: number): void }) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);
  const n = Number(text);
  const ok = text.trim() !== '' && Number.isFinite(n) && n >= min && n <= max;
  return (
    <input
      className="input small mono vp-ct-num"
      inputMode="numeric"
      value={text}
      aria-label={label}
      aria-invalid={ok ? undefined : true}
      title={`${min} to ${max}`}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        setText(String(value));
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) onChange(Math.round(v));
      }}
    />
  );
}
