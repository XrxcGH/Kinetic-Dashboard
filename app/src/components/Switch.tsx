// On/off switch (green when on).  <Switch checked={on} onChange={setOn} label="Enable" />
import type { ReactNode } from 'react';

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  big,
  title,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  label?: ReactNode;
  disabled?: boolean;
  big?: boolean;
  title?: string;
}) {
  return (
    <label className={`switch ${big ? 'big' : ''}`} title={title} onMouseDown={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-track" />
      {label != null && <span>{label}</span>}
    </label>
  );
}
