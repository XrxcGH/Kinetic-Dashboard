// Shared building blocks of the Code & Deploy, Robot Web Apps, Help, Logs & Recordings, and Test Day pages:
//   <CardHead icon="box" title="Build" sub="One line that says what the card does">…status pills or actions…</CardHead>
//   <EmptyState icon="clipboard" title="Nothing here yet" actions={<button className="btn primary">…</button>}>One-line hint.</EmptyState>
//   <Callout kind="warn">…</Callout>     <PathText path="C:\\long\\path\\Project" />     <SearchInput … />
import type { CSSProperties, InputHTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import './pageKit.css';

/** Card header: icon tile, title (h2 or h3), optional one-line subtitle, and right-aligned pills or actions. */
export function CardHead({
  icon,
  title,
  sub,
  id,
  level = 2,
  plain,
  children,
}: {
  icon: IconName;
  title: ReactNode;
  sub?: ReactNode;
  id?: string;
  level?: 2 | 3;
  /** No divider under the header (for small cards). */
  plain?: boolean;
  children?: ReactNode;
}) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div className={`pg-head ${plain ? 'plain' : ''}`}>
      <span className="pg-head-icon" aria-hidden>
        <Icon name={icon} size={18} />
      </span>
      <div className="pg-head-text">
        <H id={id} title={typeof title === 'string' ? title : undefined}>
          {title}
        </H>
        {sub != null && <span className="pg-head-sub">{sub}</span>}
      </div>
      {children != null && <div className="pg-head-actions">{children}</div>}
    </div>
  );
}

/** Friendly empty state (the shared .empty look): icon, title, one-line hint, and optional actions. */
export function EmptyState({
  icon,
  title,
  children,
  actions,
  compact,
}: {
  icon: IconName;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty fade-in ${compact ? 'pg-compact' : ''}`}>
      <div className="empty-icon" aria-hidden>
        <Icon name={icon} size={compact ? 18 : 24} />
      </div>
      <div className="empty-title">{title}</div>
      {children != null && <div className="empty-hint">{children}</div>}
      {actions != null && <div className="empty-actions">{actions}</div>}
    </div>
  );
}

const CALLOUT_ICON: Record<'info' | 'warn' | 'ok' | 'err', IconName> = { info: 'info', warn: 'alert', ok: 'check', err: 'x' };

/** Rounded note: info (purple), warn (amber), ok (green), or err (red), always with an icon. */
export function Callout({
  kind = 'info',
  icon,
  role,
  className,
  children,
}: {
  kind?: 'info' | 'warn' | 'ok' | 'err';
  icon?: IconName;
  role?: 'alert' | 'status';
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`cd-callout ${kind === 'info' ? '' : kind} ${className ?? ''}`} role={role}>
      <span className="cd-callout-icon" aria-hidden>
        <Icon name={icon ?? CALLOUT_ICON[kind]} size={16} />
      </span>
      <div className="cd-callout-body">{children}</div>
    </div>
  );
}

/** A file or folder path on one line: the last part stays visible, the folders in front are cut first.  The tooltip shows all of it. */
export function PathText({ path, placeholder }: { path: string | null | undefined; placeholder?: ReactNode }) {
  if (!path) return <span className="pg-path pg-path-none">{placeholder ?? ''}</span>;
  const m = /^(.*[\\/])([^\\/]+)[\\/]?$/.exec(path);
  return (
    <span className="pg-path" title={path}>
      {m ? (
        <>
          {/* Cut on purpose (the tooltip has the whole path); a cut last part is still a UI audit finding. */}
          <span className="pg-path-head" data-audit-allow-truncate="">
            {m[1]}
          </span>
          <span className="pg-path-tail">{m[2]}</span>
        </>
      ) : (
        <span className="pg-path-tail">{path}</span>
      )}
    </span>
  );
}

/** Text input with a search icon.  Pass the usual input props; `wrapClassName` and `wrapStyle` size the field. */
export function SearchInput({
  wrapClassName,
  wrapStyle,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { wrapClassName?: string; wrapStyle?: CSSProperties }) {
  return (
    <span className={`pg-search ${wrapClassName ?? ''}`} style={wrapStyle}>
      <Icon name="search" size={15} />
      <input type="search" {...props} className={`input ${className ?? ''}`} />
    </span>
  );
}
