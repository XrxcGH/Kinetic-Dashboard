// What the Save step's cards share: the checklist line, the words of a value's write status, and the clipboard.
import type { ReactNode } from 'react';
import type { TargetEditResult } from '@shared/ipc';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { Icon, type IconName } from '../../components/icons';
import { notify } from '../../components/toast';

export const CATALOG_MOTORS = parseMotorCatalog(catalogJson).motors;

export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify(`Copied ${what}.`, 'ok', { timeoutMs: 2500 });
  } catch {
    notify('Could not copy: the clipboard is not available here.', 'err');
  }
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export type Level = 'ok' | 'warn' | 'block' | 'todo';
const LEVEL_ICON: Record<Level, IconName> = { ok: 'check', warn: 'alert', block: 'stopSign', todo: 'clock' };
export const LEVEL_WORD: Record<Level, string> = { ok: 'Done:', warn: 'Check:', block: 'Blocked:', todo: 'To do:' };

export function Line({ level, children }: { level: Level; children: ReactNode }) {
  return (
    <li className={`mx-check-line mx-save-${level}`}>
      <span className="mx-save-line-icon" role="img" aria-label={LEVEL_WORD[level]}>
        <Icon name={LEVEL_ICON[level]} size={14} />
      </span>
      <span>{children}</span>
    </li>
  );
}

export const ROW_STATUS: Record<TargetEditResult['status'], { word: string; icon: IconName; level: Level }> = {
  ok: { word: 'Changes', icon: 'pencil', level: 'ok' },
  unchanged: { word: 'Same', icon: 'check', level: 'ok' },
  yoursChanged: { word: 'You changed it', icon: 'alert', level: 'warn' },
  manual: { word: 'Type it yourself', icon: 'alert', level: 'warn' },
  reference: { word: 'Uses a constant', icon: 'alert', level: 'warn' },
  missing: { word: 'Not found', icon: 'stopSign', level: 'block' },
  stale: { word: 'Changed since the preview', icon: 'alert', level: 'warn' },
};
