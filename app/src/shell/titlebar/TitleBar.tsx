// Kinetic's title bar (TITLEBAR-SPEC sections 1, 3, 4, 5, and 7 to 10): one neutral row above everything else with
// the mark, the menus (File, Edit, View, Robot, and Help), the context text centered in the window, and the quick
// actions (Add widget, Settings).  On Windows the native window buttons sit over its right end (Window Controls
// Overlay); on macOS the traffic lights sit over its left end (titleBarStyle 'hidden'), and the bar leaves room for
// them (.mac-frame).  The page never draws window buttons.  On macOS the HTML menus stay (they carry each page's own
// commands, which the native menu bar does not), but Option never opens them: Option types accented letters there.
// It renders in the browser build too (no caption reserve there; ?titlebar=desktop adds a placeholder for one, and
// ?titlebarLevel=N forces a narrow-width level for the audit).
//
// Everything that is not a control is a drag region (titlebar.css).  While a menu is open the whole bar stops being
// one, so a click on empty bar space reaches the page and closes the menu.  While a modal dialog is open the HTML
// controls are inert, but the bar stays draggable and the native buttons work.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ALT_IDLE, altTracker, type AltEvent, type AltState } from '@shared/altKey';
import type { WindowKeyAction } from '@shared/titlebar';
import { macTitlebarReserve } from '@shared/macos';
import type { WindowState } from '@shared/ipc';
import type { MenuEntry } from '../../components/Menu';
import { KineticMark } from '../../components/brand/KineticMark';
import { DashIcon } from '../../dashboard/icons';
import { derivedFor, useResolvedThemeColors } from '../../lib/themeColors';
import { isTextTarget } from '../../lib/dom';
import { canFocus, restoreFocus } from '../../lib/focus';
import { useAppInfo } from '../../lib/hooks';
import { isElectron, native, onNative } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { IS_MAC, isModOnly, shortcutLabel } from '../../lib/platform';
import { syncTitleBarOverlay, useTheme } from '../../lib/theme';
import { setUiScale, useUiScale } from '../../lib/uiScale';
import { stepUiScale } from '../../lib/uiScaleMath';
import { onEscStop } from '../../robot/autoStop';
import { isKeyboardDriving } from '../../robot/drivingStore';
import { useRecorder, useRecordToggle } from '../../robot/recorder';
import { activeOpModeName } from '../../robot/selectors';
import { useRobot } from '../../robot/store';
import { MenuBar, type MenuDef } from '../MenuBar';
import { setNavCollapsed, useNarrowWindow, useNavCollapse } from '../navCollapse';
import { buildAppMenus, shownMenus, type AppMenuContext, type TextCommand } from './appMenus';
import { hasEnabledItem, mergeMenu } from './mergeMenu';
import { titlebarLayout, type TitlebarLayout, type TitlebarLevel } from './titlebarLayout';
import { titlebarMetrics } from './titlebarMeasure';
import { MENU_ORDER, currentContribution, useTitleBar, type MenuId } from './titlebarStore';
import { APP_NAME, centerSegments, robotSegment } from './titleText';
import './titlebar.css';

// ------------------------------------------------------------------------------------------------ start-up flags

function queryParams(): URLSearchParams {
  try {
    return new URLSearchParams(window.location.search);
  } catch {
    return new URLSearchParams();
  }
}
const PARAMS = queryParams();
/** Browser only: emulate the desktop's caption reserve (138 device px) with a placeholder (the UI audit's default). */
const DESKTOP_PLACEHOLDER = !isElectron && PARAMS.get('titlebar') === 'desktop';
/** Browser only: force a narrow-width level (the audit keeps level 4 tested this way). */
const FORCE_LEVEL: TitlebarLevel | undefined = (() => {
  if (isElectron) return undefined;
  const v = PARAMS.get('titlebarLevel');
  const n = v == null ? NaN : Number(v);
  return n === 0 || n === 1 || n === 2 || n === 3 || n === 4 ? n : undefined;
})();

