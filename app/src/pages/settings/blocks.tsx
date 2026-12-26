// Building blocks of the Settings tabs: the line icons, a card, a setting row, and an On / Off switch.
import type { ReactNode } from 'react';
import { Switch } from '../../components/Switch';
import { LINE_ICONS, LineIcon, type LineIconProps } from '../../components/LineIcon';

export const IC = LINE_ICONS;
export const Icon = (p: LineIconProps) => <LineIcon className="set-ic" {...p} />;

export function Card({ id, title, sub, icon, wide, children }: { id: string; title: string; sub?: ReactNode; icon?: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`panel settings-card ${wide ? 'wide' : ''}`} id={`settings-${id}`} aria-labelledby={`settings-${id}-title`}>
      <header className="settings-card-head">
        {icon && (
          <span className="settings-card-icon" aria-hidden="true">
            <Icon d={icon} size={18} />
          </span>
        )}
        <div className="settings-card-heading">
          <h2 id={`settings-${id}-title`} className="settings-card-title">
            {title}
          </h2>
          {sub && <p className="settings-card-sub">{sub}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

/** One setting: label and helper text on the left, the control on the right (stacked when narrow or `stack`). */
export function Row({ label, hint, htmlFor, labelId, stack, group, children }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; labelId?: string; stack?: boolean; /** The row can take the focus when a button in it goes away; needs `labelId`, its name. */ group?: boolean; children: ReactNode }) {
  return (
    <div className={`settings-row ${stack ? 'stack' : ''}`} {...(group ? { role: 'group', 'aria-labelledby': labelId, tabIndex: -1 } : {})}>
      <div className="settings-row-text">
        {htmlFor ? (
          <label className="settings-row-label" htmlFor={htmlFor} id={labelId}>
            {label}
          </label>
        ) : (
          <span className="settings-row-label" id={labelId}>
            {label}
          </span>
        )}
        {hint && <span className="settings-row-hint">{hint}</span>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

/** A switch whose accessible name is the setting, with a visible On / Off word. */
export function Toggle({ name, checked, onChange, disabled }: { name: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <Switch
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      label={
        <span className="settings-onoff">
          <span className="sr-only">{name}: </span>
          {checked ? 'On' : 'Off'}
        </span>
      }
    />
  );
}

export function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
