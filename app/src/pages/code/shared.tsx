// Parts shared by the Code & Deploy cards: the page context, a button with a spinner, and the build options.
import { useState, type ReactNode } from 'react';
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
