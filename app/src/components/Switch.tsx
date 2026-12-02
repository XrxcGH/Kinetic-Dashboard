// On/off switch (green when on; the thumb position shows the state, so it never relies on color alone).
//   <Switch checked={on} onChange={setOn} label="Enable" />
// Without a visible label, pass ariaLabel so screen readers can name it.
import type { ReactNode } from 'react';

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  big,
  title,
  ariaLabel,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  label?: ReactNode;
  disabled?: boolean;
  big?: boolean;
  title?: string;
  ariaLabel?: string;
}) {
  return (
    <label className={`switch ${big ? 'big' : ''}`} title={title} onMouseDown={(e) => e.stopPropagation()}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} aria-label={ariaLabel} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-track" aria-hidden />
      {label != null && <span>{label}</span>}
    </label>
  );
}