/** Least gap between the center text and each cluster (CSS px). */
const CENTER_GAP = 16;
/** The gap between the quick actions and the caption buttons (titlebar.css .tb-actions margin-right). */
const ACTIONS_MARGIN = 8;
/** Pointer reveal in full screen: how long the pointer rests at the top edge, and how close it must be. */
const REVEAL_DELAY_MS = 400;
const REVEAL_EDGE_PX = 4;

// ------------------------------------------------------------------------------------------------ helpers

/** A text field the Edit menu's text commands can act on: a text input or textarea that is not disabled or read-only,
 *  or editable content. */
function isEditable(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement) || !el.isConnected) return false;
  if (el.isContentEditable) return true;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  return isTextTarget(el) && !el.disabled && !el.readOnly;
}

/**
 * Writes the measured height, the caption reserve, and the overlay offset on :root (TITLEBAR-SPEC sections 5 and 7).
 * The Window Controls Overlay rectangle is used only while caption buttons are drawn: in the app, out of full screen,
 * with the overlay visible.  In a browser and in the native frame `visible` is false; in full screen Electron keeps it
 * true although no caption buttons are drawn, so full screen is checked on its own.  In all three the bar is 40 px with
 * no reserve (titlebarMetrics in titlebarMeasure.ts, unit-tested).
 */
function measureTitlebar(fullScreen: boolean): void {
  const root = document.documentElement.style;
  const wco = (navigator as Navigator & { windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect } }).windowControlsOverlay;
  const overlayVisible = wco?.visible === true;
  const m = titlebarMetrics({
    electron: isElectron,
    fullScreen,
    overlayVisible,
    overlayRect: isElectron && !fullScreen && overlayVisible && wco ? wco.getTitlebarAreaRect() : null,
    innerWidth: window.innerWidth,
    placeholder: DESKTOP_PLACEHOLDER,
  });
  root.setProperty('--titlebar-h', `${m.height}px`);
  root.setProperty('--titlebar-reserve-right', m.reserve);
  root.setProperty('--titlebar-offset', m.offset);
}

/** The Kinetic mark in the team-derived --titlebar-mark.  Decorative. */
function Mark() {
  return <KineticMark className="tb-mark" tight />;
}

function MenuGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden focusable="false">
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** A menu label with its access letter (the first letter) in a span that is underlined while Alt is in use. */
function accessLabel(label: string): ReactNode {
  return (
    <span className="tb-menu-label">
      <span className="tb-access">{label.charAt(0)}</span>
      {label.slice(1)}
    </span>
  );
}

const EMPTY_NOTE: Record<MenuId, string> = {
  file: 'Nothing to do here right now',
  edit: 'Click in a text field to edit its text',
  view: 'Nothing to change here right now',
  robot: 'Nothing to do here right now',
  help: 'Nothing here right now',
};

interface Fit {
  width: number;
  reserve: number;
  leftW: number;
  menuBtnW: number;
  actionsW: [number, number];
  segW: number[];
  segMinW: number[];
}

// ------------------------------------------------------------------------------------------------ component

