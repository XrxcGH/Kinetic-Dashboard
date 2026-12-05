// Parts shared by the Code & Deploy cards: the page context, a button with a spinner, card tabs, and the build options.
import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../../components/icons';
import { rovingKeyDown } from '../../lib/a11y';
import type { ProjectInfo, ToolsInfo } from '@shared/ipc';
import { useAppSetting } from '../../lib/appSettings';
import { useCode } from './codeStore';

export interface Ctx {
  dir: string;
  setDir(dir: string): void;
  info: ProjectInfo | null;
  infoError: string | null;
  tools: ToolsInfo | null;
  online: boolean | null;
  reload(): void;
  reloadTools(): void;
}

/** Button that shows a spinner while its async action runs. */
export function AsyncButton({
  onClick,
  children,
  className = 'btn',
  disabled,
  title,
  ariaLabel,
}: {
  onClick(): Promise<unknown> | void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={`${className} ${busy ? 'busy' : ''}`}
      disabled={disabled || busy}
      aria-busy={busy}
      title={title}
      aria-label={ariaLabel}
      onClick={async () => {
        setBusy(true);
        try {
          await onClick();
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </button>
  );
}

export function useBuildOptions(ctx: Ctx) {
  const [jdkSetting, setJdk] = useAppSetting<string>('buildJdk', '');
  const offlineOverride = useCode((s) => s.offlineOverride);
  const setOfflineOverride = (v: boolean | null) => useCode.setState({ offlineOverride: v });
  const jdks = ctx.tools?.jdks ?? [];
  const jdk = jdks.some((j) => j.path === jdkSetting) ? jdkSetting : (ctx.tools?.recommendedJdk ?? '');
  const offline = offlineOverride ?? ctx.online === false;
  return { jdk, setJdk, offline, offlineAuto: offlineOverride == null && ctx.online === false, setOffline: setOfflineOverride };
}

export interface CardTab<T extends string> {
  id: T;
  label: string;
  icon: IconName;
  /** A small count after the label (changed files, say); hidden when null or 0. */
  count?: number | null;
  title?: string;
}

/**
 * The tab strip of a Code & Deploy card.  Every panel stays mounted (CardTabPanel hides the others), so typed text,
 * selections, and device lists survive a tab change.
 */
export function CardTabs<T extends string>({ idBase, label, tabs, value, onChange }: { idBase: string; label: string; tabs: CardTab<T>[]; value: T; onChange(v: T): void }) {
  return (
    <div
      className="tabs cd-tabs"
      role="tablist"
      aria-label={label}
      onKeyDown={(e) => rovingKeyDown(e, tabs.map((t) => t.id), value, onChange, undefined, 'tab')}
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`${idBase}-tab-${t.id}`}
          aria-selected={value === t.id}
          aria-controls={`${idBase}-panel-${t.id}`}
          tabIndex={value === t.id ? 0 : -1}
          className={`tab ${value === t.id ? 'active' : ''}`}
          onClick={() => onChange(t.id)}
          title={t.title}
        >
          <Icon name={t.icon} size={15} /> {t.label}
          {!!t.count && (
            <span className="cd-tab-count" aria-label={`, ${t.count} changed`}>
              {t.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function CardTabPanel({ idBase, id, active, children }: { idBase: string; id: string; active: boolean; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${idBase}-panel-${id}`} aria-labelledby={`${idBase}-tab-${id}`} className="cd-tab-body fade-in" hidden={!active}>
      {children}
    </div>
  );
}
