// The one-time note after the update to the Groundwork colors (1.9.10): an existing install that uses the default theme
// sees one info toast on its first launch, "Kinetic now uses the Groundwork colors.", with a button that switches to
// Iris Ink (the purple look it had before).  A new install, or one with another theme, never sees it.  Either way the
// app setting `groundworkNotice` is written, so it shows at most once.
//
// "Existing install": the window's localStorage held a kinetic.* key before this session wrote anything.  main.tsx
// imports this module before the app, so HAD_EARLIER_STATE is read first.
import { loadAppSettings, peekAppSetting, setAppSetting } from './appSettings';
import { commitThemeColors, peekSavedThemeColors } from './themeColors';
import { LEGACY_ACCENT_KEY, THEME_COLORS_KEY, normalizeThemeColors } from './themeModel';
import { notify } from '../components/toast';

export const GROUNDWORK_NOTICE_KEY = 'groundworkNotice';
export const GROUNDWORK_NOTICE_TEXT = 'Kinetic now uses the Groundwork colors. Iris Ink, the purple look, is in Settings > Appearance.';
export const GROUNDWORK_NOTICE_ACTION = 'Use Iris Ink';

const HAD_EARLIER_STATE = (() => {
  try {
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('kinetic.')) return true;
  } catch {
    /* no storage */
  }
  return false;
})();

/** Whether to show the note: not shown before, an existing install, and the default theme. */
export function shouldShowGroundworkNotice(s: { shown: boolean; existingInstall: boolean; isDefault: boolean }): boolean {
  return !s.shown && s.existingInstall && s.isDefault;
}

/** Shows the note once (see the top of this file).  Call after the first render. */
export async function showGroundworkNoticeOnce(): Promise<void> {
  await loadAppSettings();
  const shown = peekAppSetting(GROUNDWORK_NOTICE_KEY) === true;
  if (shown) return;
  void setAppSetting(GROUNDWORK_NOTICE_KEY, true);
  if (!shouldShowGroundworkNotice({ shown, existingInstall: HAD_EARLIER_STATE, isDefault: peekSavedThemeColors().isDefault })) return;
  notify(GROUNDWORK_NOTICE_TEXT, 'info', {
    action: {
      label: GROUNDWORK_NOTICE_ACTION,
      onClick: () => {
        const setting = normalizeThemeColors(peekAppSetting(THEME_COLORS_KEY), peekAppSetting(LEGACY_ACCENT_KEY));
        commitThemeColors({ ...setting, preset: 'ink' });
      },
    },
  });
}