export function TitleBar({ pageId, pageLabel }: { pageId: string; pageLabel: string }) {
  const headerRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  // ---------------------------------------------------------------------------------------- state
  const windowState = useTitleBar((s) => s.windowState);
  const menuOpen = useTitleBar((s) => s.menuOpen);
  const context = useTitleBar((s) => (s.pageId === pageId ? s.context : null));
  const hasAddWidget = useTitleBar((s) => s.pageId === pageId && s.hasAddWidget);
  const theme = useTheme((s) => s.theme);
  const setTheme = useTheme((s) => s.setTheme);
  const scale = useUiScale((s) => s.scale);
  const themeColors = useResolvedThemeColors();
  const { collapsed: navCollapsed } = useNavCollapse();
  const narrowWindow = useNarrowWindow();
  const info = useAppInfo();
  const status = useRobot((s) => s.status);
  const source = useRobot((s) => s.source);
  const host = useRobot((s) => s.host);
  const robotName = useRobot((s) => s.hello?.robot.name ?? null);
  const robotSim = useRobot((s) => !!s.hello?.robot.sim);
  const competition = useRobot((s) => s.competitionLocal);
  const opActive = useRobot((s) => activeOpModeName(s.opModeState) != null);
  const recording = useRecorder((s) => s.recording);
  const record = useRecordToggle();

  // The Edit menu shows where it can do something: on a page with Edit items of its own, and while a text field has the
  // focus (also while the focus is in the title bar or its popover, coming from one).
  const pageEdits = useTitleBar((s) => s.pageId === pageId && !!s.contribution?.current?.menus?.edit);
  const [inText, setInText] = useState(false);

  const [openId, setOpenId] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const [altHint, setAltHint] = useState(false);
  const [reveal, setReveal] = useState<null | 'keyboard' | 'pointer'>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [measureTick, setMeasureTick] = useState(0);
  const modalRef = useRef(false);
  modalRef.current = modal;
  const levelRef = useRef<TitlebarLevel>(0);
  const pendingFocus = useRef(false);

  const fullScreen = isElectron && windowState.fullScreen;
  const nativeFrame = isElectron && windowState.frame === 'native';
  // macOS with Kinetic's own bar: the traffic lights sit over the bar's left end.
  const macFrame = isElectron && IS_MAC && windowState.frame === 'overlay';
  const fullScreenRef = useRef(fullScreen);
  fullScreenRef.current = fullScreen;

  // ---------------------------------------------------------------------------------------- window state
  useEffect(() => {
    const set = (s: WindowState | null | undefined) => {
      if (s && typeof s === 'object' && (s.frame === 'overlay' || s.frame === 'native')) useTitleBar.setState({ windowState: s });
    };
    if (isElectron) {
      native.window
        .state()
        .then(set)
        .catch(() => {
          /* an older main process: keep the default */
        });
      return onNative('window.state', set);
    }
    // Browser build: only the focus matters (the bar dims while the window is not focused).
    const upd = () => useTitleBar.setState((st) => ({ windowState: { ...st.windowState, focused: document.hasFocus() } }));
    upd();
    window.addEventListener('focus', upd);
    window.addEventListener('blur', upd);
    return () => {
      window.removeEventListener('focus', upd);
      window.removeEventListener('blur', upd);
    };
  }, []);

  // ---------------------------------------------------------------------------------------- measuring the bar
  const remeasure = useCallback(() => {
    measureTitlebar(isElectron && useTitleBar.getState().windowState.fullScreen);
    setMeasureTick((n) => n + 1);
  }, []);

  useLayoutEffect(() => {
    remeasure();
  }, [remeasure, windowState]);

  useEffect(() => {
    const wco = (navigator as Navigator & { windowControlsOverlay?: EventTarget }).windowControlsOverlay;
    wco?.addEventListener?.('geometrychange', remeasure);
    window.addEventListener('resize', remeasure);
    let alive = true;
    document.fonts?.ready
      .then(() => {
        if (alive) remeasure();
      })
      .catch(() => {});
    const ro = new ResizeObserver(() => setMeasureTick((n) => n + 1));
    if (headerRef.current) ro.observe(headerRef.current);
    const inner = measureRef.current?.firstElementChild;
    if (inner) ro.observe(inner);
    return () => {
      alive = false;
      wco?.removeEventListener?.('geometrychange', remeasure);
      window.removeEventListener('resize', remeasure);
      ro.disconnect();
    };
  }, [remeasure]);

  // The overlay height follows the UI scale: tell main on mount (always: the first start after an update has no
  // uiScale in its settings) and on every scale change, then measure again once the new overlay is in place.
  useEffect(() => {
    let alive = true;
    void syncTitleBarOverlay().then(() => {
      if (alive) requestAnimationFrame(remeasure);
    });
    return () => {
      alive = false;
    };
  }, [scale, remeasure]);

  // The traffic lights' room on the bar's left (CSS px, so it grows as the UI scale shrinks the page); 0 elsewhere.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--titlebar-reserve-left', macFrame ? `${macTitlebarReserve(scale)}px` : '0px');
    setMeasureTick((n) => n + 1);
  }, [macFrame, scale]);

  // The mark, focus ring, and open-menu underline: the theme's accent, pushed to 3:1 on the theme's derived bar and its
  // hover fill (THEME-SPEC 2.6; the Iris default gives brand.css's value, and Graphite its own: Iris Light in dark and
  // Iris in light).
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--titlebar-mark', derivedFor(themeColors, theme).vars['--titlebar-mark']);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the resolved object is new on every render; its colors are the key
  }, [themeColors.isDefault, themeColors.id, themeColors.primary, themeColors.accent, theme]);

  // ---------------------------------------------------------------------------------------- modal dialogs
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      setModal(!!document.querySelector('[aria-modal="true"]'));
    };
    const mo = new MutationObserver(() => {
      if (!raf) raf = requestAnimationFrame(check);
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal'] });
    check();
    return () => {
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // The quick actions are out of reach while a modal is open (inert is a DOM attribute React 18 does not know).
  useLayoutEffect(() => {
    actionsRef.current?.toggleAttribute('inert', modal);
  }, [modal]);

  // ---------------------------------------------------------------------------------------- Edit menu
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const el = document.activeElement;
      if (headerRef.current?.contains(el) || el?.closest('.menu')) return;
      setInText(isEditable(el));
    };
    // After the focus has settled: between the two events nothing has it.
    const later = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    later();
    return () => {
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [pageId]);
  const menuOrder = shownMenus(pageEdits || inText);
  const menuOrderRef = useRef(menuOrder);
  menuOrderRef.current = menuOrder;

  // ---------------------------------------------------------------------------------------- return target
  const setReturnTarget = (el: Element | null) => {
    const header = headerRef.current;
    const ok = el instanceof HTMLElement && el !== document.body && !header?.contains(el) && !el.closest('.menu');
    useTitleBar.setState({ returnTarget: ok ? el : null });
  };

  /** Focus back where it came from (Escape, a second Alt or F10); the page content when that is gone. */
  const returnFocus = () => {
    const t = useTitleBar.getState().returnTarget;
    setAltHint(false);
    setOpenId(null);
    if (reveal === 'keyboard') setReveal(null);
    restoreFocus(canFocus(t) ? t : null);
  };

  // ---------------------------------------------------------------------------------------- menus
  const ctx: AppMenuContext = {
    desktop: isElectron,
    devBuild: !!info && !info.isPackaged,
    windowState,
    theme,
    setTheme,
    uiScale: scale,
    setUiScale,
    navCollapsed,
    narrowWindow,
    setNavCollapsed,
    robot: { status, source, host, opActive },
    competition,
    recording,
    recordBusy: record.busy,
    toggleRecording: () => void record.toggle(),
    textTarget: null,
    runText: (cmd: TextCommand) => {
      const t = useTitleBar.getState().returnTarget;
      // After the popover closes, MenuBar puts the focus back on the menu button; the command must run in the field.
      window.setTimeout(() => {
        if (t && t.isConnected) t.focus({ preventScroll: true });
        if (isElectron) void native.window.edit(cmd).catch(() => {});
        else {
          try {
            document.execCommand(cmd);
          } catch {
            /* not supported here */
          }
        }
      }, 0);
    },
  };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  /** One menu's items: the page's own first (under its heading), then the app-wide ones. */
  const menuItems = (id: MenuId): MenuEntry[] => {
    const rt = useTitleBar.getState().returnTarget;
    const c = { ...ctxRef.current, textTarget: isEditable(rt) ? rt : null };
    const contribution = currentContribution();
    const merged = mergeMenu(buildAppMenus(c)[id](), contribution?.menus?.[id]?.(), contribution?.heading?.[id]);
    if (hasEnabledItem(merged)) return merged;
    return [...merged, ...(merged.length ? [{ kind: 'sep' } as MenuEntry] : []), { label: EMPTY_NOTE[id], disabled: true, onSelect: () => {} }];
  };

  const fullMenus: MenuDef[] = menuOrder.map((m) => ({ id: m.id, label: m.label, items: () => menuItems(m.id) }));
  // Level 4: one Menu button whose popover lists every menu under its name.
  const foldedMenus: MenuDef[] = [
    {
      id: 'menu',
      label: 'Menu',
      items: () => menuOrder.flatMap((m, i): MenuEntry[] => [...(i ? [{ kind: 'sep' } as MenuEntry] : []), { kind: 'title', label: m.label }, ...menuItems(m.id)]),
    },
  ];

  const onOpenChange = (id: string | null) => {
    setOpenId(id);
    useTitleBar.setState({ menuOpen: id !== null });
    // A pointer reveal in full screen hides again once the menu closes and the pointer has left the bar.
    if (id === null && reveal === 'pointer' && !headerRef.current?.matches(':hover')) setReveal(null);
  };

  // The window started moving (a drag of the native frame): close the open menu.
  useEffect(() => onNative('window.moved', () => setOpenId(null)), []);

  // ---------------------------------------------------------------------------------------- keyboard
  const focusMenus = () => {
    const btn = headerRef.current?.querySelector<HTMLButtonElement>('.tb-menus [role="menuitem"]');
    if (btn) {
      btn.focus();
      setAltHint(true);
    }
  };

  /** Alt alone, F10, or 'window.key' menus: into the menus, or back out of them. */
  const toggleMenus = () => {
    if (isKeyboardDriving() || modalRef.current) return;
    const header = headerRef.current;
    if ((header && header.contains(document.activeElement)) || useTitleBar.getState().menuOpen) {
      returnFocus();
      return;
    }
    setReturnTarget(document.activeElement);
    if (fullScreenRef.current && !header?.offsetParent) {
      pendingFocus.current = true;
      setReveal('keyboard');
    } else focusMenus();
  };

  const openByLetter = (id: MenuId) => {
    if (!headerRef.current?.contains(document.activeElement)) setReturnTarget(document.activeElement);
    if (fullScreenRef.current) setReveal('keyboard');
    setAltHint(true);
    setOpenId(id);
  };

  const zoom = (dir: -1 | 1 | 'reset') => setUiScale(dir === 'reset' ? 1 : stepUiScale(useUiScale.getState().scale, dir));

  const actions = useRef({ toggleMenus, openByLetter, zoom, returnFocus });
  actions.current = { toggleMenus, openByLetter, zoom, returnFocus };

  // A revealed bar takes the focus once it is on screen.
  useLayoutEffect(() => {
    if (reveal && pendingFocus.current) {
      pendingFocus.current = false;
      focusMenus();
    }
  }, [reveal]);

  useEffect(() => {
    let alt: AltState = ALT_IDLE;
    const feed = (ev: AltEvent) => {
      const r = altTracker(alt, ev);
      alt = r.state;
      return r.toggle;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      feed({ type: 'keydown', key: e.key, repeat: e.repeat, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, metaKey: e.metaKey, isComposing: e.isComposing, defaultPrevented: e.defaultPrevented });
      if (!IS_MAC && e.key === 'Alt' && !e.repeat && !e.ctrlKey && !e.metaKey && !isKeyboardDriving() && !modalRef.current) setAltHint(true);
      if (e.defaultPrevented) return;
      const a = actions.current;
      // The shortcut modifier alone: Ctrl on Windows, Command on macOS (lib/platform.ts).
      const ctrl = isModOnly(e);
      const bare = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;

      // F10 alone (Shift+F10 stays the context-menu key).
      if (e.key === 'F10' && bare) {
        e.preventDefault();
        if (!e.repeat) a.toggleMenus();
        return;
      }
      // Alt+F / E / V / R / H open a menu (not at level 4, not while the keyboard drives, not under a modal).  Not on
      // macOS, where Option+letter types a character.
      if (!IS_MAC && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat) {
        const m = menuOrderRef.current.find((x) => x.key === e.key.toLowerCase() || e.code === `Key${x.key.toUpperCase()}`);
        if (m && levelRef.current < 4 && !isKeyboardDriving() && !modalRef.current) {
          e.preventDefault(); // no system "ding"
          a.openByLetter(m.id);
        }
        return;
      }
      if (modalRef.current) {
        if (ctrl && !isTextTarget(e.target)) zoomKey(e, a.zoom);
        return;
      }
      // Ctrl+, (Cmd+, on macOS) and F1 work everywhere, also in a text field.
      if (ctrl && !e.shiftKey && (e.key === ',' || e.code === 'Comma')) {
        e.preventDefault();
        navigate('settings');
        return;
      }
      if (e.key === 'F1' && bare) {
        e.preventDefault();
        navigate('docs', { home: true });
        return;
      }
      if (ctrl && !isTextTarget(e.target)) zoomKey(e, a.zoom);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        const toggle = feed({ type: 'keyup', key: e.key, defaultPrevented: e.defaultPrevented });
        // The underline stays only while the focus is in the menus.
        if (!headerRef.current?.contains(document.activeElement)) setAltHint(false);
        if (toggle && !IS_MAC) actions.current.toggleMenus();
      } else feed({ type: 'keyup', key: e.key });
    };
    const onPointer = (e: PointerEvent) => void feed({ type: e.type as 'pointerdown' | 'pointerup' | 'pointermove', buttons: e.buttons });
    const onOther = (e: Event) => {
      feed({ type: e.type as 'wheel' | 'dragstart' | 'drop' | 'compositionstart' | 'blur' });
      if (e.type === 'blur') setAltHint(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('pointerup', onPointer, true);
    window.addEventListener('pointermove', onPointer, { capture: true, passive: true });
    for (const t of ['wheel', 'dragstart', 'drop', 'compositionstart'] as const) window.addEventListener(t, onOther, { capture: true, passive: true });
    window.addEventListener('blur', onOther);

    // Keys pressed inside a robot web page (<webview>) arrive from main.
    const offKey = onNative('window.key', ({ action }: { action: WindowKeyAction }) => {
      const a = actions.current;
      if (action === 'esc') onEscStop({ key: 'Escape' });
      else if (action === 'menus') a.toggleMenus();
      else if (action === 'zoom-in') a.zoom(1);
      else if (action === 'zoom-out') a.zoom(-1);
      else if (action === 'zoom-reset') a.zoom('reset');
      else if (modalRef.current) return;
      else if (action === 'settings') navigate('settings');
      else if (action === 'help') navigate('docs', { home: true });
    });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('pointerup', onPointer, true);
      window.removeEventListener('pointermove', onPointer, true);
      for (const t of ['wheel', 'dragstart', 'drop', 'compositionstart'] as const) window.removeEventListener(t, onOther, true);
      window.removeEventListener('blur', onOther);
      offKey();
    };
  }, []);

  // ---------------------------------------------------------------------------------------- full screen
  useEffect(() => {
    if (!fullScreen) {
      setReveal(null);
      return;
    }
    // The pointer resting at the top edge reveals the bar (no strip element, which would cover the connection bar).
    let timer = 0;
    const onMove = (e: MouseEvent) => {
      if (e.clientY < REVEAL_EDGE_PX) {
        if (!timer) timer = window.setTimeout(() => setReveal((r) => r ?? 'pointer'), REVEAL_DELAY_MS);
      } else if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
    };
    document.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      document.removeEventListener('mousemove', onMove);
      if (timer) window.clearTimeout(timer);
    };
  }, [fullScreen]);

  // ---------------------------------------------------------------------------------------- the narrow-width ladder
  const robot = robotSegment({ status, source, name: robotName, sim: robotSim });
  const segments = centerSegments(pageLabel, context, robot);
  const segKey = segments.join('\u0000');

  useLayoutEffect(() => {
    const header = headerRef.current;
    const m = measureRef.current;
    if (!header || !m) return;
    const w = (sel: string) => (m.querySelector<HTMLElement>(sel)?.offsetWidth ?? 0);
    const segW = segments.map((_, i) => w(`[data-m="seg-${i}"]`));
    const segMinW = segments.map((_, i) => (i === 0 ? segW[0] : Math.min(segW[i], w(`[data-m="segm-${i}"]`))));
    const next: Fit = {
      width: header.clientWidth,
      reserve: parseFloat(getComputedStyle(header).paddingRight) || 0,
      leftW: w('[data-m="left"]'),
      menuBtnW: w('[data-m="menubtn"]'),
      actionsW: [w('[data-m="act-l"]') + ACTIONS_MARGIN, w('[data-m="act-i"]') + ACTIONS_MARGIN],
      segW,
      segMinW,
    };
    setFit((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    // segments is derived from segKey.
  }, [measureTick, segKey, hasAddWidget, fullScreen, reveal]);

  const layout: TitlebarLayout = fit
    ? titlebarLayout({ ...fit, gap: CENTER_GAP, forceLevel: FORCE_LEVEL })
    : { level: FORCE_LEVEL ?? 0, count: segments.length, ellipsize: [] };
  // Measured widths can lag one frame behind a new segment list: never show more segments than there are.
  const count = Math.min(layout.count, segments.length);
  levelRef.current = layout.level;
  const iconOnly = layout.level >= 2;
  const folded = layout.level === 4;

  // ---------------------------------------------------------------------------------------- render
  const onSettings = pageId === 'settings';
  const addWidget = () => currentContribution()?.addWidget?.();

  const actionButtons = (forMeasure: boolean, icons: boolean) => {
    const Tag = (forMeasure ? 'span' : 'button') as 'button';
    return (
      <>
        {hasAddWidget && (
          <Tag
            className={`tb-action${icons ? ' icon-only' : ''}`}
            {...(forMeasure
              ? {}
              : { type: 'button' as const, onClick: addWidget, title: 'Add a widget (A)', 'aria-label': icons ? 'Add widget' : undefined })}
          >
            <span className="tb-action-icon tb-action-add" aria-hidden>
              <DashIcon name="plus" size={16} />
            </span>
            {!icons && <span className="tb-action-label">Add widget</span>}
          </Tag>
        )}
        <Tag
          className={`tb-action${icons ? ' icon-only' : ''}${onSettings && !forMeasure ? ' current' : ''}`}
          {...(forMeasure
            ? {}
            : {
                type: 'button' as const,
                onClick: () => navigate('settings'),
                title: `Settings (${shortcutLabel('Ctrl+,')})`,
                'aria-label': icons ? 'Settings' : undefined,
                'aria-current': onSettings ? ('page' as const) : undefined,
              })}
        >
          <span className="tb-action-icon" aria-hidden>
            <DashIcon name="gear" size={16} />
          </span>
          {!icons && <span className="tb-action-label">Settings</span>}
        </Tag>
      </>
    );
  };

  const segmentEl = (text: string, i: number, ellipsized: boolean, measure?: string) => (
    <span key={i} className={`tb-seg${i === 1 ? ' tb-seg-first' : ''}${ellipsized ? ' tb-ell' : ''}`} data-m={measure}>
      <span className="tb-seg-sep" aria-hidden />
      <span className="tb-seg-text">{text}</span>
    </span>
  );

  const classes = [
    'titlebar',
    `tb-level-${layout.level}`,
    menuOpen ? 'menu-open' : '',
    fullScreen && !reveal ? 'fs-hidden' : '',
    fullScreen && reveal ? 'fs-reveal' : '',
    windowState.focused ? '' : 'blurred',
    nativeFrame ? 'native-frame' : '',
    macFrame ? 'mac-frame' : '',
    // Access letters are underlined only where Alt+letter opens the menus (never on macOS).
    altHint && !IS_MAC ? 'alt-hint' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <header
      ref={headerRef}
      className={classes}
      aria-label="Kinetic"
      onFocus={(e) => {
        const from = e.relatedTarget as Element | null;
        if (from && !e.currentTarget.contains(from) && !from.closest('.menu')) setReturnTarget(from);
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Element | null;
        if (to && !e.currentTarget.contains(to) && !to.closest('.menu')) {
          useTitleBar.setState({ returnTarget: null });
          setAltHint(false);
          if (reveal === 'keyboard') setReveal(null);
        }
      }}
      onKeyDown={(e) => {
        // Escape on a menu button (no popover open) goes back to where the focus came from.
        if (e.key === 'Escape' && !openId && (e.target as Element).closest?.('.tb-menus')) {
          e.preventDefault();
          returnFocus();
        } else if (e.key === 'Escape' && reveal && !openId) setReveal(null);
      }}
      onMouseLeave={() => {
        if (reveal === 'pointer' && !useTitleBar.getState().menuOpen) setReveal(null);
      }}
    >
      <div className="tb-left">
        <Mark />
        <div className="tb-menus">
          <MenuBar
            menus={folded ? foldedMenus : fullMenus}
            variant="titlebar"
            label="Application menu"
            labelFor={(id) =>
              id === 'menu' ? (
                <span className="tb-menu-label with-icon">
                  <MenuGlyph />
                  Menu
                </span>
              ) : (
                accessLabel(MENU_ORDER.find((m) => m.id === id)?.label ?? id)
              )
            }
            keyShortcutFor={(id) => {
              if (IS_MAC) return id === 'menu' ? 'F10' : undefined;
              if (id === 'menu') return 'Alt F10';
              const m = MENU_ORDER.find((x) => x.id === id);
              return m ? `Alt+${m.key.toUpperCase()}` : undefined;
            }}
            openId={openId}
            onOpenChange={onOpenChange}
            inert={modal}
            minWidth={260}
          />
        </div>
      </div>

      <div className="tb-center" style={layout.level === 3 || count === 0 ? { visibility: 'hidden' } : undefined}>
        <span className="tb-app">{APP_NAME}</span>
        {segments.slice(1, Math.max(1, count)).map((s, j) => segmentEl(s, j + 1, layout.ellipsize.includes(j + 1)))}
      </div>

      <div className={`tb-actions${iconOnly ? ' icon-only' : ''}`} role="group" aria-label="Quick actions" ref={actionsRef}>
        {actionButtons(false, iconOnly)}
      </div>

      {DESKTOP_PLACEHOLDER && (
        <div className="tb-caption-placeholder" aria-hidden>
          <span />
          <span />
          <span />
        </div>
      )}

      {/* Off-screen copy for measuring: the intrinsic widths of every form, so the level never depends on the form on
          screen (titlebarLayout.ts). */}
      <div className="tb-measure" ref={measureRef} aria-hidden>
        <div className="tb-measure-inner">
          <div className="tb-left" data-m="left">
            <Mark />
            <div className="tb-menus">
              <div className="tb-menubar">
                {MENU_ORDER.map((m) => (
                  <span key={m.id} className="tb-menu-btn">
                    {accessLabel(m.label)}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="tb-left" data-m="menubtn">
            <Mark />
            <div className="tb-menus">
              <div className="tb-menubar">
                <span className="tb-menu-btn">
                  <span className="tb-menu-label with-icon">
                    <MenuGlyph />
                    Menu
                  </span>
                </span>
              </div>
            </div>
          </div>
          <div className="tb-actions" data-m="act-l">
            {actionButtons(true, false)}
          </div>
          <div className="tb-actions icon-only" data-m="act-i">
            {actionButtons(true, true)}
          </div>
          <div className="tb-center-m">
            <span className="tb-app" data-m="seg-0">
              {APP_NAME}
            </span>
          </div>
          {segments.slice(1).map((s, j) => (
            <div key={`f${j}`} className="tb-center-m">
              {segmentEl(s, j + 1, false, `seg-${j + 1}`)}
            </div>
          ))}
          {segments.slice(1).map((s, j) => (
            <div key={`e${j}`} className="tb-center-m">
              {segmentEl(s, j + 1, j + 1 >= 2, `segm-${j + 1}`)}
            </div>
          ))}
        </div>
      </div>
    </header>
  );
}

/** Ctrl+= (also Ctrl+Shift+= and Numpad +), Ctrl+- (and Numpad -), and Ctrl+0 step the UI scale (Command on macOS). */
function zoomKey(e: KeyboardEvent, zoom: (dir: -1 | 1 | 'reset') => void) {
  if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
    e.preventDefault();
    zoom(1);
  } else if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
    e.preventDefault();
    zoom(-1);
  } else if (!e.shiftKey && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
    e.preventDefault();
    zoom('reset');
  }
}
