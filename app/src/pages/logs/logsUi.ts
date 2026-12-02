// Logs & Recordings page state that survives leaving the page: the chosen tab and the open recording.
import { create } from 'zustand';
import type { ParsedRecording } from './recording';

export type TabId = 'live' | 'robot' | 'recordings';
/** UI state that survives leaving the page (open recording, chosen tab). */
export const useLogsUi = create<{ tab: TabId; openRec: ParsedRecording | null }>(() => ({
  tab: (() => {
    try {
      const t = localStorage.getItem('kinetic.logsTab');
      return t === 'robot' || t === 'recordings' ? t : 'live';
    } catch {
      return 'live' as TabId;
    }
  })(),
  openRec: null,
}));

export function setTab(tab: TabId) {
  try {
    localStorage.setItem('kinetic.logsTab', tab);
  } catch {
    /* ignore */
  }
  useLogsUi.setState({ tab });
}
